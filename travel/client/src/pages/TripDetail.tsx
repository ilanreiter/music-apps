import React, { useEffect, useState } from "react";
import { lazyWithReload, LazyBoundary } from "../lib/lazyReload";
import ResourceThumb from "../components/ResourceThumb";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { BookingAgent, BookingStatus, BudgetLine, Conflict, RoadmapData, RoadmapDest, Trip, TripItem, TripItemType } from "../types";
import { Badge, BadgeSelect, Button, Card, Input, Label, PageHeader, Select, Textarea } from "../components/ui";
import TripSetup from "../components/TripSetup";
import OverviewTab, { PlanTab } from "../components/trip/OverviewTab";
import ItemForm from "../components/trip/ItemForm";
import BookingsTab from "../components/trip/BookingsTab";
import ChecklistTab from "../components/trip/ChecklistTab";
import PlacesImport from "../components/trip/PlacesImport";
import ImportCard from "../components/trip/ImportCard";
import DocumentsTab from "../components/trip/DocumentsTab";
import InsuranceTab from "../components/trip/InsuranceTab";
import SourceLink from "../components/SourceLink";
import { WorldMapDefs } from "../components/WorldMap";
import { Card_, GroupCard } from "./Dashboard";
import { AlertTriangleIcon } from "../components/icons";
import type { MapPoint } from "../components/RouteMap";
import { colorForDay } from "../lib/dayColors";
import { coveringBooking } from "../lib/tripCosts";
import { BUDGET_CATEGORIES, CATEGORY_TONE, budgetCategoryForItem, categoryLabel } from "../lib/costCategories";
import CostsTab from "../components/trip/CostsTab";
import ItemRefs from "../components/trip/ItemRefs";

const RouteMap = lazyWithReload(() => import("../components/RouteMap"));

const TABS: PlanTab[] = ["Overview", "Itinerary", "Bookings", "Insurance", "Checklist", "Route", "Costs", "Resources", "Documents"];
type Tab = PlanTab;

const BOOKING_TONE: Record<BookingStatus, string> = {
  IDEA: "slate",
  RESEARCHING: "amber",
  READY_TO_BOOK: "blue",
  BOOKED: "purple",
  CONFIRMED: "green",
  CANCELLED: "red",
};

// Entry times are the destination's wall-clock time kept in UTC fields (a 9:00 activity is 09:00Z), so days and times
// are read with UTC getters; the browser's own zone would shift them (9:00 showing as 4:00 AM five hours behind UTC).
function startOfDay(iso: string) {
  return Date.parse(iso.slice(0, 10) + "T00:00:00Z");
}
const clockOf = (iso: string) => {
  const d = new Date(iso), h = d.getUTCHours(), m = d.getUTCMinutes();
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};

// When the trip has no real start date, item times are anchored to a fixed
// placeholder date server-side (see tripItems.ts) purely to preserve
// time-of-day and duration — that date itself is meaningless and must not
// be shown to the user, only the clock time.
function formatItemTime(trip: Trip, iso: string): string {
  const d = new Date(iso);
  if (trip.startDate) return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}, ${clockOf(iso)}`;
  // Undated trips anchor items to a fixed placeholder UTC date purely to
  // preserve time-of-day (see UNDATED_TRIP_ANCHOR in tripItems.ts) — that
  // clock time was set as UTC server-side, so it must be read back with the
  // UTC getters here too. Using the local-time formatter instead would shift
  // the displayed hour by the browser's timezone offset for no reason (e.g.
  // a stored "09:00" showing as "4:00 AM" in US Central).
  const hours = d.getUTCHours();
  const minutes = d.getUTCMinutes();
  const period = hours >= 12 ? "PM" : "AM";
  const displayHour = hours % 12 === 0 ? 12 : hours % 12;
  return `${displayHour}:${String(minutes).padStart(2, "0")} ${period}`;
}

function formatDuration(startAt?: string | null, endAt?: string | null): string | null {
  if (!startAt || !endAt) return null;
  const minutes = Math.round((new Date(endAt).getTime() - new Date(startAt).getTime()) / 60_000);
  if (minutes <= 0) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

// Best-effort day number for the leftmost column. Prefers the trip's actual
// start date; falls back to the earliest dated item in the trip (for trips
// planned before exact dates are known); falls back to a "Day N" prefix left
// in notes by the AI propose/import flow (used when neither the trip nor any
// item has a real date yet). Returns null when none of that is available.
const isRouteLike = (i: TripItem) => i.type === "TRANSPORT" && /→|->|\bto\b/i.test(i.title);

/** Map steps in time order, one per itinerary item that has a location. A flight or drive also carries where it departs from. Per-traveler copies of the same leg count once. */
function mapStops(trip: Trip, items: TripItem[]): MapPoint[] {
  const seen = new Set<string>();
  const sorted = [...items].sort((a, b) => (a.startAt ?? "").localeCompare(b.startAt ?? "") || a.sortOrder - b.sortOrder);
  const out: MapPoint[] = [];
  for (const i of sorted) {
    if (i.lat == null || i.lng == null || /rental|car hire/i.test(i.title)) continue; // a rental car is held, not a place
    const key = `${i.title.toLowerCase()}|${i.startAt ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: i.id, title: i.title, lat: i.lat, lng: i.lng, day: dayNumberFor(trip, i), from: isRouteLike(i) && i.fromLat != null && i.fromLng != null ? { lat: i.fromLat, lng: i.fromLng } : null });
  }
  return out;
}

