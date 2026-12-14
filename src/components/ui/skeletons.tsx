/**
 * Skeleton loaders.
 *
 * Every one mirrors the real component's geometry (same grid, same heights), so
 * the layout does not jump when data arrives. Animation is a single low
 * contrast opacity cycle defined in globals.css.
 */

export function MovieCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-lg border border-ink-700 bg-ink-800">
      <div className="skeleton h-56 w-full" />
      <div className="space-y-2 p-3">
        <div className="skeleton h-3.5 w-3/4" />
        <div className="skeleton h-2.5 w-1/2" />
        <div className="flex gap-1.5 pt-1">
          <div className="skeleton h-4 w-14" />
          <div className="skeleton h-4 w-8" />
        </div>
      </div>
    </div>
  );
}

export function MovieGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div
      className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">Loading films</span>
      {Array.from({ length: count }, (_, i) => (
        <MovieCardSkeleton key={i} />
      ))}
    </div>
  );
}

export function HeroSkeleton() {
  return (
    <div className="mt-5 overflow-hidden rounded-lg border border-ink-700 bg-ink-800">
      <div className="grid gap-6 p-5 sm:grid-cols-[190px_1fr] sm:p-7">
        <div className="skeleton mx-auto h-64 w-44 rounded-md sm:mx-0" />
        <div className="flex flex-col justify-center gap-3">
          <div className="skeleton h-2.5 w-40" />
          <div className="skeleton h-8 w-2/3" />
          <div className="skeleton h-3 w-48" />
          <div className="skeleton h-3 w-full max-w-xl" />
          <div className="skeleton h-3 w-5/6 max-w-lg" />
          <div className="mt-2 flex gap-2">
            <div className="skeleton h-10 w-28" />
            <div className="skeleton h-10 w-32" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function TheatreCardSkeleton() {
  return (
    <div className="rounded-lg border border-ink-700 bg-ink-800 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="skeleton h-3.5 w-1/2" />
          <div className="skeleton h-2.5 w-1/3" />
        </div>
        <div className="flex gap-1">
          <div className="skeleton h-4 w-12" />
          <div className="skeleton h-4 w-12" />
        </div>
      </div>
      <div className="mt-4 space-y-3">
        <div className="skeleton h-2.5 w-40" />
        <div className="flex flex-wrap gap-1.5">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="skeleton h-11 w-16" />
          ))}
        </div>
      </div>
    </div>
  );
}

export function ShowtimeListSkeleton() {
  return (
    <div className="mt-5" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading showtimes</span>
      <div className="flex gap-2">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="skeleton h-16 w-16 shrink-0 rounded-md" />
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="skeleton h-6 w-16 rounded-sm" />
        ))}
      </div>
      <div className="mt-5 space-y-3">
        <TheatreCardSkeleton />
        <TheatreCardSkeleton />
      </div>
    </div>
  );
}

export function SeatMapSkeleton() {
  // 12 rows of 22 cells, with a two-column aisle gap, matching the real map.
  return (
    <div className="w-full" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading seat layout</span>
      <div className="mx-auto flex w-max flex-col gap-[3px] py-2">
        {Array.from({ length: 12 }, (_, r) => (
          <div key={r} className="flex items-center gap-2">
            <span className="skeleton-light h-2.5 w-5" />
            <div className="flex gap-[2px]">
              {Array.from({ length: 22 }, (_, c) => {
                if (c === 6 || c === 7) {
                  return <span key={c} className="block h-[22px] w-[26px]" />;
                }
                return (
                  <span
                    key={c}
                    className="skeleton-light block h-[22px] w-[26px]"
                  />
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Canvas3DSkeleton({ label }: { label?: string }) {
  return (
    <div
      className="grid h-full w-full place-items-center bg-ink-950"
      aria-busy="true"
      aria-live="polite"
    >
      <div className="text-center">
        <div className="mx-auto mb-3 grid h-9 w-9 place-items-center border border-ink-600">
          <div className="h-2 w-2 bg-ink-500" />
        </div>
        <p className="text-[12px] font-medium text-slate-400">
          {label ?? "Building the auditorium"}
        </p>
        <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.18em] text-slate-500">
          Geometry from the 2D map
        </p>
      </div>
    </div>
  );
}

export function EmbedSkeleton() {
  return (
    <div className="grid h-full place-items-center p-6 text-center">
      <div className="w-full max-w-xs">
        <div className="skeleton mx-auto h-8 w-8 rounded-sm" />
        <div className="skeleton mx-auto mt-4 h-3 w-40" />
        <div className="skeleton mx-auto mt-2 h-2.5 w-56" />
      </div>
    </div>
  );
}
