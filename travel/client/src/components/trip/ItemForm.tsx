import React, { useMemo, useState } from "react";
import { BookingAgent, BookingStatus, Trip, TripItem, TripItemType } from "../../types";
import { api } from "../../lib/api";
import { isBookedStatus } from "../../lib/tripCosts";
import { Button, Card, Input, Label, Select } from "../ui";

// Entry times are the destination's wall-clock time kept in UTC fields (09:00 at the place is 09:00Z),
// so the datetime-local inputs read and write them without any time-zone conversion.
const toInput = (iso?: string | null) => (iso ? iso.slice(0, 16) : "");
const fromInput = (v: string) => (v ? `${v}:00.000Z` : null);
const DAY = 86_400_000;
const dayOf = (iso?: string | null) => (iso ? iso.slice(0, 10) : "");

/**
 * The new-entry form. Opened from "+ Add item" at the top, or from a "+" between two cards — then it starts
 * right after the card above, and can push the later entries back by whole days to make room (booked ones stay put).
 */
// Where you are after an entry: a trip's arrival end ("Lisbon to Porto" → "Porto"), otherwise its own place.
const placeAfter = (i?: TripItem | null) => {
  if (!i) return "";
  const loc = i.location?.trim() || "";
  if (i.type === "TRANSPORT") { const m = loc.match(/(?:→|->|\bto\b)\s*(.+)$/i) ?? i.title.match(/(?:→|->|\bto\b)\s*(.+)$/i); if (m) return m[1].trim(); }
  return loc;
};

