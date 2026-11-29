// Cost forecast: what a trip is still likely to cost beyond what is booked.
// Two layers:
//  1. Claude reads the trip's bookings and kept documents once and records what each booking covers
//     (nights, breakfast/lunch/dinner per date) on TripItem.includes, plus per-trip rates and one-off extras.
//  2. Plain logic then walks the trip day by day: a night or meal that no booking covers, that isn't spent
//     in transit, and that falls between leaving home and getting back, is a gap priced at the trip's rates.
// Gaps update by themselves as bookings change; only the rates and extras need a refresh.
import fs from "fs/promises";
import { simpleParser } from "mailparser";
import { prisma } from "../db";
import { askJson } from "./tripPlanningAi";
import { extractPdfText } from "./pdfText";
import { resolveRel } from "./docStore";

export const CATEGORIES = ["TRANSPORT", "FLIGHTS", "FUEL", "LODGING", "FOOD", "ACTIVITIES", "OTHER"] as const;
type Meal = "breakfast" | "lunch" | "dinner";
const MEALS: Meal[] = ["breakfast", "lunch", "dinner"];
const MEAL_TIME: Record<Meal, string> = { breakfast: "08:00", lunch: "12:30", dinner: "19:00" };
const NIGHT_TIME = "23:00";
const DAY = 86_400_000;
// where trips start and end (set HOME_CITY in .env); used to price flights that aren't booked yet
const HOME = process.env.HOME_CITY?.trim() || "the travelers' home city (infer it from any booked flights)";
const HELD_VEHICLE = /rental|car hire|rent[- ]a[- ]car|campervan|motorhome|\bRV\b/i;

/** Market prices for one area of the trip; dates are inclusive (the night of `to` is still in this area). */
export interface AreaRates { area: string; from: string | null; to: string | null; lodgingPerNight: number; breakfast: number; lunch: number; dinner: number; note?: string | null }
export interface Rates { currency: string; basis: string; season: string; areas: AreaRates[] }
interface DayCover { date: string; lodging?: boolean; breakfast?: boolean; lunch?: boolean; dinner?: boolean }
export interface Includes { days: DayCover[]; summary?: string | null }

export interface Prediction { key: string; kind: "gap" | "extra"; category: string; label: string; amount: number; reason: string; dates?: string[] }
export interface Forecast {
  ready: boolean; at: string | null; rates: Rates | null; travelers: number;
  days: number | null; assumed: Span["assumed"];   // set when the trip has no dates and a typical one was assumed
  predictions: Prediction[]; dismissed: Prediction[]; total: number;
  changedSince: number;   // booked items added or changed since the forecast last ran
  covered: { item: string; summary: string }[];
}

const isBooked = (s: string) => s === "BOOKED" || s === "CONFIRMED";
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const at = (date: string, time: string) => new Date(`${date}T${time}:00Z`).getTime();
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const fmtDates = (ds: string[]) => {
  const f = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return ds.length > 8 ? `${ds.slice(0, 7).map(f).join(", ")} and ${ds.length - 7} more` : ds.map(f).join(", ");
};

type TripForForecast = NonNullable<Awaited<ReturnType<typeof loadTrip>>>;
async function loadTrip(tripId: string) {
  return prisma.trip.findUnique({
    where: { id: tripId },
    include: { items: true, budgetLines: true, forecasts: true, destination: { select: { name: true, country: true, planYear: true, planSeason: true, bestSeason: true, days: true } }, insurance: { select: { provider: true } } },
  });
}

