import { useEffect, useState } from "react";
import { CalendarClock, CheckCircle2, Loader2, Plus, RefreshCw, Sparkles, Trash2, Undo2, X } from "lucide-react";
import { api } from "../../lib/api";
import { BudgetLine, Trip, TripItem } from "../../types";
import { BUDGET_CATEGORIES, CATEGORY_TONE, budgetCategoryForItem, categoryLabel } from "../../lib/costCategories";
import { isBookedStatus, tripCosts, tripDays } from "../../lib/tripCosts";
import { Badge, Button, Card, Input, Label, Select } from "../ui";
import { money } from "./shared";

type Cat = (typeof BUDGET_CATEGORIES)[number];
const day = (s?: string | null) => (s ? new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "No date");
const monthOf = (s?: string | null) => (s ? new Date(s).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : "No date");

/** An amount that saves when you leave the field. */
function AmountInput({ value, onSave, label }: { value: number | null | undefined; onSave: (n: number | null) => void; label: string }) {
  const [v, setV] = useState(value == null ? "" : String(value));
  useEffect(() => setV(value == null ? "" : String(value)), [value]);
  return (
    <input aria-label={label} inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} placeholder="—"
      onBlur={() => { const n = v.trim() === "" ? null : Number(v.replace(/[$,]/g, "")); if (n === null || Number.isFinite(n)) { if (n !== (value ?? null)) onSave(n); } else setV(value == null ? "" : String(value)); }}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      className="w-24 rounded border border-slate-200 bg-white px-2 py-1 text-right text-sm tabular-nums dark:border-slate-700 dark:bg-slate-900" />
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <Card className="p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-0.5 text-xl font-display font-semibold tabular-nums ${tone ?? ""}`}>{value}</div>
      {sub && <div className="text-xs text-slate-400">{sub}</div>}
    </Card>
  );
}

interface Prediction { key: string; kind: "gap" | "extra"; category: string; label: string; amount: number; reason: string; dates?: string[] }
interface Forecast {
  ready: boolean; at: string | null; running: boolean; travelers: number; total: number; changedSince: number;
  days: number | null; assumed: { season: string; year: number; days: number } | null;
  rates: { currency: string; basis: string; season: string; areas: { area: string; from: string | null; to: string | null; lodgingPerNight: number; breakfast: number; lunch: number; dinner: number; note?: string | null }[] } | null;
  predictions: Prediction[]; dismissed: Prediction[]; covered: { item: string; summary: string }[];
}