export default function ItemForm({ trip, agents, after, next, onDone, onCancel }: {
  trip: Trip;
  agents: BookingAgent[];
  after?: TripItem | null;
  /** The card below the insertion point: the new entry ends by the time it starts. */
  next?: TripItem | null;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const inserting = after !== undefined;
  const [type, setType] = useState<TripItemType>(inserting ? "ACTIVITY" : "TRANSPORT");
  const [title, setTitle] = useState("");
  const [provider, setProvider] = useState("");
  // Prefilled from the neighbouring cards: where the card above leaves you, starting when it ends and ending when the card below starts.
  const [location, setLocation] = useState(placeAfter(after) || placeAfter(next ? { ...next, type: "OTHER" } : null));
  const [lat, setLat] = useState(after?.lat != null ? String(after.lat) : "");
  const [lng, setLng] = useState(after?.lng != null ? String(after.lng) : "");
  // Start when the card above ends, unless it runs past the card below (a rental car or a tour held for days): then start with it.
  const afterEnd = after?.endAt && (!next?.startAt || after.endAt <= next.startAt) ? after.endAt : after?.startAt;
  const [startAt, setStartAt] = useState(toInput(afterEnd ?? (next?.startAt && trip.startDate ? trip.startDate : null)));
  const [endAt, setEndAt] = useState(() => (next?.startAt && (afterEnd ?? "") < next.startAt ? toInput(next.startAt) : ""));
  const [durationHours, setDurationHours] = useState("");
  const [cost, setCost] = useState("");
  const [bookingStatus, setBookingStatus] = useState<BookingStatus>("IDEA");
  const [confirmationNo, setConfirmationNo] = useState("");
  const [bookingAgentId, setBookingAgentId] = useState("");
  const [push, setPush] = useState(0);
  const [pushTouched, setPushTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Entries after the insertion point. Pre-ticked unless booked, or tied to a booking by sharing its day
  // (the drive to the airport on the day of the flight home); entries later on the insertion day itself do move.
  const later = useMemo(() => {
    if (!inserting) return [];
    const idx = after ? trip.items.findIndex((i) => i.id === after.id) : -1;
    return trip.items.slice(idx + 1).filter((i) => i.startAt);
  }, [inserting, after, trip.items]);
  const bookedDays = useMemo(() => new Set(trip.items.filter((i) => isBookedStatus(i.bookingStatus)).flatMap((i) => [dayOf(i.startAt), dayOf(i.endAt)]).filter(Boolean)), [trip.items]);
  const insertDay = startAt.slice(0, 10) || dayOf(after?.startAt);
  const [moveIds, setMoveIds] = useState<Set<string>>(() => new Set(later.filter((i) => !isBookedStatus(i.bookingStatus) && (dayOf(i.startAt) === insertDay || !bookedDays.has(dayOf(i.startAt)))).map((i) => i.id)));

  // A stay from Dec 1 to Dec 3 takes two days, so suggest pushing the rest back by two (until the user picks a number).
  const changeEnd = (v: string) => {
    setEndAt(v);
    if (!pushTouched && inserting && startAt && v) setPush(Math.max(0, Math.round((Date.parse(v.slice(0, 10)) - Date.parse(startAt.slice(0, 10))) / DAY)));
  };

  function resolveEndAt(): string | null {
    if (endAt) return fromInput(endAt);
    if (startAt && durationHours) return new Date(Date.parse(fromInput(startAt)!) + Math.round(parseFloat(durationHours) * 60) * 60_000).toISOString();
    return null;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true); setError("");
    try {
      if (push > 0) {
        const by = (iso?: string | null) => (iso ? new Date(Date.parse(iso) + push * DAY).toISOString() : undefined);
        for (const i of later.filter((x) => moveIds.has(x.id))) {
          await api.patch(`/trips/${trip.id}/items/${i.id}`, { startAt: by(i.startAt), ...(i.endAt ? { endAt: by(i.endAt) } : {}), ...(i.freeCancelUntil ? { freeCancelUntil: by(i.freeCancelUntil) } : {}) });
        }
      }
      await api.post(`/trips/${trip.id}/items`, {
        type, title,
        provider: provider || null,
        location: location || null,
        lat: lat ? parseFloat(lat) : null,
        lng: lng ? parseFloat(lng) : null,
        startAt: fromInput(startAt),
        endAt: resolveEndAt(),
        cost: cost ? parseFloat(cost) : null,
        bookingStatus,
        confirmationNo: confirmationNo || null,
        bookingAgentId: bookingAgentId || null,
      });
      onDone();
    } catch (err: any) { setError(err.message || "Couldn't add the entry."); }
    finally { setSaving(false); }
  }

  const fmt = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

  return (
    <Card className={inserting ? "border-brand-300 p-5 dark:border-brand-800" : "mb-6 p-5"}>
      {inserting && <div className="mb-3 text-sm font-semibold">New entry{after ? <span className="font-normal text-slate-500"> after “{after.title}”</span> : null}</div>}
      <form onSubmit={submit} className="grid grid-cols-3 gap-4">
        <div>
          <Label>Type</Label>
          <Select value={type} onChange={(e) => setType(e.target.value as TripItemType)}>
            {(["TRANSPORT", "STAY", "POI", "ACTIVITY", "OTHER"] as TripItemType[]).map((t) => <option key={t} value={t}>{t}</option>)}
          </Select>
        </div>
        <div className="col-span-2">
          <Label>Title</Label>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} required autoFocus={inserting} placeholder={inserting ? "e.g. Two nights in Austin" : undefined} />
        </div>
        <div><Label>Provider</Label><Input value={provider} onChange={(e) => setProvider(e.target.value)} placeholder="e.g. Delta, Marriott" /></div>
        <div><Label>Location</Label><Input value={location} onChange={(e) => setLocation(e.target.value)} /></div>
        <div><Label>Cost</Label><Input type="number" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} /></div>
        <div><Label>Latitude (for POIs)</Label><Input type="number" step="any" value={lat} onChange={(e) => setLat(e.target.value)} /></div>
        <div><Label>Longitude (for POIs)</Label><Input type="number" step="any" value={lng} onChange={(e) => setLng(e.target.value)} /></div>
        <div>
          <Label>Booking status</Label>
          <Select value={bookingStatus} onChange={(e) => setBookingStatus(e.target.value as BookingStatus)}>
            {(["IDEA", "RESEARCHING", "READY_TO_BOOK", "BOOKED", "CONFIRMED", "CANCELLED"] as BookingStatus[]).map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
        </div>
        <div><Label>Start</Label><Input type="datetime-local" value={startAt} onChange={(e) => setStartAt(e.target.value)} /></div>
        <div><Label>End</Label><Input type="datetime-local" value={endAt} onChange={(e) => changeEnd(e.target.value)} /></div>
        <div><Label>Or duration (hours)</Label><Input type="number" step="0.25" min="0" value={durationHours} onChange={(e) => setDurationHours(e.target.value)} placeholder="e.g. 1.5" disabled={!!endAt} /></div>
        <div><Label>Confirmation #</Label><Input value={confirmationNo} onChange={(e) => setConfirmationNo(e.target.value)} /></div>
        <div>
          <Label>Booking agent</Label>
          <Select value={bookingAgentId} onChange={(e) => setBookingAgentId(e.target.value)}>
            <option value="">— none —</option>
            {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </div>
        {inserting && later.length > 0 && (
          <div className="col-span-3 rounded-md bg-slate-50 p-3 dark:bg-slate-800/50">
            <label className="flex flex-wrap items-center gap-2 text-sm">
              Make room: move the entries after this one
              <span className="w-20"><Input type="number" min="0" max="60" value={push} aria-label="Days to move later entries" onChange={(e) => { setPushTouched(true); setPush(Math.max(0, parseInt(e.target.value) || 0)); }} /></span>
              day{push === 1 ? "" : "s"} later
            </label>
            {push > 0 && (
              <>
                <p className="mt-2 text-xs text-slate-500">Booked entries, and plans on the same day as a booking (like the drive to your flight home), stay put unless you tick them.</p>
                <ul className="mt-2 grid max-h-56 grid-cols-2 gap-x-4 gap-y-1 overflow-y-auto text-sm">
                  {later.map((i) => (
                    <li key={i.id}>
                      <label className="flex items-start gap-2">
                        <input type="checkbox" className="mt-1" checked={moveIds.has(i.id)} onChange={() => setMoveIds((s) => { const n = new Set(s); n.has(i.id) ? n.delete(i.id) : n.add(i.id); return n; })} />
                        <span><span className="tabular-nums text-xs text-slate-500">{fmt(i.startAt!)}{moveIds.has(i.id) ? ` → ${fmt(new Date(Date.parse(i.startAt!) + push * DAY).toISOString())}` : ""}</span> {i.title}{isBookedStatus(i.bookingStatus) && <span className="text-xs text-emerald-700 dark:text-emerald-400"> · booked</span>}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        {error && <p className="col-span-3 text-sm text-red-600">{error}</p>}
        <div className="col-span-3 flex gap-2">
          <Button type="submit" disabled={saving}>{saving ? "Adding…" : "Add to itinerary"}</Button>
          {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>}
        </div>
      </form>
    </Card>
  );
}
