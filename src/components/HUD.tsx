"use client";

import { useMemo, useState } from "react";
import { useBookingStore, selectionSummary } from "@/store/useBookingStore";
import { CURRENCY } from "@/data/vijayawadaData";
import type { CameraMode, ComfortClass, RecommendMode, Seat } from "@/types";
import {
  CloseIcon,
  PauseIcon,
  PlayIcon,
  SoundOffIcon,
  SoundOnIcon,
  UndoIcon,
} from "@/components/ui/icons";

const MODES: { id: CameraMode; label: string }[] = [
  { id: "aerial", label: "Aerial" },
  { id: "side", label: "Side" },
  { id: "firstPerson", label: "Seat View" },
];

const PREFERENCES: { id: RecommendMode; label: string; hint: string }[] = [
  {
    id: "bestOverall",
    label: "Best Overall",
    hint: "Heuristic sightline and viewing-angle score",
  },
  {
    id: "adjacentPair",
    label: "2 Together",
    hint: "Best adjacent pair with no aisle split",
  },
  {
    id: "immersion",
    label: "Max Immersion",
    hint: "Widest field of view without neck strain",
  },
  {
    id: "aisleAccess",
    label: "Aisle Access",
    hint: "Best seat on a walkway",
  },
];

const PREFERENCES_SHORT: Record<RecommendMode, string> = {
  bestOverall: "Best Overall",
  adjacentPair: "2 Together",
  immersion: "Max Immersion",
  aisleAccess: "Aisle Access",
};

/* Screen Size presets: match a small single screen, a standard multiplex
   screen, or a massive Laser 4K / PLF hall. The slider fine-tunes between
   and beyond, and every score follows the screen live. */
const SCREEN_PRESETS: { id: string; label: string; value: number }[] = [
  { id: "standard", label: "Standard", value: 1 },
  { id: "large", label: "Large", value: 1.15 },
  { id: "imax", label: "IMAX", value: 1.3 },
];

/* Score colour: three matte steps, no neon, no rainbow. */
function scoreColor(score: number) {
  if (score >= 80) return "#4F7D5C";
  if (score >= 60) return "#6E8A5F";
  if (score >= 40) return "#9A7B3F";
  return "#A4544C";
}

function ScoreBar({ seat }: { seat: Seat }) {
  return (
    <div className="mt-2">
      <div className="flex items-baseline justify-between">
        <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500">
          Legacy quality estimate
        </span>
        <span
          className="font-mono text-[12px] font-semibold tabular-nums"
          style={{ color: scoreColor(seat.score) }}
        >
          {seat.score}
          <span className="text-[9px] font-normal text-slate-500">/100</span>
        </span>
      </div>
      <div className="mt-1 h-1 bg-ink-700">
        <div
          className="h-full transition-[width] duration-150"
          style={{ width: `${seat.score}%`, background: scoreColor(seat.score) }}
        />
      </div>
    </div>
  );
}

/** IS 4878 worst-of-four comfort class colours — same matte ramp as score. */
function classColor(c: ComfortClass) {
  if (c === "Good") return "#4F7D5C";
  if (c === "Acceptable") return "#6E8A5F";
  if (c === "Poor") return "#9A7B3F";
  return "#A4544C";
}

/**
 * The exact UNIC viewing metrics behind the score: horizontal FOV, off-axis
 * angle, elevation of the screen top, the C-value over the row in front and
 * the worst-of-four comfort class.
 */
function MetricsRow({ seat }: { seat: Seat }) {
  const m = seat.metrics;
  if (!m) return null;
  const cell = "flex items-baseline justify-between";
  const val = "tabular-nums text-paper-50";
  const d1 = (v: number) => `${v.toFixed(1)}°`;
  return (
    <div className="mt-1.5 border-t border-ink-700 pt-1.5 font-mono text-[9px] text-slate-500">
      <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
        <span className={cell} title="Horizontal field of view of the screen">
          HFOV <span className={val}>{d1(m.hfov)}</span>
        </span>
        <span className={cell} title="Horizontal off-axis angle α">
          OFF-AX <span className={val}>{d1(m.offAxis)}</span>
        </span>
        <span className={cell} title="Elevation of the screen centre (αc)">
          V-CEN <span className={val}>{d1(m.vertCenter)}</span>
        </span>
        <span className={cell} title="Elevation of the screen top (αt)">
          V-TOP <span className={val}>{d1(m.vertTop)}</span>
        </span>
        <span className={cell} title="Elevation of the screen bottom (αb)">
          V-BOT <span className={val}>{d1(m.vertBottom)}</span>
        </span>
        <span className={cell} title="Keystone factor 1 / cos α">
          DISTORT <span className={val}>{m.distortion.toFixed(3)}</span>
        </span>
        <span className={cell} title="Sightline clearance over the row in front">
          C-VAL <span className={val}>{m.cValueMm === null ? "—" : `${m.cValueMm} mm`}</span>
        </span>
        <span className={cell} title="Eye to screen centre distance">
          DIST <span className={val}>{m.dist3D.toFixed(2)} m</span>
        </span>
      </div>
      <div className={cell + " mt-0.5"} title="Legacy modeled comfort class, not certification">
        LEGACY CLASS
        <span className={val} style={{ color: classColor(m.comfortClass) }}>
          {m.comfortClass}
        </span>
      </div>
    </div>
  );
}

