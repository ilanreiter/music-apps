import { useState } from "react";
import { ChevronDown, ChevronUp, ExternalLink, FileText, Globe, MapPin } from "lucide-react";
import { TripItem } from "../../types";
import DocViewer, { ViewDoc } from "../DocViewer";
import SourceLink from "../SourceLink";

const link = "inline-flex items-center gap-0.5 text-[11px] text-brand-600 hover:underline";
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "Website"; } };

/**
 * The reference links of an itinerary entry, the same on every tab: where it came from, its booking page,
 * the trip document that describes it, a web link from that document, and a map. Under "More details",
 * the fuller description the document gives.
 */
export default function ItemRefs({ item, className = "" }: { item: TripItem; className?: string }) {
  const [open, setOpen] = useState(false);
  const [doc, setDoc] = useState<ViewDoc | null>(null);
  const d = item.details;
  const map = item.lat != null && item.lng != null ? `https://www.google.com/maps/search/?api=1&query=${item.lat},${item.lng}`
    : item.location ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(item.location)}` : null;
  const showDoc = d?.docId && !(item.sourceInboxId && d.docName && /\.eml$/i.test(d.docName));
  if (!item.sourceInboxId && !item.bookingUrl && !d && !map) return null;
  return (
    <div className={className}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <SourceLink inboxId={item.sourceInboxId} />
        {item.bookingUrl && <a href={item.bookingUrl} target="_blank" rel="noreferrer" className={link} onClick={(e) => e.stopPropagation()}><ExternalLink className="h-3 w-3" />Booking</a>}
        {showDoc && <button type="button" className={link} title={`Open ${d!.docName}`} onClick={(e) => { e.stopPropagation(); setDoc({ id: d!.docId!, name: d!.docName ?? "Document", mime: d!.mime ?? undefined }); }}><FileText className="h-3 w-3" />{(d!.docName ?? "Document").replace(/\.[a-z0-9]+$/i, "").slice(0, 32)}</button>}
        {d?.url && <a href={d.url} target="_blank" rel="noreferrer" className={link} onClick={(e) => e.stopPropagation()}><Globe className="h-3 w-3" />{host(d.url)}</a>}
        {map && <a href={map} target="_blank" rel="noreferrer" className={link} onClick={(e) => e.stopPropagation()}><MapPin className="h-3 w-3" />Map</a>}
        {d?.text && <button type="button" className={link} aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}>{open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}{open ? "Less" : "More details"}</button>}
      </div>
      {open && d?.text && (
        <div className="mt-1.5 rounded-md bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
          {d.text.split(/\n+/).map((l, k) => /^\s*[-•*]\s+/.test(l) ? <div key={k} className="flex gap-1.5"><span>•</span><span>{l.replace(/^\s*[-•*]\s+/, "")}</span></div> : <p key={k} className="mb-1 last:mb-0">{l}</p>)}
          {d.docName && <div className="mt-1 text-[11px] text-slate-400">From {d.docName}</div>}
        </div>
      )}
      <DocViewer doc={doc} onClose={() => setDoc(null)} />
    </div>
  );
}