// An undated trip is forecast as a typical trip of its planned length, starting mid-way into its planned season.
const SEASON_START: Record<string, [number, number]> = { Winter: [0, 10], Spring: [3, 10], Summer: [6, 10], Fall: [9, 10] };
export interface Span { start: Date; end: Date; days: number; assumed: null | { season: string; year: number; days: number } }
export function tripSpan(trip: Pick<TripForForecast, "startDate" | "endDate" | "durationNights" | "travelSeason" | "destination">): Span | null {
  if (trip.startDate && trip.endDate) return { start: trip.startDate, end: trip.endDate, days: Math.round((Date.UTC(trip.endDate.getUTCFullYear(), trip.endDate.getUTCMonth(), trip.endDate.getUTCDate()) - Date.UTC(trip.startDate.getUTCFullYear(), trip.startDate.getUTCMonth(), trip.startDate.getUTCDate())) / DAY) + 1, assumed: null };
  const season = [trip.travelSeason, trip.destination?.planSeason, trip.destination?.bestSeason].find((x) => x && SEASON_START[x]);
  if (!season) return null;
  const days = Math.max(2, trip.durationNights ? trip.durationNights + 1 : trip.destination?.days ?? 10);
  const [m, d] = SEASON_START[season];
  let year = trip.destination?.planYear ?? new Date().getUTCFullYear();
  if (!trip.destination?.planYear && Date.UTC(year, m, d) < Date.now()) year++;
  const start = trip.startDate ?? new Date(Date.UTC(year, m, d));
  return { start, end: new Date(start.getTime() + (days - 1) * DAY), days, assumed: { season, year: start.getUTCFullYear(), days } };
}

/** Stored rates, upgrading the first format (one flat rate set) to a single all-trip area. */
function readRates(raw: unknown): Rates | null {
  const r = raw as any;
  if (!r) return null;
  if (Array.isArray(r.areas) && r.areas.length) return r as Rates;
  if (typeof r.lodgingPerNight === "number") return { currency: r.currency ?? "USD", basis: r.basis ?? "", season: "", areas: [{ area: "Whole trip", from: null, to: null, lodgingPerNight: r.lodgingPerNight, breakfast: r.breakfast, lunch: r.lunch, dinner: r.dinner }] };
  return null;
}
/** The area whose dates include `date` (else the nearest one before it, else the first). */
function areaFor(rates: Rates, date: string): AreaRates {
  const hit = rates.areas.find((a) => (!a.from || a.from <= date) && (!a.to || date <= a.to));
  if (hit) return hit;
  const before = rates.areas.filter((a) => a.from && a.from <= date).sort((a, b) => (b.from! < a.from! ? -1 : 1));
  return before[0] ?? rates.areas[0];
}

