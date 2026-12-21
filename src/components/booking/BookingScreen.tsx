"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import SeatMatrix, { ScreenBar } from "./SeatMatrix";
import View3DOverlay from "./View3DOverlay";
import BookingModal from "@/components/BookingModal";
import { useSeatSync } from "@/hooks/useSeatSync";
import {
  MAX_SEATS,
  buildScreening,
  selectionSummary,
  useBookingStore,
} from "@/store/useBookingStore";
import { CURRENCY } from "@/data/vijayawadaData";
import {
  ChevronLeftIcon,
  CloseIcon,
  CubeIcon,
  UndoIcon,
} from "@/components/ui/icons";
import type { Availability, Movie, Showtime } from "@/types";

interface Sibling {
  id: string;
  time: string;
  format: string;
  screenName: string;
  availability: Availability;
}

const AVAIL_DOT: Record<Availability, string> = {
  available: "bg-ok",
  filling: "bg-warn",
  almostFull: "bg-alert",
};

export default function BookingScreen({
  showtime,
  movie,
  theatre,
  siblings,
}: {
  showtime: Showtime;
  movie: Pick<
    Movie,
    "id" | "title" | "certification" | "durationMins" | "poster"
  >;
  theatre: { id: string; name: string; area: string };
  siblings: Sibling[];
}) {
  const router = useRouter();
  const [open3D, setOpen3D] = useState(false);

  const loadScreening = useBookingStore((s) => s.loadScreening);
  const screening = useBookingStore((s) => s.screening);
  const selectedIds = useBookingStore((s) => s.selectedSeatIds);
  const toggleSeat = useBookingStore((s) => s.toggleSeat);
  const deselectSeat = useBookingStore((s) => s.deselectSeat);
  const undoLast = useBookingStore((s) => s.undoLast);
  const canUndo = useBookingStore((s) => s.toggleHistory.length > 0);
  const clearSelection = useBookingStore((s) => s.clearSelection);
  const hoveredId = useBookingStore((s) => s.hoveredSeatId);
  const setHovered = useBookingStore((s) => s.setHovered);

  // Bind the store to this showtime. `loadScreening` is idempotent, so a
  // client-side hop between two showtimes re-binds cleanly.
  useEffect(() => {
    loadScreening(showtime.id);
  }, [loadScreening, showtime.id]);

  useSeatSync();
  const ownLocks = useBookingStore((s) => s.ownLockedSeatIds);
  const lockExpiresAt = useBookingStore((s) => s.lockExpiresAt);
  const syncStatus = useBookingStore((s) => s.syncStatus);
  const bookingPhase = useBookingStore((s) => s.booking.phase);
  const resumeCheckout = useBookingStore((s) => s.resumeCheckout);

  /**
   * The store is only populated after the effect above, but the seat matrix
   * must be part of the server HTML (and identical on the client's first paint,
   * or React hydration complains). `buildScreening` is a pure function of the
   * showtime, so both environments derive exactly the same seats; the store
   * simply takes over once it is bound, bringing live locks with it.
   */
  const derived = useMemo(
    () =>
      screening?.showtime.id === showtime.id
        ? null
        : buildScreening(showtime.id),
    [screening?.showtime.id, showtime.id]
  );
  const active = derived ?? screening;

  const layout = active?.layout;
  const seats = useMemo(() => active?.seats ?? [], [active?.seats]);

  const summary = useMemo(
    () => selectionSummary(seats, selectedIds),
    [seats, selectedIds]
  );

  const tierHeaders = useMemo(() => active?.grid.tiers ?? [], [active]);
  const hovered = seats.find((s) => s.id === hoveredId) ?? null;
  const left = seats.filter(
    (s) => s.status === "available" && !selectedIds.includes(s.id)
  ).length;

  return (
    <div className="seatmap-light mx-auto max-w-4xl px-3 pb-44 pt-3 sm:px-5">
      <p className="text-xs text-slate-600" role="status">Availability: {syncStatus}</p>
      {ownLocks.length > 0 && bookingPhase === 'idle' && lockExpiresAt && lockExpiresAt > Date.now() && <div className="my-2 border border-warn bg-paper-50 p-2 text-sm">You have {ownLocks.length} held seat(s). <button className="underline" onClick={resumeCheckout}>Resume Checkout</button></div>}
      {/* ---------------- Header ---------------- */}
      <div className="flex items-start justify-between gap-3 border-b border-paper-400 pb-3">
        <div className="min-w-0">
          <Link
            href={`/movie/${movie.id}`}
            className="mb-1 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.1em] text-slate-500 transition-colors duration-100 hover:text-slate-800"
          >
            <ChevronLeftIcon size={12} />
            {theatre.name}
          </Link>
          <h1 className="truncate text-[19px] font-semibold tracking-tight text-slate-900">
            {movie.title}
          </h1>
          <p className="mt-0.5 truncate text-[11px] text-slate-500">
            {movie.certification} · {Math.floor(movie.durationMins / 60)}h{" "}
            {movie.durationMins % 60}m · {showtime.language} ·{" "}
            {showtime.screenName}
          </p>
        </div>

        <button
          onClick={() => setOpen3D(true)}
          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-sm bg-ink-900 px-3 text-[11px] font-semibold text-paper-50 transition-colors duration-100 hover:bg-ink-800"
        >
          <CubeIcon size={14} />
          View in 3D
        </button>
      </div>

      {/* ---------------- Showtime switcher ---------------- */}
      <div className="mt-3">
        <p className="mb-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500">
          {showtime.dateKey} · {showtime.format}
        </p>
        <div className="scroll-strip scrollbar-thin flex gap-1.5 pb-1">
          {siblings.map((s) => {
            const isActive = s.id === showtime.id;
            return (
              <button
                key={s.id}
                onClick={() => !isActive && router.push(`/book/${s.id}`)}
                aria-current={isActive ? "true" : undefined}
                className={`flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-sm border px-2.5 text-[11px] font-medium transition-colors duration-100 ${
                  isActive
                    ? "border-slate-900 bg-slate-900 text-paper-50"
                    : "border-paper-400 bg-paper-50 text-slate-700 hover:border-slate-500"
                }`}
              >
                <span className={`h-1.5 w-1.5 ${AVAIL_DOT[s.availability]}`} />
                <span className="font-mono tabular-nums">{s.time}</span>
                <span
                  className={`font-mono text-[9px] uppercase tracking-wide ${
                    isActive ? "text-paper-300/70" : "text-slate-500"
                  }`}
                >
                  {s.format}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ---------------- Price tiers ---------------- */}
      <ul className="mt-4 flex flex-wrap gap-1.5">
        {tierHeaders.map((t) => (
          <li
            key={t.id}
            className="flex items-center gap-1.5 border border-paper-400 bg-paper-50 px-2 py-1"
          >
            <span
              className="h-2.5 w-2.5 rounded-sm"
              style={{ background: t.color }}
            />
            <span className="font-mono text-[9px] uppercase tracking-wide text-slate-500">
              {t.label}
            </span>
            <span className="font-mono text-[11px] font-medium tabular-nums text-slate-900">
              {CURRENCY}
              {t.price}
            </span>
          </li>
        ))}
      </ul>

      {/* ---------------- The map ---------------- */}
      <div className="mt-4 rounded-lg border border-paper-400 bg-paper-50 p-3 sm:p-4">
        <ScreenBar label="Screen this way" />

        <div className="mt-3">
          {layout ? (
            <SeatMatrix
              layout={layout}
              selectedIds={selectedIds}
              onToggle={toggleSeat}
              onHover={setHovered}
            />
          ) : (
            <div className="grid h-64 place-items-center">
              <p className="text-[12px] text-slate-400">Loading the seat layout</p>
            </div>
          )}
        </div>

        {/* legend + hover readout */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-paper-400 pt-3">
          <ul className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <LegendChip cls="border-paper-400 bg-paper-100" label="Available" />
            <LegendChip cls="border-paper-400/60 bg-paper-300" label="Occupied" />
            <LegendChip cls="border-crimson-600 bg-crimson-500" label="Selected" />
            <LegendChip cls="border-warn bg-warn/15" label="On hold" />
          </ul>

          <p className="font-mono text-[10px] text-slate-500">
            {hovered ? (
              <>
                Row <b className="text-slate-900">{hovered.row}</b> Seat{" "}
                <b className="text-slate-900">{hovered.label || hovered.number}</b> ·{" "}
                {hovered.tierLabel} · {CURRENCY}
                {hovered.price}
                {hovered.status === "booked" && " · Occupied"}
              </>
            ) : (
              <>
                {left} seats available · max {MAX_SEATS} per booking
              </>
            )}
          </p>
        </div>
      </div>

      <p className="mt-2.5 text-center text-[10px] text-slate-500">
        Seats marked × are already booked. The 3D hall is rebuilt from this exact
        layout, so empty cells stay walkways.
      </p>

      {/* ---------------- Floating 3D CTA ----------------
          A square-cornered control on the inline axis; no pill, no glow, and
          it sits above the checkout bar instead of overlapping it. */}
      <button
        onClick={() => setOpen3D(true)}
        className="fixed bottom-24 right-3 z-30 inline-flex h-11 items-center gap-1.5 rounded-sm bg-ink-900 px-3 text-[11px] font-semibold text-paper-50 transition-colors duration-100 hover:bg-ink-800 sm:bottom-28 sm:right-5"
      >
        <CubeIcon size={14} />
        View in 3D
      </button>

      {/* ---------------- Checkout bar ---------------- */}
      {summary.count > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-paper-400 bg-paper-100">
          <div className="mx-auto max-w-4xl px-3 py-2 sm:px-5">
            {/* chips with per-seat remove, mirroring the 3D HUD */}
            <div className="mb-1.5 flex items-center gap-1.5">
              <ul className="flex min-w-0 flex-1 flex-wrap gap-1">
                {summary.seats.map((s) => (
                  <li key={s.id}>
                    <span className="inline-flex h-6 items-center border border-paper-400 bg-paper-50 pl-1.5 font-mono text-[10px] text-slate-700">
                      {s.row}-{s.label || s.number}
                      <button
                        onClick={() => deselectSeat(s.id)}
                        aria-label={`Remove seat ${s.row} ${s.label || s.number}`}
                        className="ml-1 grid h-6 w-5 place-items-center text-slate-400 transition-colors duration-100 hover:text-crimson-600"
                      >
                        <CloseIcon size={10} />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
              <button
                onClick={undoLast}
                disabled={!canUndo}
                className="inline-flex h-6 items-center gap-1 border border-paper-400 px-1.5 font-mono text-[10px] uppercase tracking-wide text-slate-600 transition-colors duration-100 hover:border-slate-500 disabled:opacity-40"
              >
                <UndoIcon size={10} />
                Undo
              </button>
              <button
                onClick={clearSelection}
                className="inline-flex h-6 items-center border border-paper-400 px-1.5 font-mono text-[10px] uppercase tracking-wide text-slate-600 transition-colors duration-100 hover:border-slate-500"
              >
                Clear
              </button>
            </div>

            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11px] font-medium text-slate-900">
                  {summary.count} seat{summary.count > 1 ? "s" : ""} · quality{" "}
                  {summary.avg}/100
                </p>
                <p className="font-mono text-[9px] uppercase tracking-[0.1em] text-slate-500">
                  taxes included
                </p>
              </div>
              <div className="text-right">
                <p className="font-mono text-[15px] font-semibold tabular-nums text-slate-900">
                  {CURRENCY}
                  {summary.subtotal}
                </p>
              </div>
              <button
                onClick={() => {
                  void useBookingStore.getState().openBooking();
                }}
                className="inline-flex h-10 shrink-0 items-center rounded-sm bg-crimson-600 px-3 text-[11px] font-semibold text-paper-50 transition-colors duration-100 hover:bg-crimson-500"
              >
                Proceed
              </button>
            </div>
          </div>
        </div>
      )}

      <View3DOverlay open={open3D} onClose={() => setOpen3D(false)} />
      <BookingModal />
    </div>
  );
}

function LegendChip({ cls, label }: { cls: string; label: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <span className={`inline-block h-3 w-3 rounded-sm border ${cls}`} />
      <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-slate-500">
        {label}
      </span>
    </li>
  );
}
