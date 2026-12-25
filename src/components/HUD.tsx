"use client";

import { selectionSummary, useBookingStore } from "@/store/useBookingStore";

/** In-flow action dock shared by the live booking and embed viewers. */
export default function HUD({embed=false,embedCanApply=true,onApply}:{embed?:boolean;embedCanApply?:boolean;onApply?:()=>void}) {
  const screening=useBookingStore(s=>s.screening);
  const ids=useBookingStore(s=>s.selectedSeatIds);
  const remove=useBookingStore(s=>s.deselectSeat);
  const clear=useBookingStore(s=>s.clearSelection);
  const undo=useBookingStore(s=>s.undoLast);
  const canUndo=useBookingStore(s=>s.toggleHistory.length>0);
  const open=useBookingStore(s=>s.openBooking);
  const summary=selectionSummary(screening?.seats ?? [],ids);
  return <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-ink-700 bg-ink-900 px-3 py-2" aria-label="Selected seats">
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 overflow-y-auto" style={{maxHeight:'4rem'}}>
      {summary.seats.length ? summary.seats.map(seat=><button key={seat.id} type="button" onClick={()=>remove(seat.id)} aria-label={`Remove seat ${seat.row} ${seat.label}`} className="rounded border border-ink-600 px-2 py-1 text-xs text-paper-100">{seat.row} · {seat.label} ×</button>) : <span className="text-xs text-slate-400">Select a seat to begin</span>}
      {canUndo && <button type="button" onClick={undo} className="px-1 text-xs text-slate-400 underline">Undo</button>}
      {summary.count>0 && <button type="button" onClick={clear} className="px-1 text-xs text-slate-400 underline">Clear</button>}
    </div>
    {embed && !embedCanApply && <span role="status" className="text-[10px] text-amber-300">Waiting for the booking page to confirm</span>}
    <span className="whitespace-nowrap text-sm font-semibold text-paper-50">{embed && summary.seats.some(seat=>seat.price<=0) ? "Price unavailable" : `₹${summary.subtotal}`}</span>
    <button type="button" disabled={!summary.count || (embed && !embedCanApply)} onClick={()=>embed ? onApply?.() : void open()} className="shrink-0 rounded bg-crimson-600 px-3 py-2 text-xs font-semibold text-paper-50 disabled:opacity-50">{embed?'Return to booking site':'Confirm Seats'}</button>
  </div>;
}