function dayNumberFor(trip: Trip, item: TripItem): number | null {
  if (trip.startDate && item.startAt) {
    return Math.round((startOfDay(item.startAt) - startOfDay(trip.startDate)) / 86_400_000) + 1;
  }
  if (item.startAt) {
    const datedStarts = trip.items.filter((i) => i.startAt).map((i) => startOfDay(i.startAt as string));
    if (datedStarts.length) {
      const earliest = Math.min(...datedStarts);
      return Math.round((startOfDay(item.startAt) - earliest) / 86_400_000) + 1;
    }
  }
  const match = item.notes?.match(/^Day (\d+)/);
  return match ? parseInt(match[1], 10) : null;
}

export default function TripDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [agents, setAgents] = useState<BookingAgent[]>([]);
  const [params] = useSearchParams();
  const tabParam = (({ Budget: "Costs", Schedule: "Itinerary" } as Record<string, string>)[params.get("tab") ?? ""] ?? params.get("tab")) as Tab | null;  // old Budget → Costs; Schedule is now part of Itinerary
  const [tab, setTab] = useState<Tab>(tabParam && TABS.includes(tabParam) ? tabParam : "Overview");
  // search results link to a tab (?tab=Bookings); follow it when it changes on the same trip page
  useEffect(() => { if (tabParam && TABS.includes(tabParam)) setTab(tabParam); }, [tabParam, id]);
  const [showItemForm, setShowItemForm] = useState(false);
  const [roadmap, setRoadmap] = useState<RoadmapData | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [bookingsPanel, setBookingsPanel] = useState<"" | "email">("");
  const importBookings = () => navigate(`/import?trip=${id}`);

  function load() {
    if (!id) return;
    api.get<Trip>(`/trips/${id}`).then(setTrip).catch(() => {});
    api.get<Conflict[]>(`/trips/${id}/conflicts`).then(setConflicts).catch(() => {});
    api.get<RoadmapData>("/roadmap").then(setRoadmap).catch(() => {});  // the card above shows this trip's dates and costs
  }

  useEffect(() => {
    load();
    api.get<BookingAgent[]>("/booking-agents").then(setAgents).catch(() => {});
  }, [id]);

  async function deleteTrip() {
    if (!trip) return;
    if (!confirm(`Delete "${trip.title}"? This permanently removes the trip and all its itinerary items, budget lines, and resources. This cannot be undone.`)) return;
    await api.delete(`/trips/${trip.id}`);
    navigate("/");
  }

  if (!trip) return <p className="text-sm text-slate-500">Loading…</p>;

  // The destination's card from the dashboard (flag, map, seasons, duration, cost, difficulty, weather) — plus any trips combined with it.
  const planned: RoadmapDest | undefined = roadmap?.destinations.find((x) => x.id === trip.destinationId);
  const mates = planned?.pairingId ? roadmap!.destinations.filter((x) => x.pairingId === planned.pairingId && x.status !== "VISITED") : planned ? [planned] : [];
  const rank = planned && roadmap ? [...roadmap.destinations].sort((a, b) => a.priority - b.priority).findIndex((x) => x.id === planned.id) + 1 : 0;
  const pairingName = planned?.pairingId ? roadmap?.pairings.find((p) => p.id === planned.pairingId)?.name : undefined;

  // Places for the Overview map: itinerary items with coordinates in time order, else the destination itself.
  const overviewPoints: MapPoint[] = mapStops(trip, trip.items);
  if (!overviewPoints.length && planned?.lat != null && planned.lng != null) overviewPoints.push({ id: "dest", title: planned.name, lat: planned.lat, lng: planned.lng });


  return (
    <div>
      <PageHeader
        title={trip.title}
        subtitle={`${trip.destination?.name || "No destination"} · ${trip.status}`}
        actions={<div className="flex gap-2"><Button onClick={importBookings}>Import</Button><Button variant="danger" onClick={deleteTrip}>Delete trip</Button></div>}
      />

      <div className={planned ? "grid grid-cols-1 gap-4 lg:grid-cols-[minmax(320px,440px)_1fr] mb-2 items-start" : ""}>
      {planned && (
        <div>
          <WorldMapDefs />
          {mates.length > 1
            ? <GroupCard members={mates} name={pairingName ?? mates.map((m) => m.name).join(" + ")} />
            : <Card_ d={planned} rank={rank} cellSeason={planned.planSeason} />}
          {planned.planYear && <p className="mt-1.5 text-xs text-slate-500">Planned for {planned.planSeason ?? "—"} {planned.planYear}</p>}
        </div>
      )}
      <div>
      {importOpen && <ImportCard tripId={trip.id} onClose={() => setImportOpen(false)} reload={load} />}
      {conflicts.length > 0 && (
        <Card className="p-4 mb-4 border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40">
          <div className="font-medium text-red-700 dark:text-red-300 mb-1 text-sm flex items-center gap-1.5">
            <AlertTriangleIcon className="h-4 w-4" /> {conflicts.length} scheduling conflict(s) detected
          </div>
          <ul className="text-xs text-red-600 dark:text-red-400 space-y-1">
            {conflicts.map((c, i) => <li key={i}>{c.reason}</li>)}
          </ul>
        </Card>
      )}

      {(tab === "Overview" || tab === "Itinerary") && <TripSetup trip={trip} reload={load} onImportBookings={importBookings} />}
      </div>
      </div>

      <div className="flex gap-1 border-b border-slate-200 dark:border-slate-800 mb-6">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px ${
              tab === t
                ? "border-brand-600 text-brand-700 dark:text-brand-400"
                : "border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "Overview" && <OverviewTab trip={trip} goTo={setTab} onImportBookings={importBookings} mapPoints={overviewPoints} />}
      {tab === "Bookings" && <BookingsTab trip={trip} agents={agents} reload={load} openPanel={bookingsPanel} onPanelOpened={() => setBookingsPanel("")} />}
      {tab === "Checklist" && <ChecklistTab trip={trip} reload={load} />}
      {tab === "Itinerary" && (
        <ItineraryTab trip={trip} agents={agents} conflicts={conflicts} reload={load} showForm={showItemForm} setShowForm={setShowItemForm} onImportBookings={importBookings} />
      )}
      {tab === "Route" && <RouteTab trip={trip} reload={load} />}
      {tab === "Documents" && <DocumentsTab tripId={trip.id} />}
      {tab === "Insurance" && <InsuranceTab tripId={trip.id} />}
      {tab === "Costs" && <CostsTab trip={trip} reload={load} />}
      {tab === "Resources" && <ResourcesTab tripId={trip.id} resources={trip.resources} reload={load} />}
    </div>
  );
}