/** The predicted costs for a trip, from its stored rates, extras and booking coverage. No AI here. */
export function computeForecast(trip: TripForForecast): Forecast {
  const rates = readRates(trip.forecastRates);
  const travelers = Math.max(1, trip.travelers.length || 2);
  const accepted = new Set(trip.budgetLines.map((l) => l.forecastKey).filter(Boolean) as string[]);
  const dismissedKeys = new Set(trip.forecasts.filter((f) => f.status === "DISMISSED").map((f) => f.key));
  const live = trip.items.filter((i) => i.bookingStatus !== "CANCELLED");
  const changedSince = trip.forecastAt ? live.filter((i) => isBooked(i.bookingStatus) && i.updatedAt > trip.forecastAt!).length : 0;
  const covered = live.filter((i) => (i.includes as any)?.summary).map((i) => ({ item: i.title + (i.traveler ? ` (${i.traveler})` : ""), summary: String((i.includes as any).summary) }));
  const span = tripSpan(trip);
  const empty: Forecast = { ready: false, at: null, rates, travelers, days: span?.days ?? null, assumed: span?.assumed ?? null, predictions: [], dismissed: [], total: 0, changedSince, covered };
  if (!rates || !span) return empty;
  const tripStart = span.start, tripEnd = span.end;

  // when the travelers are away: from the first departure to the last arrival (else the trip dates)
  // actual travel legs: a rental car held for days isn't time spent in transit
  // (no length limit: a long-haul flight's local times can look longer than a day)
  const transports = live.filter((i) => i.type === "TRANSPORT" && i.startAt && i.endAt && isBooked(i.bookingStatus) && !HELD_VEHICLE.test(i.title))
    .map((i) => ({ s: i.startAt!.getTime(), e: i.endAt!.getTime() })).sort((a, b) => a.s - b.s);
  // the trip starts when the first leg leaves (if that's on or before the first day) and ends when the last one lands
  const dayStart = at(ymd(tripStart), "00:00"), dayEnd = at(ymd(tripEnd), "23:59");
  const firstLeg = transports[0]?.s, lastLeg = transports.length ? Math.max(...transports.map((t) => t.e)) : undefined;
  // with no booked travel, assume arriving around midday on the first day and leaving around midday on the last
  const lo = firstLeg != null && firstLeg < dayStart + DAY ? firstLeg : transports.length ? dayStart : dayStart + DAY / 2;
  const hi = lastLeg != null && lastLeg > dayEnd - DAY ? lastLeg : transports.length ? dayEnd : at(ymd(tripEnd), "12:00");
  const inTransit = (t: number) => transports.some((x) => x.s <= t && t <= x.e);

  // what bookings cover, per date
  const cover = new Map<string, DayCover>();
  const mark = (date: string, k: keyof Omit<DayCover, "date">) => { const c = cover.get(date) ?? { date }; c[k] = true; cover.set(date, c); };
  for (const i of live) {
    const inc = i.includes as unknown as Includes | null;
    for (const d of inc?.days ?? []) for (const k of ["lodging", ...MEALS] as const) if (d[k]) mark(d.date, k);
    // a booked stay covers its nights even before the forecast has read it
    if (i.type === "STAY" && isBooked(i.bookingStatus) && i.startAt) {
      const end = i.endAt && i.endAt > i.startAt ? i.endAt : new Date(i.startAt.getTime() + DAY);
      for (let t = Date.UTC(i.startAt.getUTCFullYear(), i.startAt.getUTCMonth(), i.startAt.getUTCDate()); t < end.getTime() - DAY / 2; t += DAY) mark(ymd(new Date(t)), "lodging");
    }
  }

  const gaps: Record<"lodging" | Meal, string[]> = { lodging: [], breakfast: [], lunch: [], dinner: [] };
  for (let t = Date.UTC(tripStart.getUTCFullYear(), tripStart.getUTCMonth(), tripStart.getUTCDate()); t <= tripEnd.getTime(); t += DAY) {
    const date = ymd(new Date(t)), c = cover.get(date);
    for (const m of MEALS) { const tm = at(date, MEAL_TIME[m]); if (tm >= lo && tm <= hi && !inTransit(tm) && !c?.[m]) gaps[m].push(date); }
    const tn = at(date, NIGHT_TIME);
    if (tn >= lo && tn <= hi && !inTransit(tn) && !c?.lodging) gaps.lodging.push(date);
  }

  // each gap date is priced at the rate for the area the travelers are in that day
  const priceGap = (dates: string[], rate: (a: AreaRates) => number, per: string) => {
    const byArea = new Map<string, { n: number; rate: number }>();
    let amount = 0;
    for (const d of dates) { const a = areaFor(rates, d), r = rate(a); amount += r; const e = byArea.get(a.area) ?? { n: 0, rate: r }; e.n++; byArea.set(a.area, e); }
    const how = [...byArea].map(([area, e]) => `${byArea.size > 1 || area !== "Whole trip" ? `${area}: ` : ""}${byArea.size > 1 ? `${e.n} × ` : ""}about ${Math.round(e.rate)} ${rates.currency}${per}`).join("; ");
    return { amount, how };
  };
  const all: Prediction[] = [];
  if (gaps.lodging.length) { const g = priceGap(gaps.lodging, (a) => a.lodgingPerNight, " a night");
    all.push({ key: "gap:lodging", kind: "gap", category: "LODGING", label: `${plural(gaps.lodging.length, "night")} without a booked stay`, amount: g.amount, dates: gaps.lodging,
      reason: `No booking covers the nights of ${fmtDates(gaps.lodging)}. ${g.how}.` }); }
  for (const m of MEALS) if (gaps[m].length) { const g = priceGap(gaps[m], (a) => a[m] * travelers, ` for ${travelers}`);
    all.push({ key: `gap:${m}`, kind: "gap", category: "FOOD", label: `${plural(gaps[m].length, m, m === "lunch" ? "lunches" : m + "s")} not included`, amount: g.amount, dates: gaps[m],
      reason: `Not included on ${fmtDates(gaps[m])}. ${g.how}.` }); }
  // an extra for the same amount as something already priced on the itinerary is that booking counted twice
  const priced = live.map((i) => i.cost ?? 0).filter((c) => c > 0);
  const repeats = (amount: number) => priced.some((c) => Math.abs(c - amount) <= Math.max(1, c * 0.01));
  for (const f of trip.forecasts.filter((x) => !x.key.startsWith("gap:") && !repeats(x.amount))) all.push({ key: f.key, kind: "extra", category: f.category, label: f.label, amount: f.amount, reason: f.reason ?? "" });

  const open = all.filter((p) => !accepted.has(p.key));
  const predictions = open.filter((p) => !dismissedKeys.has(p.key)), dismissed = open.filter((p) => dismissedKeys.has(p.key));
  return { ready: true, at: trip.forecastAt?.toISOString() ?? null, rates, travelers, days: span.days, assumed: span.assumed, predictions, dismissed, total: predictions.reduce((n, p) => n + p.amount, 0), changedSince, covered };
}

