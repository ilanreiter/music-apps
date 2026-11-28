import { BudgetLine, TripItem } from "../types";

export const isBookedStatus = (s: string) => s === "BOOKED" || s === "CONFIRMED";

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
  const plannedItems = live.filter((i) => !i.paid && !isBookedStatus(i.bookingStatus));
  const linePaid = lines.reduce((n, l) => n + (l.actual ?? 0), 0);
  const lineLeft = lines.reduce((n, l) => n + Math.max(0, l.estimated - (l.actual ?? 0)), 0);
  const paid = sum(paidItems) + linePaid;
  const owed = sum(owedItems);
  const planned = sum(plannedItems) + lineLeft;
  return { live, paidItems, owedItems, plannedItems, paid, owed, planned, total: paid + owed + planned };
}
