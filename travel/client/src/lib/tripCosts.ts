import { useEffect, useState } from "react";
import { api } from "./api";
import { BudgetLine, TripItem } from "../types";

export const isBookedStatus = (s: string) => s === "BOOKED" || s === "CONFIRMED";

const DAY = 86_400_000;
const dayOf = (iso: string) => iso.slice(0, 10);
const HELD_VEHICLE = /rental|car hire|rent[- ]a[- ]car|campervan|motorhome|\bRV\b/i;

/**
 * The booking that already takes care of a not-yet-booked itinerary entry, if any. Every tab uses this,
 * so an entry is "to book" in one place only when it is "to book" everywhere:
 *  - a day of a booked package (a multi-day tour or cruise, or a booking whose documents list what it covers)
 *    includes that day's activities, transfers and stays;
 *  - a placeholder stay on a night a booked stay covers, or a placeholder journey on a day a booked flight or
 *    transfer travels, is that booking.
 */
export function coveringBooking(item: TripItem, items: TripItem[]): TripItem | null {
  if (isBookedStatus(item.bookingStatus) || item.bookingStatus === "CANCELLED" || item.type === "POI" || !item.startAt) return null;
  const date = dayOf(item.startAt);
  const booked = items.filter((b) => b.id !== item.id && isBookedStatus(b.bookingStatus) && b.startAt);
  for (const b of booked) {
    const days = b.includes?.days ?? [];
    const span = b.endAt ? new Date(b.endAt).getTime() - new Date(b.startAt!).getTime() : 0;
    const isPackage = !HELD_VEHICLE.test(b.title) && (days.length > 1 || ((b.type === "ACTIVITY" || b.type === "OTHER") && span > DAY));
    if (!isPackage) continue;
    if (days.length ? days.some((d) => d.date === date && (item.type !== "STAY" || d.lodging)) : date >= dayOf(b.startAt!) && date <= dayOf(b.endAt!)) return b;
  }
  if (item.type === "STAY") return booked.find((b) => b.type === "STAY" && dayOf(b.startAt!) <= date && date < (b.endAt ? dayOf(b.endAt) : dayOf(new Date(new Date(b.startAt!).getTime() + DAY).toISOString()))) ?? null;
  // a placeholder journey is a booked one when it travels the same day to the same place (or names no place at all)
  const near = (a: TripItem, b: TripItem) => a.lat == null || a.lng == null || (b.lat != null && b.lng != null && Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) < 0.5);
  if (item.type === "TRANSPORT") return booked.find((b) => b.type === "TRANSPORT" && !HELD_VEHICLE.test(b.title) && (dayOf(b.startAt!) === date || (b.endAt && dayOf(b.endAt) === date)) && near(item, b)) ?? null;
  return null;
}

/**
 * A trip's money in one place. Itinerary items carry their own cost and paid flag; "other costs"
 * (visas, meals, tips…) are budget lines with an estimate and, once spent, an actual amount.
 * The server's roadmap card facts use the same rules (server/src/routes/roadmap.ts → tripFacts).
 */
export function tripCosts(items: TripItem[], lines: BudgetLine[]) {
  const live = items.filter((i) => i.bookingStatus !== "CANCELLED" && (i.cost ?? 0) > 0);
  const sum = (l: TripItem[]) => l.reduce((n, i) => n + (i.cost ?? 0), 0);
  const paidItems = live.filter((i) => i.paid);
  const owedItems = live.filter((i) => !i.paid && isBookedStatus(i.bookingStatus));
  // an entry a booking already includes isn't a separate cost
  const plannedItems = live.filter((i) => !i.paid && !isBookedStatus(i.bookingStatus) && !coveringBooking(i, items));
  const linePaid = lines.reduce((n, l) => n + (l.actual ?? 0), 0);
  const lineLeft = lines.reduce((n, l) => n + Math.max(0, l.estimated - (l.actual ?? 0)), 0);
  const paid = sum(paidItems) + linePaid;
  const owed = sum(owedItems);
  const planned = sum(plannedItems) + lineLeft;
  const counted = new Set([...paidItems, ...owedItems, ...plannedItems]);
  return { live: live.filter((i) => counted.has(i)), paidItems, owedItems, plannedItems, paid, owed, planned, total: paid + owed + planned };
}

/** Trip length in days (inclusive of both dates), or null when the dates aren't set. */
export function tripDays(start?: string | null, end?: string | null) {
  if (!start || !end) return null;
  const d = (s: string) => Math.floor(new Date(s).getTime() / 86_400_000);
  return Math.max(1, d(end) - d(start) + 1);
}

/** The cost forecast's predicted total for a trip (0 until a forecast has been run); refetches when `dep` changes. */
export function usePredictedTotal(tripId: string, dep: unknown) {
  const [total, setTotal] = useState(0);
  useEffect(() => { api.get<{ ready: boolean; total: number }>(`/trips/${tripId}/forecast`).then((f) => setTotal(f.ready ? f.total : 0)).catch(() => {}); }, [tripId, dep]);
  return total;
}
