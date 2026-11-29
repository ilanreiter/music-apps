import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db";

const router = Router({ mergeParams: true });

const itemSchema = z.object({
  type: z.enum(["TRANSPORT", "STAY", "POI", "ACTIVITY", "OTHER"]),
  title: z.string().min(1),
  provider: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  startAt: z.string().datetime().nullable().optional(),
  endAt: z.string().datetime().nullable().optional(),
  cost: z.number().nullable().optional(),
  costPerNight: z.number().nullable().optional(),
  nights: z.number().int().nullable().optional(),
  currency: z.string().nullable().optional(),
  bookingStatus: z.enum(["IDEA", "RESEARCHING", "READY_TO_BOOK", "BOOKED", "CONFIRMED", "CANCELLED"]).optional(),
  confirmationNo: z.string().nullable().optional(),
  bookingUrl: z.string().nullable().optional(),
  bookingAgentId: z.string().nullable().optional(),
  sortOrder: z.number().int().optional(),
  notes: z.string().nullable().optional(),
  userNotes: z.string().nullable().optional(),
  freeCancelUntil: z.string().datetime().nullable().optional(),
  paid: z.boolean().optional(),
  traveler: z.string().nullable().optional(),
});

function toDate(v: string | null | undefined) {
  if (v === undefined) return undefined;
  return v ? new Date(v) : null;
}

router.post("/", async (req, res) => {
  const parsed = itemSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const { startAt, endAt, freeCancelUntil, ...rest } = parsed.data;
  const item = await prisma.tripItem.create({
    data: {
      ...rest,
      freeCancelUntil: toDate(freeCancelUntil) ?? undefined,
      tripId: (req.params as Record<string, string>).tripId,
      startAt: toDate(startAt) ?? undefined,
      endAt: toDate(endAt) ?? undefined,
    },
  });
  res.status(201).json(item);
});

router.patch("/:itemId", async (req, res) => {
  const parsed = itemSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const { startAt, endAt, freeCancelUntil, ...rest } = parsed.data;
  const item = await prisma.tripItem.update({
    where: { id: req.params.itemId },
    data: {
      ...rest,
      ...(freeCancelUntil !== undefined && { freeCancelUntil: toDate(freeCancelUntil) }),
      ...(startAt !== undefined && { startAt: toDate(startAt) }),
      ...(endAt !== undefined && { endAt: toDate(endAt) }),
    },
  });
  res.json(item);
});