export async function forecastFor(tripId: string) {
  const trip = await loadTrip(tripId);
  return trip ? computeForecast(trip) : null;
}

/** Text of the trip's kept documents (PDF, email, text, saved pages), trimmed to fit one request. */
export async function documentTexts(tripId: string, budget = 160_000) {
  const docs = await prisma.tripDocument.findMany({ where: { tripId }, orderBy: { createdAt: "asc" } });
  const out: string[] = [];
  let used = 0;
  for (const d of docs) {
    if (used >= budget) break;
    try {
      const buf = await fs.readFile(resolveRel(d.relPath));
      let text = "";
      if (d.mime === "application/pdf" || /\.pdf$/i.test(d.name)) text = (await extractPdfText(buf)).text;
      else if (/rfc822/.test(d.mime) || /\.eml$/i.test(d.name)) { const m = await simpleParser(buf); text = `Subject: ${m.subject ?? ""}\n${m.text ?? ""}`; }
      else if (/html/.test(d.mime)) text = buf.toString("utf8").replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      else if (d.mime.startsWith("text/")) text = buf.toString("utf8");
      if (!text.trim()) continue;
      const part = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").slice(0, Math.min(80_000, budget - used));
      out.push(`--- Document "${d.name}" ---\n${part}`);
      used += part.length;
    } catch { /* a missing or unreadable file is skipped */ }
  }
  return out.join("\n\n");
}

