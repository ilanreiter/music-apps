import { useEffect, useState } from "react";
import { CalendarClock, CheckCircle2, Plus, Trash2 } from "lucide-react";
import { api } from "../../lib/api";
import { BudgetLine, Trip, TripItem } from "../../types";
import { BUDGET_CATEGORIES, CATEGORY_TONE, budgetCategoryForItem, categoryLabel } from "../../lib/costCategories";
import { isBookedStatus, tripCosts } from "../../lib/tripCosts";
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

/** What the trip costs: what's paid, what's booked but still owed, what's not booked yet, and other costs. */
export default function CostsTab({ trip, reload }: { trip: Trip; reload: () => void }) {
  const c = tripCosts(trip.items, trip.budgetLines);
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
  const pct = c.total ? Math.round((c.paid / c.total) * 100) : 0;

  return (
    <div className="space-y-5">
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Estimated total" value={money(c.total)} sub="everything priced on this trip" />
        <Stat label="Paid" value={money(c.paid)} sub={c.total ? `${pct}% of the total` : undefined} tone="text-emerald-600" />
        <Stat label="Booked, still to pay" value={money(c.owed)} sub={`${c.owedItems.length} booking${c.owedItems.length === 1 ? "" : "s"}`} tone={c.owed ? "text-amber-600" : undefined} />
        <Stat label="Not booked yet" value={money(c.planned)} sub="estimates and other costs" />
      </div>
      {c.total > 0 && (
        <div className="flex h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" title="Paid · booked, still to pay · not booked yet">
          <div className="bg-emerald-500" style={{ width: `${(c.paid / c.total) * 100}%` }} />
          <div className="bg-amber-400" style={{ width: `${(c.owed / c.total) * 100}%` }} />
        </div>
      )}

      <section>
        <h3 className="mb-1.5 flex items-center gap-1.5 font-semibold"><CalendarClock className="h-4 w-4 text-slate-400" />Still to pay</h3>
        {upcoming.length === 0 ? <Card className="p-4 text-sm text-slate-500">Nothing left to pay on the itinerary.</Card> : (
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