export default function HUD() {
  const mode = useBookingStore((s) => s.cameraMode);
  const setMode = useBookingStore((s) => s.setCameraMode);
  const enterSeatView = useBookingStore((s) => s.enterSeatView);
  const screenScale = useBookingStore((s) => s.screenScale);
  const setScreenScale = useBookingStore((s) => s.setScreenScale);
  const screening = useBookingStore((s) => s.screening);
  const selectedIds = useBookingStore((s) => s.selectedSeatIds);
  const focusedId = useBookingStore((s) => s.focusedSeatId);
  const setFocusedSeat = useBookingStore((s) => s.setFocusedSeat);
  const deselectSeat = useBookingStore((s) => s.deselectSeat);
  const undoLast = useBookingStore((s) => s.undoLast);
  const clearSelection = useBookingStore((s) => s.clearSelection);
  const canUndo = useBookingStore((s) => s.toggleHistory.length > 0);
  const recommendMode = useBookingStore((s) => s.recommendMode);
  const setRecommendMode = useBookingStore((s) => s.setRecommendMode);
  const recommend = useBookingStore((s) => s.recommend);
  const recommendation = useBookingStore((s) => s.recommendation);
  const openBooking = useBookingStore((s) => s.openBooking);
  const playing = useBookingStore((s) => s.trailerPlaying);
  const muted = useBookingStore((s) => s.trailerMuted);
  const togglePlay = useBookingStore((s) => s.toggleTrailerPlay);
  const toggleMute = useBookingStore((s) => s.toggleTrailerMute);

  const [mobilePanel, setMobilePanel] = useState(false);

  const seats = useMemo(() => screening?.seats ?? [], [screening?.seats]);
  const summary = useMemo(
    () => selectionSummary(seats, selectedIds),
    [seats, selectedIds]
  );
  const focusedSeat =
    seats.find((s) => s.id === focusedId) ??
    summary.seats[summary.seats.length - 1] ??
    null;

  return (
    <>
      {/* ---------------- Mobile top bar ----------------------------------
          Under 768px the only permanent controls are the three camera modes
          and one toggler. Recommendations live inside the drawer, so the 3D
          auditorium keeps the middle of a phone screen to itself. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-30 px-2 pt-2 md:hidden">
        <div className="pointer-events-auto flex items-stretch gap-1 rounded-md border border-ink-700 bg-ink-900/95 p-1">
          <div className="flex flex-1 overflow-hidden rounded-sm border border-ink-600">
            {MODES.map((m) => (
              <button
                key={m.id}
                onClick={() => (m.id === "firstPerson" ? enterSeatView() : setMode(m.id))}
                aria-pressed={mode === m.id}
                className={`flex-1 whitespace-nowrap px-1.5 py-1.5 text-[10px] font-medium transition-colors duration-100 ${
                  mode === m.id
                    ? "bg-ink-700 text-paper-50"
                    : "text-slate-400 hover:text-paper-50"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setMobilePanel((v) => !v)}
            aria-expanded={mobilePanel}
            aria-controls="cineview-mobile-hud-panel"
            className={`shrink-0 rounded-sm border px-2 py-1.5 text-[10px] font-semibold transition-colors duration-100 ${
              mobilePanel
                ? "border-crimson-600 bg-crimson-700/40 text-paper-50"
                : "border-ink-600 text-slate-300 hover:border-ink-500 hover:text-paper-50"
            }`}
          >
            {mobilePanel ? "Details" : "Suggest"}
          </button>
        </div>

        {mobilePanel && (
          <div
            id="cineview-mobile-hud-panel"
            className="pointer-events-auto mt-1 max-h-[42vh] overflow-y-auto rounded-md border border-ink-700 bg-ink-900/97 p-2 scrollbar-thin"
          >
            <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500">
              Legacy suggest by
            </p>
            <div className="mt-1 grid grid-cols-2 gap-1">
              {PREFERENCES.map((p) => (
                <button
                  key={p.id}
                  title={p.hint}
                  onClick={() => setRecommendMode(p.id)}
                  aria-pressed={recommendMode === p.id}
                  className={`rounded-sm border px-1 py-1.5 text-[10px] font-medium transition-colors duration-100 ${
                    recommendMode === p.id
                      ? "border-crimson-600 bg-crimson-700/40 text-paper-50"
                      : "border-ink-600 text-slate-400 hover:border-ink-500 hover:text-paper-50"
                  }`}
                >
                  {PREFERENCES_SHORT[p.id]}
                </button>
              ))}
            </div>
            <button
              onClick={() => {
                recommend();
                setMobilePanel(false);
              }}
              className="mt-1.5 w-full rounded-sm bg-crimson-600 px-2 py-2 text-[11px] font-semibold text-paper-50 transition-colors duration-100 hover:bg-crimson-500"
            >
              Suggest seats (legacy)
            </button>
            {recommendation && (
              <p aria-live="polite" className="mt-1.5 text-[10px] leading-snug text-slate-400">
                {recommendation.reason}
              </p>
            )}
            <ScreenSizeControl
              scale={screenScale}
              onChange={setScreenScale}
              className="mt-2 border-t border-ink-700 pt-2"
            />
            <TrailerControls className="mt-2" />
            {focusedSeat && (
              <div className="mt-2 border-t border-ink-700 pt-2">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="truncate text-[11px] font-semibold text-paper-50">
                    Row {focusedSeat.row} · Seat {focusedSeat.label || focusedSeat.number}
                  </p>
                  <span className="shrink-0 font-mono text-[9px] uppercase tracking-wide text-slate-500">
                    {focusedSeat.tierLabel}
                  </span>
                </div>
                <p className="text-[10px] text-slate-400">
                  {focusedSeat.category} · {CURRENCY}
                  {focusedSeat.price}
                </p>
                <ScoreBar seat={focusedSeat} />
                <MetricsRow seat={focusedSeat} />
              </div>
            )}
          </div>
        )}
      </div>

      {/* ---------------- Top-left controls: camera + recommendation -------- */}
      <div className="pointer-events-none absolute left-2 top-2 z-30 hidden w-[232px] max-w-[calc(100%-1rem)] md:block">
        <div className="pointer-events-auto rounded-md border border-ink-700 bg-ink-900/95">
          <div className="flex border-b border-ink-700">
            {MODES.map((m) => (
              <button
                key={m.id}
                onClick={() => (m.id === "firstPerson" ? enterSeatView() : setMode(m.id))}
                aria-pressed={mode === m.id}
                className={`flex-1 px-1.5 py-2 text-[11px] font-medium transition-colors duration-100 ${
                  mode === m.id
                    ? "bg-ink-700 text-paper-50"
                    : "text-slate-400 hover:text-paper-50"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="p-2">
            <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500">
              Legacy suggest by
            </p>
            <div className="mt-1 grid grid-cols-2 gap-1">
              {PREFERENCES.map((p) => (
                <button
                  key={p.id}
                  title={p.hint}
                  onClick={() => setRecommendMode(p.id)}
                  aria-pressed={recommendMode === p.id}
                  className={`rounded-sm border px-1 py-1.5 text-[10px] font-medium transition-colors duration-100 ${
                    recommendMode === p.id
                      ? "border-crimson-600 bg-crimson-700/40 text-paper-50"
                      : "border-ink-600 text-slate-400 hover:border-ink-500 hover:text-paper-50"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <button
              onClick={recommend}
              className="mt-1.5 w-full rounded-sm bg-crimson-600 px-2 py-2 text-[11px] font-semibold text-paper-50 transition-colors duration-100 hover:bg-crimson-500"
            >
              Suggest seats (legacy)
            </button>
            {recommendation && (
              <p aria-live="polite" className="mt-1.5 text-[10px] leading-snug text-slate-400">
                {recommendation.reason}
              </p>
            )}
            <ScreenSizeControl
              scale={screenScale}
              onChange={setScreenScale}
              className="mt-2 border-t border-ink-700 pt-2"
            />
            <TrailerControls className="mt-2" />
          </div>

          {focusedSeat && (
            <div className="border-t border-ink-700 p-2">
              <div className="flex items-baseline justify-between gap-2">
                <p className="truncate text-[11px] font-semibold text-paper-50">
                  Row {focusedSeat.row} · Seat {focusedSeat.label || focusedSeat.number}
                </p>
                <span className="shrink-0 font-mono text-[9px] uppercase tracking-wide text-slate-500">
                  {focusedSeat.tierLabel}
                </span>
              </div>
              <p className="text-[10px] text-slate-400">
                {focusedSeat.category} · {CURRENCY}
                {focusedSeat.price}
              </p>
              <ScoreBar seat={focusedSeat} />
              <MetricsRow seat={focusedSeat} />
              {focusedSeat.id !== focusedId && (
                <button
                  onClick={() => setFocusedSeat(focusedSeat.id)}
                  className="mt-1.5 text-[10px] font-medium text-crimson-300 hover:text-crimson-200"
                >
                  Look from this seat
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ---------------- Bottom: selection + checkout ---------------------- */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 px-2 pb-2 sm:px-3 sm:pb-3">
        <div className="pointer-events-auto mx-auto max-w-4xl rounded-md border border-ink-700 bg-ink-900/95">
          {/* selected seat chips */}
          {summary.count > 0 && (
            <div className="border-b border-ink-700 px-2 py-1.5">
              <div className="flex items-start gap-1.5">
                <ul className="flex max-h-16 min-w-0 flex-1 flex-wrap gap-1 overflow-y-auto scrollbar-thin">
                  {summary.seats.map((s) => (
                    <li key={s.id}>
                      <span className="inline-flex h-6 items-center border border-ink-600 bg-ink-800 pl-1.5 font-mono text-[10px] text-paper-100">
                        {s.row}-{s.label || s.number}
                        <button
                          type="button"
                          onClick={() => deselectSeat(s.id)}
                          aria-label={`Remove seat ${s.row} ${s.label || s.number}`}
                          title={`Remove seat ${s.row}-${s.label || s.number}`}
                          className="ml-1 grid h-6 w-5 place-items-center text-slate-400 transition-colors duration-100 hover:text-crimson-300"
                        >
                          <CloseIcon size={10} />
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={undoLast}
                    disabled={!canUndo}
                    className="inline-flex h-6 items-center gap-1 border border-ink-600 px-1.5 font-mono text-[10px] uppercase tracking-wide text-slate-300 transition-colors duration-100 hover:border-ink-500 hover:text-paper-50 disabled:opacity-40 disabled:hover:border-ink-600 disabled:hover:text-slate-300"
                  >
                    <UndoIcon size={10} />
                    Undo
                  </button>
                  <button
                    type="button"
                    onClick={clearSelection}
                    className="inline-flex h-6 items-center border border-ink-600 px-1.5 font-mono text-[10px] uppercase tracking-wide text-slate-300 transition-colors duration-100 hover:border-ink-500 hover:text-paper-50"
                  >
                    Clear
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* transport + totals */}
          <div className="flex items-center gap-1.5 p-2">
            <button
              onClick={togglePlay}
              title={playing ? "Pause trailer" : "Play trailer"}
              aria-label={playing ? "Pause trailer" : "Play trailer"}
              className="grid h-9 w-9 shrink-0 place-items-center border border-ink-600 text-slate-300 transition-colors duration-100 hover:border-ink-500 hover:text-paper-50"
            >
              {playing ? <PauseIcon size={13} /> : <PlayIcon size={13} />}
            </button>
            <button
              onClick={toggleMute}
              title={muted ? "Unmute trailer" : "Mute trailer"}
              aria-label={muted ? "Unmute trailer" : "Mute trailer"}
              className="grid h-9 w-9 shrink-0 place-items-center border border-ink-600 text-slate-300 transition-colors duration-100 hover:border-ink-500 hover:text-paper-50"
            >
              {muted ? <SoundOffIcon size={13} /> : <SoundOnIcon size={13} />}
            </button>

            <div className="mx-0.5 hidden h-7 w-px bg-ink-700 sm:block" />

            <div className="min-w-0 flex-1">
              {summary.count === 0 ? (
                <p className="truncate text-[11px] text-slate-400">
                  Tap a seat in 3D or on the 2D map, or use Suggest seats (legacy).
                </p>
              ) : (
                <div className="min-w-0">
                  <p className="truncate text-[11px] font-medium text-paper-50">
                    {summary.count} seat{summary.count > 1 ? "s" : ""} · avg
                    legacy quality {summary.avg}
                  </p>
                  <p className="truncate font-mono text-[9px] uppercase tracking-[0.1em] text-slate-500">
                    Row {summary.seats.map((s) => s.row).join(", ")}
                  </p>
                </div>
              )}
            </div>

            {summary.count > 0 && (
              <>
                <div className="shrink-0 text-right">
                  <p className="font-mono text-[13px] font-semibold tabular-nums text-paper-50">
                    {CURRENCY}
                    {summary.subtotal}
                  </p>
                  <p className="font-mono text-[9px] uppercase tracking-wide text-slate-500">
                    total
                  </p>
                </div>
                <button
                  onClick={openBooking}
                  className="shrink-0 rounded-sm bg-crimson-600 px-3 py-2 text-[11px] font-semibold text-paper-50 transition-colors duration-100 hover:bg-crimson-500"
                >
                  Proceed
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * Adjusting Screen Size: presets for the three hall realities plus a
 * fine-tune slider. Everything downstream — screen mesh, bounce light,
 * Seat Quality Score — follows the value while it moves.
 */
/**
 * Trailer chip + manual override, parked next to Screen Size: the active
 * source ("Trailer · TMDB", "Trailer · YouTube", "Default Reel"), the
 * Muted/Unmuted toggle that reaches both an mp4 and a YouTube iframe, and
 * a paste box for previewing any YouTube URL or id on the 3D screen.
 */
function TrailerControls({ className = "" }: { className?: string }) {
  const label = useBookingStore((s) => s.trailerLabel);
  const muted = useBookingStore((s) => s.trailerMuted);
  const toggleMute = useBookingStore((s) => s.toggleTrailerMute);
  const override = useBookingStore((s) => s.trailerOverride);
  const setOverride = useBookingStore((s) => s.setTrailerOverride);
  const [draft, setDraft] = useState(override);

  const apply = () => setOverride(draft.trim());

  return (
    <div className={className}>
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500">
          Trailer
        </p>
        <span
          className="truncate font-mono text-[9px] text-slate-300"
          title={label}
        >
          {label}
        </span>
      </div>
      <div className="mt-1 flex gap-1">
        <button
          type="button"
          onClick={toggleMute}
          title={muted ? "Unmute trailer" : "Mute trailer"}
          aria-pressed={muted}
          className="shrink-0 rounded-sm border border-ink-600 px-1.5 py-1 font-mono text-[9px] uppercase tracking-wide text-slate-300 transition-colors duration-100 hover:border-ink-500 hover:text-paper-50"
        >
          {muted ? "Muted" : "Unmuted"}
        </button>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              apply();
            }
          }}
          onBlur={apply}
          placeholder="YouTube URL or ID ⏎"
          aria-label="Preview a custom YouTube trailer"
          className="min-w-0 flex-1 rounded-sm border border-ink-600 bg-ink-900 px-1.5 py-1 font-mono text-[10px] text-paper-50 placeholder:text-slate-600 focus:border-ink-500 focus:outline-none"
        />
        {override && (
          <button
            type="button"
            onClick={() => {
              setDraft("");
              setOverride("");
            }}
            title="Clear the custom trailer"
            className="shrink-0 rounded-sm border border-ink-600 px-1.5 py-1 font-mono text-[9px] uppercase tracking-wide text-slate-300 transition-colors duration-100 hover:border-ink-500 hover:text-paper-50"
          >
            ✕
          </button>
        )}
      </div>
    </div>
  );
}

function ScreenSizeControl({
  scale,
  onChange,
  className = "",
}: {
  scale: number;
  onChange: (v: number) => void;
  className?: string;
}) {
  const pct = Math.round(scale * 100);
  return (
    <div className={className}>
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-slate-500">
          Screen size
        </p>
        <span className="font-mono text-[9px] tabular-nums text-slate-300">
          {pct}%
        </span>
      </div>
      <div className="mt-1 grid grid-cols-3 gap-1">
        {SCREEN_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onChange(p.value)}
            aria-pressed={Math.abs(scale - p.value) < 0.005}
            className={`rounded-sm border px-1 py-1.5 text-[10px] font-medium transition-colors duration-100 ${
              Math.abs(scale - p.value) < 0.005
                ? "border-crimson-500 bg-crimson-700/40 text-paper-50"
                : "border-ink-600 text-slate-400 hover:border-ink-500 hover:text-paper-50"
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <input
        type="range"
        min={80}
        max={130}
        step={1}
        value={pct}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
        aria-label="Screen size percent"
        title={`Screen size ${pct}% of the hall's native screen`}
        className="mt-1.5 h-1 w-full cursor-pointer appearance-none rounded-sm bg-ink-700 accent-crimson-500"
      />
    </div>
  );
}