/** Costs that aren't booked or listed yet but probably will be: uncovered nights and meals, and one-off extras. */
function Predicted({ tripId, f, busy, refresh, act }: { tripId: string; f: Forecast | null; busy: boolean; refresh: () => void; act: (key: string, what: "accept" | "dismiss" | "restore") => void }) {
  const [showDismissed, setShowDismissed] = useState(false);
  const [showBasis, setShowBasis] = useState(false);
  const Row = ({ p, dismissed }: { p: Prediction; dismissed?: boolean }) => (
    <div className={`flex flex-wrap items-start gap-3 px-4 py-2 text-sm ${dismissed ? "opacity-60" : ""}`}>
      <span className="min-w-0 flex-1"><span className="font-medium">{p.label}</span>
        <span className="block text-xs text-slate-500">{p.reason}</span></span>
      <Badge tone={CATEGORY_TONE[p.category as Cat] ?? "slate"}>{categoryLabel((p.category as Cat) ?? "OTHER")}</Badge>
      <span className="w-24 text-right tabular-nums text-slate-600 dark:text-slate-300">≈ {money(p.amount)}</span>
      {dismissed
        ? <button type="button" onClick={() => act(p.key, "restore")} className="flex items-center gap-1 text-xs text-brand-600 hover:underline"><Undo2 className="h-3.5 w-3.5" />Restore</button>
        : <span className="flex items-center gap-2">
            <button type="button" onClick={() => act(p.key, "accept")} title="Add it to Other costs, where you can edit it" className="text-xs font-medium text-brand-600 hover:underline">Accept</button>
            <button type="button" onClick={() => act(p.key, "dismiss")} aria-label={`Dismiss ${p.label}`} title="Not needed" className="text-slate-400 hover:text-red-600"><X className="h-4 w-4" /></button>
          </span>}
    </div>
  );
  return (
    <section>
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-1.5 font-semibold"><Sparkles className="h-4 w-4 text-violet-500" />Predicted, not booked yet</h3>
        {f?.ready && <span className="text-xs text-slate-400">forecast {new Date(f.at!).toLocaleDateString()}</span>}
        <Button variant="secondary" className="ml-auto" onClick={refresh} disabled={busy || f?.running}>
          {busy || f?.running ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1.5 h-4 w-4" />}{f?.ready ? "Refresh forecast" : "Forecast remaining costs"}
        </Button>
      </div>
      {f?.assumed && <p className="mb-1.5 rounded-md bg-violet-50 px-3 py-2 text-xs text-violet-800 dark:bg-violet-950/30 dark:text-violet-300">The trip has no dates yet, so this forecasts a typical {f.assumed.days}-day trip in {f.assumed.season} {f.assumed.year} (its planned season and length on the roadmap), following the usual route, including flights. Set the trip's dates and add bookings for a precise forecast.</p>}
      {busy && <p className="mb-1.5 text-xs text-slate-500">Reading the bookings and documents for what they include. This can take a minute or two.</p>}
      {f?.ready && f.changedSince > 0 && !busy && <p className="mb-1.5 text-xs text-amber-600">{f.changedSince} booking{f.changedSince === 1 ? " was" : "s were"} added or changed since the forecast. Refresh it to read what {f.changedSince === 1 ? "it includes" : "they include"}.</p>}
      {!f?.ready ? (
        <Card className="p-4 text-sm text-slate-500">Works out what's still likely to cost money: nights and meals that no booking includes (read from your bookings and their documents), plus extras like visas, tips and transfers.</Card>
      ) : f.predictions.length === 0 ? (
        <Card className="p-4 text-sm text-slate-500">Nothing else predicted: every night and meal is covered and no extras are expected.</Card>
      ) : (
        <Card className="divide-y divide-slate-100 dark:divide-slate-800">{f.predictions.map((p) => <Row key={p.key} p={p} />)}</Card>
      )}
      {f?.ready && (
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {f.dismissed.length > 0 && <button type="button" onClick={() => setShowDismissed((v) => !v)} className="text-brand-600 hover:underline">{showDismissed ? "Hide" : "Show"} dismissed ({f.dismissed.length})</button>}
          <button type="button" onClick={() => setShowBasis((v) => !v)} className="text-brand-600 hover:underline">{showBasis ? "Hide" : "What the bookings include and the rates used"}</button>
        </div>
      )}
      {showDismissed && f && f.dismissed.length > 0 && <Card className="mt-1.5 divide-y divide-slate-100 dark:divide-slate-800">{f.dismissed.map((p) => <Row key={p.key} p={p} dismissed />)}</Card>}
      {showBasis && f?.rates && (
        <Card className="mt-1.5 space-y-2 p-4 text-xs text-slate-600 dark:text-slate-300">
          {f.covered.length > 0 ? <ul className="list-disc space-y-0.5 pl-4">{f.covered.map((c, k) => <li key={k}><b className="font-medium">{c.item}</b>: {c.summary}</li>)}</ul> : <p>No booking was found to include nights or meals.</p>}
          {f.rates.season && <p><b className="font-medium">Season:</b> {f.rates.season}</p>}
          <table className="w-full tabular-nums">
            <thead className="text-left text-slate-400"><tr><th className="py-1 font-normal">Area</th><th className="font-normal">Dates</th><th className="text-right font-normal">Night</th><th className="text-right font-normal">Breakfast</th><th className="text-right font-normal">Lunch</th><th className="text-right font-normal">Dinner</th></tr></thead>
            <tbody>{f.rates.areas.map((a, k) => (
              <tr key={k} className="border-t border-slate-100 dark:border-slate-800 align-top">
                <td className="py-1 pr-2"><b className="font-medium">{a.area}</b>{a.note && <span className="block text-slate-400">{a.note}</span>}</td>
                <td className="pr-2 whitespace-nowrap">{a.from ? `${day(a.from).replace(/, \d{4}$/, "")} – ${day(a.to).replace(/, \d{4}$/, "")}` : "whole trip"}</td>
                <td className="text-right">{money(a.lodgingPerNight)}</td><td className="text-right">{money(a.breakfast)}</td><td className="text-right">{money(a.lunch)}</td><td className="text-right">{money(a.dinner)}</td>
              </tr>))}</tbody>
          </table>
          <p>Nights are one room; meals are per person ({f.travelers} travelers). {f.rates.basis}</p>
          <p className="text-slate-400">Meals and nights spent in transit, or before leaving and after getting home, aren't counted.</p>
        </Card>
      )}
    </section>
  );
}

/** What the trip costs: what's paid, what's booked but still owed, what's not booked yet, and other costs. */
export default function CostsTab({ trip, reload }: { trip: Trip; reload: () => void }) {
  const c = tripCosts(trip.items, trip.budgetLines);
  const [fc, setFc] = useState<Forecast | null>(null);
  const [busy, setBusy] = useState(false);
  const loadFc = () => api.get<Forecast>(`/trips/${trip.id}/forecast`).then(setFc).catch(() => {});
  useEffect(() => { loadFc(); }, [trip]);  // eslint-disable-line react-hooks/exhaustive-deps
  const refreshFc = async () => {
    setBusy(true); setError("");
    try { await api.post(`/trips/${trip.id}/forecast/refresh`, {}); await loadFc(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const actFc = (key: string, what: "accept" | "dismiss" | "restore") => run(api.post(`/trips/${trip.id}/forecast/${encodeURIComponent(key)}/${what}`, {}));
  const predicted = fc?.ready ? fc.total : 0;
  const total = c.total + predicted;
  const days = tripDays(trip.startDate, trip.endDate) ?? fc?.days ?? null;
  // per-day cost leaves flights out by default (they don't scale with the days); the choice is remembered per browser
  const [withFlights, setWithFlights] = useState(() => { try { return localStorage.getItem("costs.perDayFlights") === "1"; } catch { return false; } });
  const toggleFlights = (v: boolean) => { setWithFlights(v); try { localStorage.setItem("costs.perDayFlights", v ? "1" : "0"); } catch { /* private mode */ } };
  const flights = c.live.filter((i) => budgetCategoryForItem(i) === "FLIGHTS").reduce((n, i) => n + (i.cost ?? 0), 0)
    + trip.budgetLines.filter((l) => l.category === "FLIGHTS").reduce((n, l) => n + Math.max(l.estimated, l.actual ?? 0), 0)
    + (fc?.ready ? fc.predictions.filter((p) => p.category === "FLIGHTS").reduce((n, p) => n + p.amount, 0) : 0);
  const perDayBase = withFlights ? total : Math.max(0, total - flights);
  const [showPaid, setShowPaid] = useState(false);
  const [form, setForm] = useState({ category: "OTHER" as Cat, label: "", estimated: "", actual: "" });
  const [error, setError] = useState("");
  const run = (p: Promise<unknown>) => p.then(reload).catch((e) => setError(e.message));
  const patchItem = (i: TripItem, body: Record<string, unknown>) => run(api.patch(`/trips/${trip.id}/items/${i.id}`, body));
  const patchLine = (l: BudgetLine, body: Record<string, unknown>) => run(api.patch(`/trips/${trip.id}/budget/${l.id}`, body));

  // money still to go out, soonest first, grouped by the month it's for
  const upcoming = [...c.owedItems, ...c.plannedItems].sort((a, b) => (a.startAt ?? "9").localeCompare(b.startAt ?? "9"));
  const months = upcoming.reduce<Map<string, TripItem[]>>((m, i) => m.set(monthOf(i.startAt), [...(m.get(monthOf(i.startAt)) ?? []), i]), new Map());
  const unpriced = trip.items.filter((i) => i.bookingStatus !== "CANCELLED" && !i.cost && (i.type === "TRANSPORT" || i.type === "STAY"));

  const byCat = BUDGET_CATEGORIES.map((cat) => {
    const its = c.live.filter((i) => budgetCategoryForItem(i) === cat), ls = trip.budgetLines.filter((l) => l.category === cat);
    const paid = its.filter((i) => i.paid).reduce((n, i) => n + (i.cost ?? 0), 0) + ls.reduce((n, l) => n + (l.actual ?? 0), 0);
    const total = its.reduce((n, i) => n + (i.cost ?? 0), 0) + ls.reduce((n, l) => n + Math.max(l.estimated, l.actual ?? 0), 0);
    return { cat, paid, total };
  }).filter((r) => r.total > 0);

  const addLine = async (e: React.FormEvent) => {
    e.preventDefault();
    await run(api.post(`/trips/${trip.id}/budget`, { category: form.category, label: form.label.trim(), estimated: Number(form.estimated || 0), actual: form.actual ? Number(form.actual) : null }));
    setForm((f) => ({ ...f, label: "", estimated: "", actual: "" }));
  };
  const pct = total ? Math.round((c.paid / total) * 100) : 0;

  return (
    <div className="space-y-5">
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Stat label="Estimated total" value={money(total)} sub={predicted ? `incl. ${money(predicted)} predicted` : "everything priced on this trip"} />
        <Card className="p-3">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">Per day
            <label className="flex cursor-pointer items-center gap-1" title="Include the flights in the per-day cost">
              <input type="checkbox" checked={withFlights} onChange={(e) => toggleFlights(e.target.checked)} className="h-3.5 w-3.5 accent-brand-600" />flights
            </label>
          </div>
          <div className="mt-0.5 text-xl font-display font-semibold tabular-nums">{days && perDayBase ? money(perDayBase / days) : "—"}</div>
          <div className="text-xs text-slate-400">{days ? `${days} days${fc?.assumed && !trip.startDate ? " (planned)" : ""}${trip.travelers.length > 1 && perDayBase ? ` · ${money(perDayBase / days / trip.travelers.length)} a person` : ""}${withFlights ? "" : " · excl. flights"}` : "set the trip's dates"}</div>
        </Card>
        <Stat label="Paid" value={money(c.paid)} sub={c.total ? `${pct}% of the total` : undefined} tone="text-emerald-600" />
        <Stat label="Booked, still to pay" value={money(c.owed)} sub={`${c.owedItems.length} booking${c.owedItems.length === 1 ? "" : "s"}`} tone={c.owed ? "text-amber-600" : undefined} />
        <Stat label="Not booked yet" value={money(c.planned + predicted)} sub={predicted ? `${money(predicted)} predicted · ${money(c.planned)} listed` : "estimates and other costs"} />
      </div>
      {total > 0 && (
        <div className="flex h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" title="Paid · booked, still to pay · listed, not booked · predicted">
          <div className="bg-emerald-500" style={{ width: `${(c.paid / total) * 100}%` }} />
          <div className="bg-amber-400" style={{ width: `${(c.owed / total) * 100}%` }} />
          <div className="bg-slate-300 dark:bg-slate-600" style={{ width: `${(c.planned / total) * 100}%` }} />
          <div className="bg-violet-300 dark:bg-violet-700" style={{ width: `${(predicted / total) * 100}%` }} />
        </div>
      )}

      <section>
        <h3 className="mb-1.5 flex items-center gap-1.5 font-semibold"><CalendarClock className="h-4 w-4 text-slate-400" />Still to pay</h3>
        {upcoming.length === 0 ? <Card className="p-4 text-sm text-slate-500">Nothing booked or listed is left to pay. See the predictions below for what may still come.</Card> : (
          <Card className="divide-y divide-slate-100 dark:divide-slate-800">
            {[...months].map(([m, list]) => (
              <div key={m}>
                <div className="bg-slate-50 px-4 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800/50">{m}</div>
                {list.map((i) => (
                  <div key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
                    <span className="min-w-0 flex-1"><span className="font-medium">{i.title}</span>{i.traveler && <span className="text-slate-400"> · {i.traveler}</span>}
                      <span className="block text-xs text-slate-500">{day(i.startAt)}{i.freeCancelUntil && ` · free cancellation until ${day(i.freeCancelUntil)}`}</span></span>
                    <Badge tone={isBookedStatus(i.bookingStatus) ? "amber" : "slate"}>{isBookedStatus(i.bookingStatus) ? "Booked" : "Estimate"}</Badge>
                    <AmountInput label={`Cost of ${i.title}`} value={i.cost} onSave={(n) => patchItem(i, { cost: n })} />
                    <label className="flex items-center gap-1 text-xs text-slate-500"><input type="checkbox" checked={false} onChange={() => patchItem(i, { paid: true })} className="h-4 w-4 accent-brand-600" />Paid</label>
                  </div>
                ))}
              </div>
            ))}
          </Card>
        )}
        {unpriced.length > 0 && <p className="mt-1.5 text-xs text-slate-500">{unpriced.length} flight{unpriced.length === 1 ? "" : "s"}, drive{unpriced.length === 1 ? "" : "s"} or stay{unpriced.length === 1 ? "" : "s"} have no cost yet; add it on the Itinerary or Bookings tab to include them.</p>}
      </section>

      <Predicted tripId={trip.id} f={fc} busy={busy} refresh={refreshFc} act={actFc} />

      <section>
        <button type="button" onClick={() => setShowPaid((v) => !v)} className="mb-1.5 flex items-center gap-1.5 font-semibold">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />Paid ({c.paidItems.length}) <span className="text-xs font-normal text-brand-600">{showPaid ? "hide" : "show"}</span>
        </button>
        {showPaid && (c.paidItems.length === 0 ? <Card className="p-4 text-sm text-slate-500">Nothing marked as paid yet.</Card> : (
          <Card className="divide-y divide-slate-100 dark:divide-slate-800">
            {c.paidItems.map((i) => (
              <div key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
                <span className="min-w-0 flex-1"><span className="font-medium">{i.title}</span>{i.traveler && <span className="text-slate-400"> · {i.traveler}</span>}<span className="block text-xs text-slate-500">{day(i.startAt)}</span></span>
                <AmountInput label={`Cost of ${i.title}`} value={i.cost} onSave={(n) => patchItem(i, { cost: n })} />
                <label className="flex items-center gap-1 text-xs text-slate-500"><input type="checkbox" checked onChange={() => patchItem(i, { paid: false })} className="h-4 w-4 accent-brand-600" />Paid</label>
              </div>
            ))}
          </Card>
        ))}
      </section>

      {byCat.length > 0 && (
        <section>
          <h3 className="mb-1.5 font-semibold">By category</h3>
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-500"><tr><th className="p-3">Category</th><th className="p-3 text-right">Estimated</th><th className="p-3 text-right">Paid</th><th className="p-3 text-right">Still to pay</th></tr></thead>
              <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
                {byCat.map((r) => (
                  <tr key={r.cat}><td className="p-3"><Badge tone={CATEGORY_TONE[r.cat]}>{categoryLabel(r.cat)}</Badge></td><td className="p-3 text-right">{money(r.total)}</td><td className="p-3 text-right text-emerald-700 dark:text-emerald-400">{money(r.paid)}</td><td className="p-3 text-right">{money(Math.max(0, r.total - r.paid))}</td></tr>
                ))}
              </tbody>
            </table>
          </Card>
        </section>
      )}

      <section>
        <h3 className="font-semibold">Other costs</h3>
        <p className="mb-1.5 text-sm text-slate-500">Costs that aren't on the itinerary, like visas, meals, tips or travel insurance. Fill in the actual amount once it's spent.</p>
        <Card className="divide-y divide-slate-100 dark:divide-slate-800">
          {trip.budgetLines.map((l) => (
            <div key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
              <Badge tone={CATEGORY_TONE[l.category as Cat] ?? "slate"}>{categoryLabel(l.category as Cat)}</Badge>
              <span className="min-w-0 flex-1">{l.label}</span>
              <span className="flex items-center gap-1 text-xs text-slate-500">Estimate <AmountInput label={`Estimate for ${l.label}`} value={l.estimated} onSave={(n) => patchLine(l, { estimated: n ?? 0 })} /></span>
              <span className="flex items-center gap-1 text-xs text-slate-500">Actual <AmountInput label={`Actual for ${l.label}`} value={l.actual} onSave={(n) => patchLine(l, { actual: n })} /></span>
              <button type="button" onClick={() => { if (confirm(`Remove “${l.label}”?`)) run(api.delete(`/trips/${trip.id}/budget/${l.id}`)); }} aria-label={`Remove ${l.label}`} className="text-slate-400 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
            </div>
          ))}
          <form onSubmit={addLine} className="grid gap-3 p-4 sm:grid-cols-[10rem_1fr_7rem_7rem_auto] sm:items-end">
            <div><Label>Category</Label><Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as Cat })}>{BUDGET_CATEGORIES.map((x) => <option key={x} value={x}>{categoryLabel(x)}</option>)}</Select></div>
            <div><Label>What</Label><Input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="e.g. Vietnam e-visas" required /></div>
            <div><Label>Estimate</Label><Input type="number" step="0.01" value={form.estimated} onChange={(e) => setForm({ ...form, estimated: e.target.value })} /></div>
            <div><Label>Actual</Label><Input type="number" step="0.01" value={form.actual} onChange={(e) => setForm({ ...form, actual: e.target.value })} /></div>
            <Button type="submit" disabled={!form.label.trim()}><Plus className="mr-1 h-4 w-4" />Add</Button>
          </form>
        </Card>
      </section>
    </div>
  );
}
