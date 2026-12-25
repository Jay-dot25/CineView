"use client";

import { useEffect, useMemo, useState } from "react";
import { useBookingStore, selectionSummary } from "@/store/useBookingStore";
import { CURRENCY } from "@/data/vijayawadaData";
import { fetchSnapshot } from "@/lib/seatApi";
import { useDialogFocus } from "@/hooks/useDialogFocus";
import AuthForm from "@/components/account/AuthForm";

/** Deterministic SVG pattern generated from the ticket id. */
function QrSvg({ value, size = 132 }: { value: string; size?: number }) {
  const N = 25;
  const cells = useMemo(() => {
    let h = 2166136261;
    for (let i = 0; i < value.length; i++) {
      h ^= value.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    let seed = h >>> 0;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const grid: boolean[][] = Array.from({ length: N }, () =>
      Array.from({ length: N }, () => rand() > 0.5)
    );
    const finder = (ox: number, oy: number) => {
      for (let y = 0; y < 7; y++) {
        for (let x = 0; x < 7; x++) {
          const edge = x === 0 || x === 6 || y === 0 || y === 6;
          const core = x >= 2 && x <= 4 && y >= 2 && y <= 4;
          grid[oy + y][ox + x] = edge || core;
        }
      }
    };
    finder(0, 0);
    finder(N - 7, 0);
    finder(0, N - 7);
    return grid;
  }, [value]);

  const cell = size / N;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label="Decorative pattern, not a QR code"
    >
      <rect width={size} height={size} fill="#F5F3EE" />
      {cells.flatMap((row, y) =>
        row.map((on, x) =>
          on ? (
            <rect
              key={`${x}-${y}`}
              x={x * cell}
              y={y * cell}
              width={cell}
              height={cell}
              fill="#18191C"
            />
          ) : null
        )
      )}
    </svg>
  );
}

export default function BookingModal() {
  const booking = useBookingStore((s) => s.booking);
  const cancelBooking = useBookingStore((s) => s.cancelBooking);
  const confirmBooking = useBookingStore((s) => s.confirmBooking);
  const dismissBooking = useBookingStore((s) => s.dismissBooking);

  const dialogRef=useDialogFocus(booking.phase !== "idle",()=>{if(booking.phase==='modal')void cancelBooking();else if(['auth','error','confirmed'].includes(booking.phase))dismissBooking();});
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (booking.phase !== "modal") return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [booking.phase]);
  if (booking.phase === "idle") return null;

  const ticket = booking.ticket;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/80 p-4">
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Confirm booking"
        className="w-full max-w-sm rounded-md border border-ink-600 bg-ink-800 p-5 shadow-overlay"
      >
        {booking.phase === "auth" && <AuthForm onCancel={dismissBooking} onSuccess={()=>{ dismissBooking(); void useBookingStore.getState().openBooking(); }} />}
        {(booking.phase === "locking" || booking.phase === "processing") && (
          <div className="py-10 text-center">
            <div className="mx-auto mb-3 h-5 w-5 border border-ink-500 border-t-crimson-400" />
            <p className="text-[12px] text-slate-400">Processing demo request…</p>
          </div>
        )}

        {booking.phase === "modal" && ticket === null && (
          <ModalBody onConfirm={confirmBooking} onCancel={cancelBooking} error={booking.error} remaining={Math.max(0, Math.ceil(((booking.expiresAtClient ?? now) - now) / 1000))} />
        )}

        {booking.phase === "error" && (
          <div role="alert" className="text-paper-50">
            <p>{booking.error}</p>
            <p className="mt-2 text-sm">{booking.uncertain ? "Outcome unknown. Refresh the page and check availability before trying again." : "Refresh availability or select different seats, then retry."}</p>
            {!booking.uncertain && <button className="mt-4 mr-2 bg-crimson-600 px-4 py-2" onClick={async () => {
              const showtime = booking.showtimeId;
              if (!showtime) return;
              const snapshot = await fetchSnapshot(showtime);
              if (!snapshot || useBookingStore.getState().showtimeId !== showtime) return;
              useBookingStore.getState().applySnapshot(snapshot);
              dismissBooking();
              if (useBookingStore.getState().selectedSeatIds.length) void useBookingStore.getState().openBooking();
            }}>Refresh and retry</button>}
            {booking.uncertain && booking.key && booking.expiresAtClient && booking.expiresAtClient > now && <button className="mt-4 mr-2 bg-crimson-600 px-4 py-2" onClick={()=>void confirmBooking(booking.payment)}>Retry confirmation with same key</button>}
            <button className="mt-4 bg-ink-600 px-4 py-2" onClick={dismissBooking}>Close</button>
          </div>
        )}
        {booking.phase === "confirmed" && ticket && (
          <TicketCard ticket={ticket} onDone={dismissBooking} />
        )}
      </div>
    </div>
  );
}

