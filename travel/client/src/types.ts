export type DestinationStatus = "IDEA" | "RESEARCHING" | "PLANNED" | "BOOKED" | "VISITED" | "ARCHIVED";
export type TripStatus = "DRAFT" | "PLANNING" | "BOOKED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
export type TripItemType = "TRANSPORT" | "STAY" | "POI" | "ACTIVITY" | "OTHER";
export type BookingStatus = "IDEA" | "RESEARCHING" | "READY_TO_BOOK" | "BOOKED" | "CONFIRMED" | "CANCELLED";
export type BudgetCategory = "TRANSPORT" | "FLIGHTS" | "FUEL" | "LODGING" | "FOOD" | "ACTIVITIES" | "OTHER";
export type TripPlanningType = "SELF_PLANNED" | "GROUP" | "ORGANIZED";
export type TripGoal = "NATURE" | "SIGHTSEEING" | "CITY" | "RELAXATION" | "ADVENTURE" | "MIXED" | "OTHER";

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface Destination {
  id: string;
  name: string;
  country?: string | null;
  region?: string | null;
  notes?: string | null;
  status: DestinationStatus;
  priority: number;
  tags: string[];
  imageUrl?: string | null;
  roughCostEstimate?: number | null;
  bestSeason?: string | null;
  createdAt: string;
  updatedAt: string;
  _count?: { trips: number };
  trips?: { id: string; status: TripStatus }[];
}

export interface BookingAgent {
  id: string;
  name: string;
  type?: string | null;
  contact?: string | null;
  website?: string | null;
  notes?: string | null;
  _count?: { items: number };
}

export interface TripItem {
  id: string;
  sourceInboxId?: string | null;
  tripId: string;
  type: TripItemType;
  title: string;
  provider?: string | null;
  location?: string | null;
  lat?: number | null;
  lng?: number | null;
  fromLat?: number | null;
  fromLng?: number | null;
  startAt?: string | null;
  endAt?: string | null;
  cost?: number | null;
  costPerNight?: number | null;
  nights?: number | null;
  currency?: string | null;
  bookingStatus: BookingStatus;
  confirmationNo?: string | null;
  bookingUrl?: string | null;
  bookingAgentId?: string | null;
  bookingAgent?: BookingAgent | null;
  sortOrder: number;
  notes?: string | null;
  userNotes?: string | null;
  freeCancelUntil?: string | null;
  paid?: boolean;
  traveler?: string | null;
  /** More about the entry from the trip's documents. */
  details?: { text: string; docId: string | null; docName: string | null; mime: string | null; url: string | null; at: string } | null;
  /** What a booking covers (from the cost forecast): nights and meals per date. */
  includes?: { days: { date: string; lodging?: boolean; breakfast?: boolean; lunch?: boolean; dinner?: boolean }[]; summary?: string | null } | null;
}

export interface ChecklistItem {
  sourceInboxId?: string | null;
  id: string;
  tripId: string;
  text: string;
  category?: string | null;
  dueDate?: string | null;
  done: boolean;
  sortOrder: number;
}

export interface BudgetLine {
  id: string;
  tripId: string;
  category: BudgetCategory;
  label: string;
  estimated: number;
  actual?: number | null;
  currency: string;
}

export interface Resource {
  id: string;
  title: string;
  url?: string | null;
  category?: string | null;
  notes?: string | null;
  imageUrl?: string | null;
  destinationId?: string | null;
  tripId?: string | null;
}

export interface Trip {
  id: string;
  title: string;
  destinationId?: string | null;
  destination?: Destination | null;
  startDate?: string | null;
  endDate?: string | null;
  durationNights?: number | null;
  travelSeason?: string | null;
  planningType?: TripPlanningType | null;
  goal?: TripGoal | null;
  goalDetail?: string | null;
  status: TripStatus;
  travelers: string[];
  notes?: string | null;
  items: TripItem[];
  budgetLines: BudgetLine[];
  resources: Resource[];
  checklist?: ChecklistItem[];
  _count?: { items: number };
}

export interface Conflict {
  itemAId: string;
  itemBId: string;
  itemATitle: string;
  itemBTitle: string;
  reason: string;
}

export interface Traveler {
  id: string;
  name: string;
  age?: number | null;
  homeLocation?: string | null;
  avatarEmoji?: string | null;
  photoUrl?: string | null;
  travelPreferences?: string | null;
  stayPreferences?: string | null;
  transportPreferences?: string | null;
  foodPreferences?: string | null;
  notes?: string | null;
}

export interface Preferences {
  id: string;
  interests: string[];
  pace?: string | null;
  budgetStyle?: string | null;
  notes?: string | null;
}

export interface ProposedItem {
  day: number;
  type: TripItemType;
  title: string;
  time?: string | null;
  durationHours?: number | null;
  location?: string | null;
  lat?: number | null;
  lng?: number | null;
  notes?: string | null;
  estimatedCost?: number | null;
  costPerNight?: number | null;
  nights?: number | null;
}

export interface ProposedItinerary {
  summary?: string;
  items: ProposedItem[];
}

export interface RoadmapSettings {
  startYear: number; endYear: number; annualCap: number; maxFarPerYear: number;
  ageA: number | null; ageB: number | null; highMobilityUntil: number | null; ruleOrder: string[]; ruleDisabled: string[]; autoOrder: boolean; autoFromYear?: number | null;
}
export interface Pairing { id: string; name: string; year: number | null; quarter: string | null; savings: number }
export interface RoadmapDest {
  id: string; name: string; country?: string | null; countryCode?: string | null; status: DestinationStatus; priority: number; notes: string | null;
  planYear: number | null; planSeason: string | null; tier: string | null; isFar: boolean;
  days: number | null; dailyCost: number | null; transitCost: number | null; mobility: string | null;
  pairingId: string | null; bestSeason: string | null; secondSeason: string | null;
  weather: string | null; weatherAlt: string | null; lat: number | null; lng: number | null;
  suggestedYear: number | null; suggestedSeason: string | null; suggestedPriority: number | null; pinned: boolean; seasonFactors?: Record<string, number> | null;
  _count: { trips: number }; trips: { id: string }[];
  /** Set once the destination's trip has real dates: those dates and the trip's own money. */
  /** Set for an undated trip whose costs have been forecast: that total replaces the planning estimate. */
  forecast?: { total: number; days: number | null; assumed: boolean } | null;
  trip?: { id: string; startDate: string; endDate: string; days: number; estimate: number; booked: number; paid: number; predicted?: number } | null;
}
export interface RoadmapData { settings: RoadmapSettings; pairings: Pairing[]; destinations: RoadmapDest[] }