// Combine entries that are really one thing (e.g. each traveler's ticket for the same flight) into one card:
// travelers, confirmation numbers and notes are joined, costs added up, and the furthest-along booking status kept.
const STATUS_RANK = ["CANCELLED", "IDEA", "RESEARCHING", "READY_TO_BOOK", "BOOKED", "CONFIRMED"];
router.post("/merge", async (req, res) => {
  const parsed = z.object({ ids: z.array(z.string()).min(2) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Pick at least two entries to combine." });
  const tripId = (req.params as Record<string, string>).tripId;
  const found = await prisma.tripItem.findMany({ where: { tripId, id: { in: parsed.data.ids } }, orderBy: { createdAt: "asc" } });
  if (found.length < 2) return res.status(404).json({ error: "Those entries aren't on this trip." });
  const items = parsed.data.ids.map((id) => found.find((f) => f.id === id)!).filter(Boolean);
  const keep = items[0];
  const distinct = (xs: (string | null | undefined)[]) => [...new Set(xs.map((x) => x?.trim()).filter((x): x is string => !!x))];
  const joined = (xs: (string | null | undefined)[], sep: string) => distinct(xs).join(sep) || null;
  const time = (d: Date | null) => d?.getTime() ?? null;
  const starts = items.map((i) => time(i.startAt)).filter((t): t is number => t != null);
  const ends = items.map((i) => time(i.endAt)).filter((t): t is number => t != null);
  const cancels = items.map((i) => time(i.freeCancelUntil)).filter((t): t is number => t != null);
  const costs = items.map((i) => i.cost).filter((c): c is number => c != null);
  const perNight = items.every((i) => i.costPerNight != null) ? items.reduce((a, i) => a + i.costPerNight!, 0) : keep.costPerNight;
  const travelers = distinct(items.map((i) => i.traveler));
  const status = items.map((i) => i.bookingStatus).sort((a, b) => STATUS_RANK.indexOf(b) - STATUS_RANK.indexOf(a))[0];
  const first = <K extends keyof typeof keep>(k: K) => items.find((i) => i[k] != null)?.[k] ?? null;
  const merged = await prisma.$transaction(async (tx) => {
    const m = await tx.tripItem.update({
      where: { id: keep.id },
      data: {
        startAt: starts.length ? new Date(Math.min(...starts)) : null,
        endAt: ends.length ? new Date(Math.max(...ends)) : null,
        freeCancelUntil: cancels.length ? new Date(Math.min(...cancels)) : null,
        cost: costs.length ? costs.reduce((a, c) => a + c, 0) : null,
        costPerNight: perNight,
        paid: items.every((i) => i.paid || i.cost == null) && items.some((i) => i.paid),
        bookingStatus: status,
        // Travelers who share the card travel together, so it's no longer one person's ticket.
        traveler: travelers.length === 1 && items.every((i) => i.traveler?.trim() === travelers[0]) ? travelers[0] : null,
        confirmationNo: joined(items.map((i) => i.confirmationNo), ", "),
        provider: first("provider") as string | null,
        location: first("location") as string | null,
        bookingUrl: first("bookingUrl") as string | null,
        bookingAgentId: first("bookingAgentId") as string | null,
        sourceInboxId: first("sourceInboxId") as string | null,
        notes: joined(items.map((i) => i.notes), " · "),
        userNotes: joined(items.map((i) => i.userNotes), "\n"),
        details: (first("details") ?? undefined) as any,
        includes: (first("includes") ?? undefined) as any,
      },
    });
    await tx.tripItem.deleteMany({ where: { id: { in: items.slice(1).map((i) => i.id) } } });
    return m;
  });
  res.json(merged);
});

router.delete("/:itemId", async (req, res) => {
  await prisma.tripItem.delete({ where: { id: req.params.itemId } });
  res.status(204).end();
});

// Clears every item on a trip in one shot — used by the "regenerate itinerary"
// flow before applying a fresh AI proposal or a re-import. The client is
// responsible for confirming this destructive action with the user first.
router.delete("/", async (req, res) => {
  const tripId = (req.params as Record<string, string>).tripId;
  await prisma.tripItem.deleteMany({ where: { tripId } });
  res.status(204).end();
});

const bulkItemSchema = z.object({
  day: z.number().int().min(1),
  type: z.enum(["TRANSPORT", "STAY", "POI", "ACTIVITY", "OTHER"]),
  title: z.string().min(1),
  time: z.string().nullable().optional(),
  durationHours: z.number().nullable().optional(),
  location: z.string().nullable().optional(),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  notes: z.string().nullable().optional(),
  estimatedCost: z.number().nullable().optional(),
  costPerNight: z.number().nullable().optional(),
  nights: z.number().int().nullable().optional(),
});

const bulkSchema = z.object({ items: z.array(bulkItemSchema).min(1) });

// Trips planned before exact dates are picked have no real anchor date, but
// we still want to preserve the AI's time-of-day and duration for each item
// (otherwise "10:00, 2h" is silently thrown away). This fixed, meaningless
// date anchors day/time arithmetic in that case; the client knows to render
// only the time portion (not this date) when trip.startDate is null.
const UNDATED_TRIP_ANCHOR = new Date(Date.UTC(2000, 0, 1));

// Applies a day-relative AI proposal (from /trips/:id/propose-itinerary or
// /import-itinerary) to real TripItems, resolving day+time into datetimes
// (real ones if the trip has a start date, otherwise anchored to a fixed
// placeholder date so time-of-day and duration still round-trip).
// Add places (e.g. imported from Google Maps) as points of interest.
router.post("/places", async (req, res) => {
  const parsed = z.object({ places: z.array(z.object({
    title: z.string().min(1), lat: z.number().nullable(), lng: z.number().nullable(), notes: z.string().nullable().optional(), url: z.string().nullable().optional(),
  })).min(1).max(300) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const tripId = (req.params as Record<string, string>).tripId;
  const trip = await prisma.trip.findUnique({ where: { id: tripId }, include: { _count: { select: { items: true } } } });
  if (!trip) return res.status(404).json({ error: "Trip not found" });
  const created = await prisma.$transaction(parsed.data.places.map((p, n) => prisma.tripItem.create({
    data: {
      tripId, type: "POI", title: p.title, lat: p.lat ?? undefined, lng: p.lng ?? undefined, bookingUrl: p.url ?? undefined,
      notes: p.notes ?? undefined, sortOrder: trip._count.items + n, bookingStatus: "IDEA",
    },
  })));
  res.status(201).json({ added: created.length });
});

router.post("/bulk", async (req, res) => {
  const parsed = bulkSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const tripId = (req.params as Record<string, string>).tripId;
  const trip = await prisma.trip.findUnique({ where: { id: tripId } });
  if (!trip) return res.status(404).json({ error: "Trip not found" });

  const created = await prisma.$transaction(
    parsed.data.items.map((item, index) => {
      const [h, m] = (item.time || "09:00").split(":").map((n) => parseInt(n, 10) || 0);
      const startAt = new Date(trip.startDate ?? UNDATED_TRIP_ANCHOR);
      startAt.setDate(startAt.getDate() + (item.day - 1));
      startAt.setHours(h, m, 0, 0);
      const endAt = item.durationHours ? new Date(startAt.getTime() + item.durationHours * 3600_000) : undefined;

      const notes = item.notes ?? undefined;

      // For STAY items, the total is always costPerNight * nights, computed
      // here — the AI's own arithmetic on a multi-step multiplication is not
      // trusted. Any estimatedCost sent alongside is ignored for STAY.
      const cost =
        item.type === "STAY" && item.costPerNight != null && item.nights != null
          ? item.costPerNight * item.nights
          : item.estimatedCost ?? undefined;

      return prisma.tripItem.create({
        data: {
          tripId,
          type: item.type,
          title: item.title,
          location: item.location ?? undefined,
          lat: item.lat ?? undefined,
          lng: item.lng ?? undefined,
          cost,
          costPerNight: item.type === "STAY" ? item.costPerNight ?? undefined : undefined,
          nights: item.type === "STAY" ? item.nights ?? undefined : undefined,
          startAt,
          endAt,
          notes,
          sortOrder: item.day * 100 + index,
        },
      });
    })
  );

  res.status(201).json(created);
});

export default router;
