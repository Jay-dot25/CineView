import { SeatMapSkeleton } from "@/components/ui/skeletons";

/** Route-level skeleton for the 2D seat map. Mirrors the real map geometry. */
export default function Loading() {
  return (
    <div className="min-h-screen bg-paper-100">
      <div className="mx-auto max-w-4xl px-3 pb-40 pt-3 sm:px-5">
        <div className="flex items-start justify-between gap-3 border-b border-paper-400 pb-3">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="skeleton-light h-2.5 w-32" />
            <div className="skeleton-light h-5 w-56" />
            <div className="skeleton-light h-2.5 w-64" />
          </div>
          <div className="skeleton-light h-10 w-24 shrink-0 rounded-sm" />
        </div>
        <div className="mt-4 flex gap-1.5">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="skeleton-light h-10 w-20 rounded-sm" />
          ))}
        </div>
        <div className="mt-4 rounded-lg border border-paper-400 bg-paper-50 p-3 sm:p-4">
          <div className="skeleton-light mx-auto h-5 w-1/2 max-w-xs rounded-sm" />
          <div className="mt-4">
            <SeatMapSkeleton />
          </div>
        </div>
      </div>
    </div>
  );
}
