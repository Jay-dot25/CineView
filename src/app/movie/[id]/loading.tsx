import Navbar from "@/components/site/Navbar";
import { ShowtimeListSkeleton } from "@/components/ui/skeletons";

/** Route-level skeleton for a film's showtime list. */
export default function Loading() {
  return (
    <main className="min-h-screen bg-ink-950">
      <Navbar />
      <section className="border-b border-ink-700 bg-ink-900">
        <div className="mx-auto flex max-w-6xl gap-5 px-3 py-5 sm:px-5 sm:py-6">
          <div className="skeleton hidden h-40 w-28 shrink-0 rounded-md sm:block" />
          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="skeleton h-2.5 w-20" />
            <div className="skeleton h-6 w-2/3 max-w-sm" />
            <div className="skeleton h-3 w-64" />
            <div className="skeleton h-3 w-full max-w-xl" />
          </div>
        </div>
      </section>
      <div className="mx-auto max-w-6xl px-3 sm:px-5">
        <ShowtimeListSkeleton />
      </div>
    </main>
  );
}