/** Reads the trip's bookings and documents with Claude, stores coverage, rates and extras. */
export async function refreshForecast(tripId: string) {
  const trip = await loadTrip(tripId);
  if (!trip) throw new Error("Trip not found.");
  const span = tripSpan(trip);
  if (!span) throw new Error("Set the trip's dates, or a planned season on the roadmap, first: the forecast works day by day.");
  const prefs = await prisma.preferences.findUnique({ where: { id: "default" } });
  const travelers = Math.max(1, trip.travelers.length || 2);
  const live = trip.items.filter((i) => i.bookingStatus !== "CANCELLED");
  const itemLines = live.map((i) => `- id=${i.id} | ${i.type} | ${i.bookingStatus} | ${i.title}${i.traveler ? ` | for ${i.traveler}` : ""} | ${i.startAt ? i.startAt.toISOString().slice(0, 16) : "no date"}${i.endAt ? ` → ${i.endAt.toISOString().slice(0, 16)}` : ""}${i.cost ? " | priced" : ""}${i.notes ? ` | notes: ${i.notes.slice(0, 300)}` : ""}`).join("\n");
  const otherCosts = trip.budgetLines.map((l) => `- ${l.category}: ${l.label}`).join("\n") || "none";
  const docs = await documentTexts(tripId);

  const prompt = `You forecast the remaining costs of a trip that is partly booked.
Trip: "${trip.title}"${trip.destination ? ` to ${trip.destination.name}${trip.destination.country ? `, ${trip.destination.country}` : ""}` : ""}, ${ymd(span.start)} to ${ymd(span.end)}, ${travelers} travelers sharing a room.
${span.assumed ? `The dates aren't set yet: assume a typical ${span.days}-day trip in ${span.assumed.season} ${span.assumed.year} on the dates above, following the usual route for a first visit at this travel style (base the areas on that route), starting and ending at home in ${HOME}.
` : ""}
Travel style: ${prefs?.budgetStyle ?? "comfortable mid-range"}.${trip.insurance.length ? ` Travel insurance is already bought (${trip.insurance.map((x) => x.provider).join(", ")}): it counts as any travel protection or insurance the documents require, so never suggest insurance or a protection plan.` : ""}
Itinerary entries (times are local):
${itemLines || "none"}
Other costs already listed by the user:
${otherCosts}
Documents kept for this trip:
${docs || "none"}

Return JSON:
{"includes":[{"itemId":"id from the list","days":[{"date":"YYYY-MM-DD","lodging":true|false,"breakfast":true|false,"lunch":true|false,"dinner":true|false}],"summary":"one short line on what it covers, e.g. '18 nights, 17 breakfasts, 9 lunches, 6 dinners'"}],
"rates":{"currency":"USD","season":"the season and any peak periods, holidays or festivals during these dates that affect prices, e.g. 'Tết (Lunar New Year) Feb 6–10 2027: hotels and restaurants busier, many closed', or 'off-season'","basis":"one short sentence on the price level used",
 "areas":[{"area":"city or region name","from":"YYYY-MM-DD","to":"YYYY-MM-DD","lodgingPerNight":number,"breakfast":number,"lunch":number,"dinner":number,"note":"short: what drives these prices, e.g. 'beach-resort high season'"}]},
"extras":[{"key":"short-stable-slug e.g. visa, tips, transfers, optional-tours, spending","category":"${CATEGORIES.join("|")}","label":"short label","amount":number (all travelers together),"reason":"one sentence citing the document or the reason"}]}
Rules:
- "rates": one area for each part of the trip spent in a different city or region (from the itinerary and documents), in date order, together covering the whole trip. Prices are what the travelers would pay ON THOSE DATES there: apply the season, peak periods, holidays and festivals at those dates (state them in "season"). lodgingPerNight is one room for the travelers at their travel style; meals are per person. Always give real positive market prices for every area, even where a booking already covers lodging or meals (they price any night or meal a booking doesn't cover); never 0.
- "includes": only for BOOKED/CONFIRMED entries that cover nights or meals: stays, tour packages, cruises, and flights only if they include a night. Mark a date's lodging true when the travelers sleep that night in accommodation the booking provides (hotels, lodges or boats of a tour package or cruise count, even when the price breakdown doesn't list lodging separately; a package's itinerary naming the hotel or "overnight in …" for a day means that night is covered), and a meal true only when the booking or its documents say it is included on that date (tour itineraries often mark meals per day with B, L, D). For a package booked once per traveler, give the same days for each traveler's entry. When documents don't say, include only what is certain (a hotel's nights, plus breakfast only if stated).
- "extras": likely costs that no entry or listed cost covers: flights (category FLIGHTS) to get there and back from ${HOME} and between areas when they aren't booked (round-trip economy for all travelers, for these dates), the main ground transport between areas when not booked, entry visas or fees, tips and gratuities (use the operator's published guideline when the documents give one), airport transfers when the documents say they're not included, optional excursions the documents offer, local transport, and a modest spending allowance. Don't repeat meals or lodging (they're priced from the day-by-day gaps), anything already booked, priced or listed, or insurance when it's already bought. Amounts in USD.`;

  const j = await askJson(prompt, 16000, 240_000);
  const ids = new Set(live.map((i) => i.id));
  const okDate = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
  let covered = 0;
  for (const inc of Array.isArray(j.includes) ? j.includes : []) {
    if (!ids.has(inc?.itemId)) continue;
    const days = (Array.isArray(inc.days) ? inc.days : []).filter((d: any) => okDate(d?.date))
      .map((d: any) => ({ date: d.date, lodging: !!d.lodging, breakfast: !!d.breakfast, lunch: !!d.lunch, dinner: !!d.dinner }));
    await prisma.tripItem.update({ where: { id: inc.itemId }, data: { includes: { days, summary: typeof inc.summary === "string" ? inc.summary.slice(0, 200) : null } } });
    covered++;
  }
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
  const r = j.rates ?? {};
  const pos = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;
  // every area needs a real price for lodging and each meal; an area with a zero or missing price is dropped
  const areas: AreaRates[] = (Array.isArray(r.areas) ? r.areas : [])
    .filter((a: any) => typeof a?.area === "string" && pos(a.lodgingPerNight) && pos(a.breakfast) && pos(a.lunch) && pos(a.dinner))
    .map((a: any) => ({ area: a.area.slice(0, 80), from: okDate(a.from) ? a.from : null, to: okDate(a.to) ? a.to : null, lodgingPerNight: a.lodgingPerNight, breakfast: a.breakfast, lunch: a.lunch, dinner: a.dinner, note: typeof a.note === "string" ? a.note.slice(0, 200) : null }))
    .sort((a: AreaRates, b: AreaRates) => (a.from ?? "").localeCompare(b.from ?? ""));
  if (!areas.length) throw new Error("The forecast came back without usable prices. Try again.");
  const rates: Rates = { currency: typeof r.currency === "string" ? r.currency : "USD", basis: typeof r.basis === "string" ? r.basis.slice(0, 300) : "", season: typeof r.season === "string" ? r.season.slice(0, 400) : "", areas };

  // extras: replace the suggestions, keep dismissals (a dismissed key stays dismissed when suggested again)
  const dismissed = new Set(trip.forecasts.filter((f) => f.status === "DISMISSED").map((f) => f.key));
  const extras = (Array.isArray(j.extras) ? j.extras : []).filter((x: any) => typeof x?.key === "string" && typeof x?.label === "string" && n(x.amount) > 0)
    .map((x: any) => ({ key: x.key.toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 40), category: CATEGORIES.includes(x.category) ? x.category : "OTHER", label: x.label.slice(0, 120), amount: n(x.amount), reason: typeof x.reason === "string" ? x.reason.slice(0, 400) : null }))
    .filter((x: any, k: number, all: any[]) => !x.key.startsWith("gap") && all.findIndex((y) => y.key === x.key) === k)
    // meals and nights come from the day-by-day gaps; an extra for them would count them twice
    .filter((x: any) => x.category !== "LODGING" && !(x.category === "FOOD" && /meal|breakfast|lunch|dinner/i.test(`${x.key} ${x.label}`)) && !/\b(meals?|lodging|hotel|accommodation)\b/i.test(x.key));
  await prisma.$transaction([
    prisma.costForecast.deleteMany({ where: { tripId, status: "SUGGESTED" } }),
    ...extras.map((x: any) => dismissed.has(x.key)
      ? prisma.costForecast.update({ where: { tripId_key: { tripId, key: x.key } }, data: { category: x.category, label: x.label, amount: x.amount, reason: x.reason } })
      : prisma.costForecast.create({ data: { tripId, ...x } })),
    prisma.trip.update({ where: { id: tripId }, data: { forecastRates: rates as any, forecastAt: new Date() } }),
  ]);
  return { covered, extras: extras.length };
}
