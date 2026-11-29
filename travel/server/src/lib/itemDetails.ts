// "More details" for itinerary entries: the fuller description a trip's documents give for each entry
// (a tour's day-by-day text, a hotel's address and check-in rules, a flight's baggage terms), plus any
// link the document gives for it. Read once with Claude and stored on TripItem.details.
import { prisma } from "../db";
import { askJson } from "./tripPlanningAi";
import { documentTexts } from "./forecast";

// prices stay on the Costs tab: any line in a description that carries a money amount is dropped
const MONEY = /([$€£¥₫]\s?\d)|(\d[\d,.]*\s?(USD|US\$|EUR|GBP|VND|dollars?)\b)/i;
export const withoutPrices = (text: string) => text.split("\n").filter((l) => !MONEY.test(l)).join("\n").replace(/[^.\n]*?(costs?|fee|price|charge)[^.\n]*?\d[^.\n]*\./gi, (m) => (MONEY.test(m) ? "" : m)).trim();

export interface ItemDetails { text: string; docId: string | null; docName: string | null; mime: string | null; url: string | null; at: string }

const running = new Set<string>();
export const detailsRunning = (tripId: string) => running.has(tripId);

export async function refreshItemDetails(tripId: string) {
  if (running.has(tripId)) return { updated: 0 };
  running.add(tripId);
  try {
    const [items, docs] = await Promise.all([
      prisma.tripItem.findMany({ where: { tripId, bookingStatus: { not: "CANCELLED" } }, orderBy: { startAt: "asc" } }),
      prisma.tripDocument.findMany({ where: { tripId }, select: { id: true, name: true, mime: true } }),
    ]);
    if (!items.length || !docs.length) return { updated: 0 };
    const text = await documentTexts(tripId);
    if (!text.trim()) return { updated: 0 };
    const list = items.map((i) => `- id=${i.id} | ${i.type} | ${i.title}${i.traveler ? ` | for ${i.traveler}` : ""} | ${i.startAt ? i.startAt.toISOString().slice(0, 16) : "no date"}${i.location ? ` | ${i.location}` : ""}${i.notes ? ` | notes: ${i.notes.slice(0, 200)}` : ""}`).join("\n");
    const prompt = `Below are a trip's itinerary entries and the documents kept for the trip. For each entry that a document describes in more detail than the entry's own title and notes, copy that description.
Entries:
${list}

${text}

Return JSON: {"details":[{"itemId":"id from the list","doc":"exact document name it comes from","text":"the document's description of this entry: what happens, places, times, what's included, practical notes. Keep the document's wording and facts, tidy it into short paragraphs or '- ' bullet lines, up to about 1200 characters. Never add anything the document doesn't say.","url":"a web link the document gives for this entry, or null"}]}
Rules: only entries the documents really describe; skip an entry when the document adds nothing beyond its title. For per-traveler copies of the same booking, give the same details for each copy. Leave out prices and payment amounts.`;
    const j = await askJson(prompt, 16000, 240_000);
    const byId = new Map(items.map((i) => [i.id, i]));
    const byName = new Map(docs.map((d) => [d.name.toLowerCase(), d]));
    let updated = 0;
    for (const d of Array.isArray(j.details) ? j.details : []) {
      if (!byId.has(d?.itemId) || typeof d.text !== "string" || d.text.trim().length < 20) continue;
      const doc = typeof d.doc === "string" ? byName.get(d.doc.toLowerCase()) ?? docs.find((x) => d.doc.toLowerCase().includes(x.name.toLowerCase().replace(/\.[a-z0-9]+$/, ""))) ?? null : null;
      // only links that really appear in the documents
      const url = typeof d.url === "string" && /^https?:\/\//.test(d.url) && text.includes(d.url.replace(/\/$/, "")) ? d.url : null;
      const clean = withoutPrices(d.text);
      if (clean.length < 20) continue;
      const details: ItemDetails = { text: clean.slice(0, 2000), docId: doc?.id ?? null, docName: doc?.name ?? null, mime: doc?.mime ?? null, url, at: new Date().toISOString() };
      await prisma.tripItem.update({ where: { id: d.itemId }, data: { details: details as any } });
      updated++;
    }
    return { updated };
  } finally { running.delete(tripId); }
}