function ModalBody({
  onConfirm,
  onCancel,
  remaining,
  error,
}: {
  onConfirm: (payment?: "approved" | "declined") => void;
  onCancel: () => void;
  remaining: number;
  error?: string;
}) {
  const [payment, setPayment] = useState<"approved" | "declined">("approved");
  const screening = useBookingStore((s) => s.screening);
  const selectedIds = useBookingStore((s) => s.booking.ids ?? s.selectedSeatIds);
  const showtime = screening?.showtime;
  const summary = useMemo(
    () => selectionSummary(screening?.seats ?? [], selectedIds),
    [screening, selectedIds]
  );

  return (
    <>
      <p aria-live="polite" className="mb-2 text-xs text-slate-300">Demo only — no payment or valid ticket. Hold remaining: {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}</p>
      <div className="mb-4">
        <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-slate-500">
          Step 2 of 2
        </p>
        <p className="mt-1 text-[15px] font-semibold text-paper-50">
          Confirm booking
        </p>
        <p className="mt-0.5 text-[11px] text-slate-400">
          {showtime
            ? `${showtime.screenName} · ${showtime.format} · ${showtime.time}`
            : "Seats will be held for 3 minutes"}
        </p>
      </div>

      <ul className="mb-3 flex flex-wrap gap-1.5">
        {summary.seats.map((s) => (
          <li
            key={s.id}
            className="flex items-center gap-1.5 border border-ink-600 bg-ink-900 px-2 py-1"
          >
            <span className="font-mono text-[11px] text-paper-100">
              {s.row}-{s.label || s.number}
            </span>
            <span className="font-mono text-[9px] text-slate-500">
              {CURRENCY}
              {s.price}
            </span>
          </li>
        ))}
      </ul>

      <div className="mb-4 flex items-baseline justify-between border-y border-ink-700 py-2.5">
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500">
          Total
        </span>
        <span className="font-mono text-lg font-semibold tabular-nums text-paper-50">
          {CURRENCY}
          {summary.subtotal}
        </span>
      </div>

      <label className="mb-3 block text-xs text-paper-100">Sandbox Payment — development only, no real charge
        <select className="mt-1 block w-full bg-ink-900 p-2" value={payment} onChange={e=>setPayment(e.target.value as "approved" | "declined")}><option value="approved">Simulate Approved Payment</option><option value="declined">Simulate Declined Payment</option></select>
      </label>
      {error && <p role="alert" className="mb-2 text-xs text-red-300">{error}</p>}
      <div className="flex gap-2">
        <button
          onClick={onCancel}
          className="flex-1 border border-ink-600 px-3 py-2.5 text-[12px] font-medium text-slate-300 transition-colors duration-100 hover:border-ink-500 hover:text-paper-50"
        >
          Cancel
        </button>
        <button
          onClick={()=>onConfirm(payment)}
          disabled={remaining === 0}
          className="flex-1 bg-crimson-600 px-3 py-2.5 text-[12px] font-semibold text-paper-50 transition-colors duration-100 hover:bg-crimson-500"
        >
          Confirm demo booking
        </button>
      </div>
    </>
  );
}

function TicketCard({
  ticket,
  onDone,
}: {
  ticket: import("@/types").TicketData;
  onDone: () => void;
}) {
  return (
    <>
      <div className="mb-3">
        <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-ok">
          Demo booking confirmed — not valid for entry
        </p>
        <p className="mt-1 text-[15px] font-semibold text-paper-50">
          {ticket.movie}
        </p>
      </div>

      <div className="rounded-sm border border-ink-600 bg-ink-900 p-3.5">
        <div className="flex items-start justify-between gap-3">
          <dl className="min-w-0 space-y-1.5 text-[11px]">
            <Row label="Theatre" value={ticket.theatre} />
            <Row label="Format" value={ticket.format} />
            <Row label="Screen" value={ticket.screen} />
            <Row label="Show" value={`${ticket.date} · ${ticket.showtime}`} />
            {ticket.tiers.length > 0 && (
              <Row label="Class" value={ticket.tiers.join(" · ")} />
            )}
            <div>
              <dt className="font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">
                Seats
              </dt>
              <dd className="mt-0.5 font-mono font-medium text-crimson-300">
                {ticket.seats.join(", ")}
              </dd>
            </div>
          </dl>
          <div className="shrink-0 border border-ink-600">
            <QrSvg value={ticket.id} />
          </div>
        </div>

        <div className="mt-3 flex items-baseline justify-between border-t border-ink-700 pt-2.5">
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500">
            Demo total
          </span>
          <span className="font-mono text-base font-semibold tabular-nums text-paper-50">
            {ticket.currency}
            {ticket.subtotal}
          </span>
        </div>
        <p className="mt-1.5 font-mono text-[9px] text-slate-500">
          Ticket id {ticket.id}
        </p>
      </div>

      <button
        onClick={onDone}
        className="mt-4 w-full bg-crimson-600 px-3 py-2.5 text-[12px] font-semibold text-paper-50 transition-colors duration-100 hover:bg-crimson-500"
      >
        Done
      </button>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">
        {label}
      </dt>
      <dd className="mt-0.5 truncate text-paper-100">{value}</dd>
    </div>
  );
}