function RouteTab({ trip, reload }: { trip: Trip; reload: () => void }) {
  const [optimized, setOptimized] = useState<{ order: MapPoint[]; totalKm: number } | null>(null);
  const [optimizing, setOptimizing] = useState(false);
  const [geocoding, setGeocoding] = useState(false);
  const [geocodeError, setGeocodeError] = useState<string | null>(null);
  const [geocodeMsg, setGeocodeMsg] = useState<string | null>(null);
  const [dayFilter, setDayFilter] = useState<number | "ALL">("ALL");

  const days = [...new Set(trip.items.map((i) => dayNumberFor(trip, i)).filter((d): d is number => d != null))].sort(
    (a, b) => a - b
  );

  const dayFilteredItems = trip.items.filter((i) => dayFilter === "ALL" || dayNumberFor(trip, i) === dayFilter);

  const itineraryPoints: MapPoint[] = mapStops(trip, dayFilteredItems);

  const missingCount = dayFilteredItems.filter((i) => i.lat == null || i.lng == null || (isRouteLike(i) && i.fromLat == null)).length;

  async function optimizeRoute() {
    setOptimizing(true);
    try {
      const r = await api.get<{ order: MapPoint[]; totalKm: number }>(`/trips/${trip.id}/optimize-route`);
      setOptimized(r);
    } finally {
      setOptimizing(false);
    }
  }

  async function fillMissingCoordinates() {
    setGeocoding(true);
    setGeocodeError(null);
    setGeocodeMsg(null);
    try {
      const r = await api.post<{ updated: number; checked: number }>(`/trips/${trip.id}/geocode-items`);
      setGeocodeMsg(
        r.updated > 0
          ? `Placed ${r.updated} of ${r.checked} item(s) on the map.`
          : "Couldn't identify map locations for the remaining items — they may be too generic (e.g. \"drive home\")."
      );
      reload();
    } catch (err: any) {
      setGeocodeError(err.message);
    } finally {
      setGeocoding(false);
    }
  }

  // The optimize-route call always runs over the full itinerary server-side —
  // when a day filter is active, narrow its result down to that day's points
  // rather than re-requesting an optimization scoped to one day. Its response
  // doesn't carry `day` (server only knows id/title/lat/lng), so reattach it
  // from itineraryPoints, which was computed client-side and does have it.
  const dayById = new Map(itineraryPoints.map((p) => [p.id, p.day]));
  const dayFilteredIds = new Set(itineraryPoints.map((p) => p.id));
  const displayPoints = optimized
    ? optimized.order.filter((p) => dayFilteredIds.has(p.id)).map((p) => ({ ...p, day: dayById.get(p.id) }))
    : itineraryPoints;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <button
          onClick={() => setDayFilter("ALL")}
          className={`px-3 py-1 rounded-full text-xs font-medium border ${
            dayFilter === "ALL"
              ? "bg-brand-600 border-brand-600 text-white"
              : "border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-brand-400"
          }`}
        >
          All days
        </button>
        {days.map((d) => (
          <button
            key={d}
            onClick={() => setDayFilter(d)}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border ${
              dayFilter === d
                ? "bg-brand-600 border-brand-600 text-white"
                : "border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-brand-400"
            }`}
          >
            <span className="w-2 h-2 rounded-full shrink-0" style={{ background: colorForDay(d) }} />
            Day {d}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-3 mb-2 flex-wrap">
        <Button onClick={optimizeRoute} disabled={optimizing}>
          {optimizing ? "Optimizing…" : "Optimize POI route"}
        </Button>
        {missingCount > 0 && (
          <Button variant="secondary" onClick={fillMissingCoordinates} disabled={geocoding}>
            {geocoding ? "Locating…" : `Fill in ${missingCount} missing map location(s) with AI`}
          </Button>
        )}
        {optimized && (
          <span className="text-sm text-slate-500 dark:text-slate-400">
            Suggested order — approx {optimized.totalKm} km total
          </span>
        )}
        {optimized && (
          <Button variant="ghost" onClick={() => setOptimized(null)}>Show full itinerary instead</Button>
        )}
      </div>
      {geocodeMsg && <p className="text-sm text-green-600 dark:text-green-400 mb-2">{geocodeMsg}</p>}
      {geocodeError && <p className="text-sm text-red-600 mb-2">{geocodeError}</p>}

      {displayPoints.length === 0 ? (
        <p className="text-sm text-slate-500 mt-2">
          {dayFilter !== "ALL"
            ? `No mapped items on Day ${dayFilter}.`
            : 'No itinerary items have coordinates yet. Use "Fill in missing map locations with AI" above, or add a latitude/longitude when creating a transport, stay, or POI item.'}
        </p>
      ) : (
        <LazyBoundary label="The map couldn’t load."><React.Suspense fallback={<div className="h-[420px] rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-center text-sm text-slate-400">Loading map…</div>}>
          <RouteMap points={displayPoints} height="fill" showList />
        </React.Suspense></LazyBoundary>
      )}
    </div>
  );
}

function ItineraryTab({
  trip,
  agents,
  conflicts,
  reload,
  showForm,
  setShowForm,
  onImportBookings,
}: {
  trip: Trip;
  agents: BookingAgent[];
  conflicts: Conflict[];
  reload: () => void;
  showForm: boolean;
  setShowForm: (v: boolean) => void;
  onImportBookings: () => void;
}) {
  const [categoryFilter, setCategoryFilter] = useState<(typeof BUDGET_CATEGORIES)[number] | "ALL">("ALL");
  // "+" between cards: the id of the card the new entry goes after ("" = before the first card).
  const [insertAfter, setInsertAfter] = useState<string | null>(null);
  // Picking entries: "combine" merges ones that are really one thing (each traveler's ticket for the same flight);
  // "move" shifts them by whole days (e.g. an imported plan whose Day 1 isn't the trip's first day).
  const [mode, setMode] = useState<null | "combine" | "move">(null);
  const combining = mode !== null;
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [combineError, setCombineError] = useState("");
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const startMode = (m: "combine" | "move") => { setMode(mode === m ? null : m); setPicked([]); setCombineError(""); setInsertAfter(null); };
  async function combine(ids: string[]) {
    setCombineError("");
    try { await api.post(`/trips/${trip.id}/items/merge`, { ids }); setPicked([]); setMode(null); reload(); }
    catch (e: any) { setCombineError(e.message || "Couldn't combine those entries."); }
  }
  async function shift(days: number) {
    setBusy(true);
    const by = (iso?: string | null) => (iso ? new Date(Date.parse(iso) + days * 86_400_000).toISOString() : undefined);
    try {
      for (const i of trip.items.filter((x) => picked.includes(x.id))) await api.patch(`/trips/${trip.id}/items/${i.id}`, { startAt: by(i.startAt), ...(i.endAt ? { endAt: by(i.endAt) } : {}), ...(i.freeCancelUntil ? { freeCancelUntil: by(i.freeCancelUntil) } : {}) });
    } finally { setBusy(false); reload(); }
  }
  const clash = new Set(conflicts.flatMap((c) => [c.itemAId, c.itemBId]));
  // Day by day: each dated entry under its day's heading, then the ones with no date yet.
  const shown = trip.items.filter((item) => categoryFilter === "ALL" || budgetCategoryForItem(item) === categoryFilter);
  const dayKeyOf = (i: TripItem) => (i.startAt ? (trip.startDate ? i.startAt.slice(0, 10) : `#${dayNumberFor(trip, i)}`) : "");
  const dayTitle = (i: TripItem) => {
    const n = dayNumberFor(trip, i);
    if (!i.startAt) return { title: "Not scheduled yet", date: "" };
    return { title: n != null ? `Day ${n}` : "", date: trip.startDate ? new Date(i.startAt).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" }) : "" };
  };
  const selectFrom = (key: string) => setPicked(shown.filter((i) => i.startAt && dayKeyOf(i) >= key && !["BOOKED", "CONFIRMED"].includes(i.bookingStatus)).map((i) => i.id));
  // Identical copies (same kind, title and times) are almost always one booking per traveler.
  const twinKey = (i: TripItem) => `${i.type}|${i.title.trim().toLowerCase()}|${i.startAt ?? ""}|${i.endAt ?? ""}`;
  const twins = new Map<string, string[]>();
  for (const i of trip.items) if (i.startAt) twins.set(twinKey(i), [...(twins.get(twinKey(i)) ?? []), i.id]);

  async function updateStatus(itemId: string, s: BookingStatus) {
    await api.patch(`/trips/${trip.id}/items/${itemId}`, { bookingStatus: s });
    reload();
  }

  async function removeItem(itemId: string) {
    if (!confirm("Remove this item?")) return;
    await api.delete(`/trips/${trip.id}/items/${itemId}`);
    reload();
  }

  return (
    <div>
      <PlacesImport trip={trip} reload={reload} />
      <div className="flex justify-end gap-2 mb-4">
        <Button variant="secondary" onClick={onImportBookings}>Import booking email / PDF</Button>
        <Button onClick={() => setShowForm(!showForm)}>{showForm ? "Cancel" : "+ Add item"}</Button>
      </div>

      {showForm && <ItemForm trip={trip} agents={agents} onDone={() => { setShowForm(false); reload(); }} />}

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <button
          onClick={() => setCategoryFilter("ALL")}
          className={`px-3 py-1 rounded-full text-xs font-medium border ${
            categoryFilter === "ALL"
              ? "bg-brand-600 border-brand-600 text-white"
              : "border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-brand-400"
          }`}
        >
          All ({trip.items.length})
        </button>
        {BUDGET_CATEGORIES.map((cat) => {
          const count = trip.items.filter((i) => budgetCategoryForItem(i) === cat).length;
          if (count === 0) return null;
          return (
            <button
              key={cat}
              onClick={() => setCategoryFilter(cat)}
              className={`px-3 py-1 rounded-full text-xs font-medium border ${
                categoryFilter === cat
                  ? "bg-brand-600 border-brand-600 text-white"
                  : "border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-brand-400"
              }`}
            >
              {categoryLabel(cat)} ({count})
            </button>
          );
        })}
        <DetailsButton tripId={trip.id} reload={reload} />
        <Button variant="secondary" onClick={() => startMode("move")}>{mode === "move" ? "Done moving" : "Move entries"}</Button>
        <Button variant="secondary" onClick={() => startMode("combine")}>{mode === "combine" ? "Cancel combining" : "Combine entries"}</Button>
      </div>
      {mode && (
        <div className="sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-brand-200 bg-white p-2 text-sm shadow-sm dark:border-brand-900 dark:bg-slate-900">
          <span>{picked.length} selected</span>
          {mode === "combine" ? (
            <>
              <Button disabled={picked.length < 2} onClick={() => combine(picked)}>Combine into one card</Button>
              <span className="text-xs text-slate-500">Tick the entries that are one thing, like each traveler's ticket for the same flight. The first one ticked keeps its title; travelers, confirmation numbers and notes are joined and costs added up.</span>
            </>
          ) : (
            <>
              <Button variant="secondary" disabled={!picked.length || busy} onClick={() => shift(-1)}>1 day earlier</Button>
              <Button variant="secondary" disabled={!picked.length || busy} onClick={() => shift(1)}>1 day later</Button>
              <span className="text-xs text-slate-500">Tick entries, or use "Select from here on" on a day to pick everything not booked from that day onward. Times of day stay the same.</span>
            </>
          )}
          {combineError && <span className="w-full text-red-600">{combineError}</span>}
        </div>
      )}

      <div className="overflow-x-auto">
        <div className={`${ITEM_ROW_MIN_WIDTH} space-y-3`}>
          <div className={`hidden sm:grid ${ITEM_ROW_GRID_COLS} gap-4 px-4 text-xs font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wide`}>
            <div>Time</div>
            <div>Category</div>
            <div>Item</div>
            <div>Duration</div>
            <div>Cost</div>
            <div>Status</div>
            <div></div>
          </div>
          {categoryFilter === "ALL" && !combining && trip.items.length > 0 && <InsertSlot open={insertAfter === ""} onOpen={() => setInsertAfter("")} />}
          {categoryFilter === "ALL" && insertAfter === "" && <ItemForm trip={trip} agents={agents} after={null} next={trip.items[0] ?? null} onCancel={() => setInsertAfter(null)} onDone={() => { setInsertAfter(null); reload(); }} />}
          {shown.map((item, idx) => {
            const key = dayKeyOf(item);
            const newDay = idx === 0 || dayKeyOf(shown[idx - 1]) !== key;
            const head = newDay ? dayTitle(item) : null;
            return (
              <React.Fragment key={item.id}>
                {head && (
                  <div className="flex items-baseline gap-2 px-1 pt-3 text-sm font-semibold">
                    <span>{head.title}</span>
                    {head.date && <span className="font-normal text-slate-500">{head.date}</span>}
                    {mode === "move" && item.startAt && <button className="ml-auto text-xs font-normal text-brand-600 hover:underline" onClick={() => selectFrom(key)}>Select from here on</button>}
                  </div>
                )}
                <ItineraryItemRow
                  trip={trip}
                  item={item}
                  day={dayNumberFor(trip, item)}
                  duration={formatDuration(item.startAt, item.endAt)}
                  updateStatus={updateStatus}
                  removeItem={removeItem}
                  reload={reload}
                  clash={clash.has(item.id)}
                  picking={combining ? { checked: picked.includes(item.id), toggle: () => togglePick(item.id) } : undefined}
                  twins={!combining && item.startAt ? (twins.get(twinKey(item)) ?? []) : []}
                  combine={combine}
                />
                {categoryFilter === "ALL" && !combining && <InsertSlot open={insertAfter === item.id} onOpen={() => setInsertAfter(item.id)} />}
                {categoryFilter === "ALL" && insertAfter === item.id && <ItemForm trip={trip} agents={agents} after={item} next={shown[idx + 1] ?? null} onCancel={() => setInsertAfter(null)} onDone={() => { setInsertAfter(null); reload(); }} />}
              </React.Fragment>
            );
          })}
          {trip.items.length === 0 && <p className="text-sm text-slate-500">No itinerary items yet.</p>}
          {trip.items.length > 0 && trip.items.filter((item) => categoryFilter === "ALL" || budgetCategoryForItem(item) === categoryFilter).length === 0 && (
            <p className="text-sm text-slate-500">No items in this category.</p>
          )}
        </div>
      </div>
    </div>
  );
}

/** The thin "+" between two cards that opens a new-entry form right there. */
function InsertSlot({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  if (open) return null;
  return (
    <div className="group relative flex h-3 items-center justify-center">
      <div className="absolute inset-x-4 top-1/2 h-px bg-transparent group-hover:bg-brand-200 dark:group-hover:bg-brand-900" />
      <button onClick={onOpen} title="Add an entry here" aria-label="Add an entry here"
        className="relative z-[1] flex h-6 w-6 items-center justify-center rounded-full border border-slate-200 bg-white text-sm leading-none text-slate-400 opacity-60 hover:border-brand-400 hover:text-brand-600 hover:opacity-100 group-hover:opacity-100 dark:border-slate-700 dark:bg-slate-900">+</button>
    </div>
  );
}

// Shared across the header row and every item row so columns line up down
// the page. Wrapped in a horizontally-scrolling container (with a matching
// min-width) rather than letting columns wrap/shrink on narrow screens,
// since squeezing a 7-column table never stays legible.
const ITEM_ROW_GRID_COLS = "grid-cols-[5rem_8rem_minmax(0,1fr)_6rem_9rem_10rem_4.5rem]";
const ITEM_ROW_MIN_WIDTH = "min-w-[64rem]";

/** Reads the fuller description of each entry from the trip's documents (also runs by itself after an import). */
function DetailsButton({ tripId, reload }: { tripId: string; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const run = async () => {
    setBusy(true); setMsg("");
    try { const r = await api.post<{ updated: number }>(`/trips/${tripId}/forecast/details`, {}); setMsg(r.updated ? `Added details to ${r.updated} entr${r.updated === 1 ? "y" : "ies"}.` : "The documents don't describe the entries any further."); reload(); }
    catch (e: any) { setMsg(e.message); } finally { setBusy(false); }
  };
  return (
    <span className="ml-auto flex items-center gap-2">
      {msg && <span className="text-xs text-slate-500">{msg}</span>}
      <Button variant="secondary" onClick={run} disabled={busy} title="Read each entry's description and links from the trip's documents">{busy ? "Reading documents…" : "Details from documents"}</Button>
    </span>
  );
}

function ItineraryItemRow({
  trip,
  item,
  day,
  duration,
  updateStatus,
  removeItem,
  reload,
  picking,
  clash,
  twins,
  combine,
}: {
  trip: Trip;
  item: TripItem;
  day: number | null;
  duration: string | null;
  updateStatus: (itemId: string, s: BookingStatus) => void;
  removeItem: (itemId: string) => void;
  reload: () => void;
  picking?: { checked: boolean; toggle: () => void };
  clash?: boolean;
  twins: string[];
  combine: (ids: string[]) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState(item.userNotes || "");
  const [saving, setSaving] = useState(false);
  const dirty = draft !== (item.userNotes || "");

  async function saveUserNotes() {
    setSaving(true);
    try {
      await api.patch(`/trips/${trip.id}/items/${item.id}`, { userNotes: draft.trim() || null });
      reload();
    } finally {
      setSaving(false);
    }
  }

  const hasNotes = !!(item.notes || item.userNotes);

  return (
    <Card className={`p-4 ${clash ? "ring-1 ring-red-300 bg-red-50/60 dark:ring-red-900 dark:bg-red-950/20" : ""}`}>
      <div className={`grid ${ITEM_ROW_GRID_COLS} gap-4 items-start`}>
        <div className="flex items-start gap-1.5 text-xs font-semibold text-slate-400 dark:text-slate-500 pt-0.5">
          {picking && <input type="checkbox" aria-label={`Pick ${item.title}`} checked={picking.checked} onChange={picking.toggle} />}
          <span className="tabular-nums">{item.startAt ? clockOf(item.startAt) : day != null ? `Day ${day}` : "—"}</span>
        </div>
        <div className="pt-0.5">
          <Badge tone={CATEGORY_TONE[budgetCategoryForItem(item)]}>{categoryLabel(budgetCategoryForItem(item))}</Badge>
        </div>
        <div className="min-w-0">
          <div className="font-medium">{item.title}</div>
          <div className="text-xs text-slate-500">
            {item.traveler && `for ${item.traveler} · `}
            {item.provider && `${item.provider} · `}
            {item.location && `${item.location} · `}
            {item.startAt && formatItemTime(trip, item.startAt)}
            {item.endAt && ` → ${formatItemTime(trip, item.endAt)}`}
          </div>
          {item.confirmationNo && <div className="text-xs text-slate-400">Confirmation: {item.confirmationNo}</div>}
          {item.bookingAgent && <div className="text-xs text-slate-400">Via {item.bookingAgent.name}</div>}
          <ItemRefs item={item} className="mt-1" />
          {twins.length > 1 && twins[0] === item.id && (
            <button onClick={() => combine(twins)} className="mt-1 block text-xs text-amber-700 hover:underline dark:text-amber-400" title="Identical entries, usually one per traveler">
              {twins.length} identical entries (one per traveler?) · Combine into one
            </button>
          )}
          {twins.length > 1 && twins[0] !== item.id && <div className="mt-1 text-xs text-slate-400">Same as the entry above</div>}
          <button
            onClick={() => setExpanded(!expanded)}
            className="text-xs text-brand-600 dark:text-brand-400 hover:underline mt-1"
          >
            {expanded ? "▲ Hide notes" : `▼ Notes${hasNotes ? " •" : ""}`}
          </button>
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 pt-0.5">
          {duration && `⏱ ${duration}`}
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 pt-0.5">
          {item.cost != null &&
            (item.costPerNight != null && item.nights != null
              ? `${item.currency || "USD"} ${item.costPerNight}/night × ${item.nights} night${item.nights === 1 ? "" : "s"} = ${item.currency || "USD"} ${item.cost}`
              : `${item.currency || "USD"} ${item.cost}`)}
        </div>
        <div>
          {(() => { const cover = coveringBooking(item, trip.items); return cover && <div className="mb-1 max-w-[12rem] text-xs text-emerald-700 dark:text-emerald-400" title="Already taken care of by this booking">Included in {cover.title}</div>; })()}
          <BadgeSelect
            value={item.bookingStatus}
            onChange={(s) => updateStatus(item.id, s)}
            tone={BOOKING_TONE[item.bookingStatus]}
            options={(["IDEA", "RESEARCHING", "READY_TO_BOOK", "BOOKED", "CONFIRMED", "CANCELLED"] as BookingStatus[]).map((s) => ({
              value: s,
              label: s.replace(/_/g, " "),
            }))}
          />
        </div>
        <div>
          <Button variant="danger" onClick={() => removeItem(item.id)}>Remove</Button>
        </div>
      </div>

      {expanded && (
        <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">AI notes</div>
            {item.notes ? (
              <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-wrap">{item.notes}</p>
            ) : (
              <p className="text-sm text-slate-400 italic">None for this item.</p>
            )}
          </div>
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Your notes</div>
            <Textarea
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Add your own notes — reservation details, reminders, anything the AI didn't cover…"
            />
            <div className="flex gap-2 mt-2">
              <Button onClick={saveUserNotes} disabled={saving || !dirty}>{saving ? "Saving…" : "Save"}</Button>
              {dirty && (
                <Button variant="secondary" onClick={() => setDraft(item.userNotes || "")}>Cancel</Button>
              )}
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

function ResourcesTab({ tripId, resources, reload }: { tripId: string; resources: Trip["resources"]; reload: () => void }) {
  // Older resources have no preview yet: asking for the list makes the server look them up, then we refresh once.
  useEffect(() => {
    if (!resources.some((r) => r.url && r.imageUrl == null)) return;
    api.get(`/resources?tripId=${tripId}`).catch(() => {});
    const t = setTimeout(reload, 5000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId]);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [category, setCategory] = useState("");
  const [notes, setNotes] = useState("");

  async function addResource(e: React.FormEvent) {
    e.preventDefault();
    await api.post("/resources", { title, url: url || undefined, category: category || undefined, notes: notes || undefined, tripId });
    setTitle(""); setUrl(""); setCategory(""); setNotes("");
    reload();
  }

  async function removeResource(id: string) {
    await api.delete(`/resources/${id}`);
    reload();
  }

  return (
    <div>
      <Card className="p-5 mb-6">
        <form onSubmit={addResource} className="grid grid-cols-2 gap-4">
          <div>
            <Label>Title</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} required />
          </div>
          <div>
            <Label>URL</Label>
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
          </div>
          <div>
            <Label>Category</Label>
            <Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Guide, Visa, Packing list…" />
          </div>
          <div className="col-span-2">
            <Label>Notes</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
          </div>
          <div className="col-span-2">
            <Button type="submit">Add resource</Button>
          </div>
        </form>
      </Card>

      <div className="space-y-2">
        {resources.map((r) => (
          <Card key={r.id} className="p-3 flex items-center gap-4">
            <ResourceThumb src={r.imageUrl} />
            {r.category && <Badge>{r.category}</Badge>}
            <div className="flex-1 text-sm">
              {r.url ? <a href={r.url} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">{r.title}</a> : r.title}
              {r.notes && <div className="text-xs text-slate-400">{r.notes}</div>}
            </div>
            <Button variant="danger" onClick={() => removeResource(r.id)}>Remove</Button>
          </Card>
        ))}
        {resources.length === 0 && <p className="text-sm text-slate-500">No resources linked to this trip yet.</p>}
      </div>
    </div>
  );
}
