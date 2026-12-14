"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  DEFAULT_FILTERS,
  matchesFilters,
  showtimesFor,
  type Filters,
} from "@/data/vijayawadaData";
import type { Availability, BookingDate, Showtime } from "@/types";

interface TheatreMeta {
  id: string;
  name: string;
  area: string;
  distanceKm: number;
  amenities: string[];
}

/**
 * Availability as a typographic weight change, not a colour code.
 *
 * Three muted status words in three muted borders: matte green, ochre, brick.
 * No saturated "traffic light" pairs, and no legend that has to teach colour.
 */
const AVAIL_STYLE: Record<
  Availability,
  { label: string; cls: string; dot: string }
> = {
  available: {
    label: "Available",
    cls: "border-ink-600 text-slate-300",
    dot: "bg-ok",
  },
  filling: {
    label: "Filling fast",
    cls: "border-ink-600 text-slate-300",
    dot: "bg-warn",
  },
  almostFull: {
    label: "Almost full",
    cls: "border-ink-600 text-slate-300",
    dot: "bg-alert",
  },
};

function ShowPill({ show }: { show: Showtime }) {
  const a = AVAIL_STYLE[show.availability];
  return (
    <Link
      href={`/book/${show.id}`}
      className={`flex min-h-[44px] min-w-[74px] flex-col items-center justify-center border bg-ink-800 px-2.5 py-1 transition-colors duration-100 hover:border-ink-500 hover:bg-ink-700 ${a.cls}`}
    >
      <span className="font-mono text-[12px] font-medium leading-tight text-paper-50 tabular-nums">
        {show.time}
      </span>
      <span className="mt-0.5 flex items-center gap-1 font-mono text-[8px] uppercase tracking-[0.08em]">
        <span className={`h-1 w-1 ${a.dot}`} aria-hidden />
        {a.label}
      </span>
    </Link>
  );
}

export default function ShowtimeList({
  movieId,
  dates,
  theatres,
}: {
  movieId: string;
  dates: BookingDate[];
  theatres: TheatreMeta[];
}) {
  const [dateKey, setDateKey] = useState(dates[0].key);
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);

  const grouped = useMemo(() => {
    const shows = showtimesFor(movieId, dateKey).filter((s) =>
      matchesFilters(s, filters)
    );
    return theatres
      .map((t) => ({
        theatre: t,
        shows: shows.filter((s) => s.theatreId === t.id),
      }))
      .filter((g) => g.shows.length > 0);
  }, [movieId, dateKey, filters, theatres]);

  const toggle = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((f) => ({
      ...f,
      [key]: f[key] === value ? DEFAULT_FILTERS[key] : value,
    }));

  const dirty = JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS);

  const pill = (active: boolean) =>
    `inline-flex h-8 items-center rounded-sm border px-2.5 text-[11px] font-medium transition-colors duration-100 ${
      active
        ? "border-crimson-600 bg-crimson-700/40 text-paper-50"
        : "border-ink-600 text-slate-400 hover:border-ink-500 hover:text-paper-50"
    }`;

  return (
    <div className="mt-4">
      {/* ---------------- Date strip ---------------- */}
      <div className="scroll-strip scrollbar-thin -mx-3 flex gap-1.5 px-3 pb-2 sm:mx-0 sm:px-0">
        {dates.map((d) => {
          const active = d.key === dateKey;
          return (
            <button
              key={d.key}
              onClick={() => setDateKey(d.key)}
              aria-pressed={active}
              className={`flex min-h-[56px] w-16 shrink-0 flex-col items-center justify-center rounded-sm border transition-colors duration-100 ${
                active
                  ? "border-crimson-600 bg-crimson-700 text-paper-50"
                  : "border-ink-600 bg-ink-800 text-slate-300 hover:border-ink-500"
              }`}
            >
              <span className="font-mono text-[9px] uppercase tracking-[0.08em] opacity-80">
                {d.relative === d.weekday ? d.weekday : d.relative}
              </span>
              <span className="font-mono text-[16px] font-medium leading-tight tabular-nums">
                {d.day}
              </span>
              <span className="font-mono text-[8px] uppercase tracking-[0.1em] opacity-70">
                {d.month}
              </span>
            </button>
          );
        })}
      </div>

      {/* ---------------- Filters ---------------- */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <span className="mr-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">
          Filter
        </span>
        {(["English", "Telugu"] as const).map((l) => (
          <button
            key={l}
            onClick={() => toggle("language", filters.language === l ? "All" : l)}
            aria-pressed={filters.language === l}
            className={pill(filters.language === l)}
          >
            {l}
          </button>
        ))}
        {(["3D", "Recliner"] as const).map((f) => (
          <button
            key={f}
            onClick={() => toggle("format", filters.format === f ? "All" : f)}
            aria-pressed={filters.format === f}
            className={pill(filters.format === f)}
          >
            {f}
          </button>
        ))}
        {(["Morning", "After 5 PM"] as const).map((t) => (
          <button
            key={t}
            onClick={() => toggle("time", filters.time === t ? "All" : t)}
            aria-pressed={filters.time === t}
            className={pill(filters.time === t)}
          >
            {t}
          </button>
        ))}
        {dirty && (
          <button
            onClick={() => setFilters(DEFAULT_FILTERS)}
            className="ml-0.5 text-[11px] font-medium text-crimson-300 hover:text-crimson-200"
          >
            Reset
          </button>
        )}
      </div>

      {/* ---------------- Theatre cards ---------------- */}
      {grouped.length === 0 ? (
        <div className="mt-6 rounded-md border border-dashed border-ink-600 py-12 text-center">
          <p className="text-[13px] font-medium text-slate-300">
            No shows match these filters
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            Try another date, or reset the filters.
          </p>
        </div>
      ) : (
        <div className="mt-4 space-y-2.5">
          {grouped.map(({ theatre, shows }) => {
            const byScreen = new Map<string, Showtime[]>();
            for (const s of shows) {
              const key = `${s.screenId}`;
              if (!byScreen.has(key)) byScreen.set(key, []);
              byScreen.get(key)!.push(s);
            }
            return (
              <div
                key={theatre.id}
                className="rounded-lg border border-ink-700 bg-ink-800 p-3 sm:p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-[13px] font-semibold text-paper-50">
                      {theatre.name}
                    </h3>
                    <p className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-slate-500">
                      {theatre.area} · {theatre.distanceKm} km
                    </p>
                  </div>
                  <ul className="flex flex-wrap gap-1">
                    {theatre.amenities.slice(0, 3).map((a) => (
                      <li
                        key={a}
                        className="border border-ink-600 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wide text-slate-400"
                      >
                        {a}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-3 space-y-3">
                  {Array.from(byScreen.entries()).map(([screenId, screenShows]) => {
                    const head = screenShows[0];
                    return (
                      <div key={screenId}>
                        <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="border border-ink-600 px-1.5 py-0.5 font-mono text-[9px] font-medium uppercase tracking-[0.1em] text-slate-300">
                            {head.format}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {head.screenName}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            from ₹{head.priceFrom}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {screenShows.map((s) => (
                            <ShowPill key={s.id} show={s} />
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <p className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[9px] uppercase tracking-[0.1em] text-slate-500">
        <span className="inline-flex items-center gap-1">
          <span className="h-1.5 w-1.5 bg-ok" aria-hidden /> Available
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-1.5 w-1.5 bg-warn" aria-hidden /> Filling fast
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-1.5 w-1.5 bg-alert" aria-hidden /> Almost full
        </span>
      </p>
    </div>
  );
}
