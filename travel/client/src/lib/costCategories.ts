import { TripItem, TripItemType } from "../types";

export const BUDGET_CATEGORIES = ["TRANSPORT", "FLIGHTS", "FUEL", "LODGING", "FOOD", "ACTIVITIES", "OTHER"] as const;

export const CATEGORY_TONE: Record<(typeof BUDGET_CATEGORIES)[number], string> = {
  TRANSPORT: "blue",
  FLIGHTS: "indigo",
  FUEL: "red",
  LODGING: "purple",
  FOOD: "amber",
  ACTIVITIES: "green",
  OTHER: "slate",
};

const CATEGORY_EMOJI: Record<(typeof BUDGET_CATEGORIES)[number], string> = {
  TRANSPORT: "🚗",
  FLIGHTS: "✈️",
  FUEL: "⛽",
  LODGING: "🏨",
  FOOD: "🍽️",
  ACTIVITIES: "🎟️",
  OTHER: "📦",
};

export function categoryLabel(cat: (typeof BUDGET_CATEGORIES)[number]): string {
  return `${CATEGORY_EMOJI[cat]} ${cat}`;
}

// Maps itinerary item types to the closest budget category, so AI/manual
// cost estimates on itinerary items can be folded into the budget totals
// without the user re-entering them by hand.
const ITEM_TYPE_TO_BUDGET_CATEGORY: Record<TripItemType, (typeof BUDGET_CATEGORIES)[number]> = {
  TRANSPORT: "TRANSPORT",
  STAY: "LODGING",
  POI: "ACTIVITIES",
  ACTIVITY: "ACTIVITIES",
  OTHER: "OTHER",
};

// Item type alone can't distinguish a meal, a flight, or a fuel line from any
// other TRANSPORT/OTHER/ACTIVITY item, so a title match routes these to their
// own category regardless of what type the AI (or a manual add) tagged them
// with. Fuel is deliberately its own category, not folded into TRANSPORT —
// the AI prices the drive/flight itself as the transport cost (often $0 for
// a personal car) and fuel as a separate line, so merging them would still
// leave "Transport" looking wrong for a road trip.
const FOOD_TITLE_PATTERN = /\b(meal|meals|breakfast|lunch|dinner|food)\b/i;
const FLIGHT_TITLE_PATTERN = /\b(flight|flights|airfare|airline)\b/i;
const FUEL_TITLE_PATTERN = /\b(gas|fuel|gasoline|petrol)\b/i;

export function budgetCategoryForItem(item: TripItem): (typeof BUDGET_CATEGORIES)[number] {
  if (FOOD_TITLE_PATTERN.test(item.title)) return "FOOD";
  if (FUEL_TITLE_PATTERN.test(item.title)) return "FUEL";
  if (item.type === "TRANSPORT" && FLIGHT_TITLE_PATTERN.test(item.title)) return "FLIGHTS";
  return ITEM_TYPE_TO_BUDGET_CATEGORY[item.type];
}
