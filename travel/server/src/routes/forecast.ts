import { Router } from "express";
import { prisma } from "../db";
import { CATEGORIES, forecastFor, refreshForecast } from "../lib/forecast";
import { detailsRunning, refreshItemDetails } from "../lib/itemDetails";

const router = Router({ mergeParams: true });
const tripId = (req: any) => (req.params as Record<string, string>).tripId as string;
const running = new Set<string>();

router.get("/", async (req, res) => {
  const f = await forecastFor(tripId(req));
  if (!f) return res.status(404).json({ error: "Trip not found." });
  res.json({ ...f, running: running.has(tripId(req)) });
});

// Reads bookings and documents with Claude (takes up to a couple of minutes).
router.post("/refresh", async (req, res) => {
  const id = tripId(req);
  if (running.has(id)) return res.status(409).json({ error: "The forecast is already being worked out." });
  running.add(id);
  try { const r = await refreshForecast(id); res.json({ ...r, forecast: await forecastFor(id) }); }
  catch (e: any) { res.status(400).json({ error: String(e?.message ?? e).slice(0, 300) }); }
  finally { running.delete(id); }
});

// "More details" for itinerary entries, read from the trip's documents.
router.post("/details", async (req, res) => {
  try { res.json(await refreshItemDetails(tripId(req))); }
  catch (e: any) { res.status(400).json({ error: String(e?.message ?? e).slice(0, 300) }); }
});
router.get("/details/status", (req, res) => res.json({ running: detailsRunning(tripId(req)) }));

// Accepting turns the prediction into an "other cost" the user can edit; deleting that line brings the prediction back.
router.post("/:key/accept", async (req, res) => {
  const id = tripId(req), f = await forecastFor(id);
  const p = f?.predictions.find((x) => x.key === req.params.key) ?? f?.dismissed.find((x) => x.key === req.params.key);
  if (!p) return res.status(404).json({ error: "That prediction is no longer there." });
  const category = (CATEGORIES as readonly string[]).includes(p.category) ? p.category : "OTHER";
  const line = await prisma.budgetLine.create({ data: { tripId: id, category: category as any, label: p.label, estimated: Math.round(p.amount), forecastKey: p.key } });
  await prisma.costForecast.updateMany({ where: { tripId: id, key: p.key, status: "DISMISSED" }, data: { status: "SUGGESTED" } });
  res.json(line);
});

router.post("/:key/dismiss", async (req, res) => {
  const id = tripId(req), key = req.params.key;
  const f = await forecastFor(id);
  const p = f?.predictions.find((x) => x.key === key);
  if (!p) return res.status(404).json({ error: "That prediction is no longer there." });
  await prisma.costForecast.upsert({ where: { tripId_key: { tripId: id, key } }, update: { status: "DISMISSED" }, create: { tripId: id, key, category: p.category, label: p.label, amount: p.amount, status: "DISMISSED" } });
  res.json({ ok: true });
});

router.post("/:key/restore", async (req, res) => {
  const id = tripId(req), key = req.params.key;
  // a dismissed gap is only a marker row; a dismissed extra becomes a suggestion again
  if (key.startsWith("gap:")) await prisma.costForecast.deleteMany({ where: { tripId: id, key } });
  else await prisma.costForecast.updateMany({ where: { tripId: id, key }, data: { status: "SUGGESTED" } });
  res.json({ ok: true });
});

export default router;
