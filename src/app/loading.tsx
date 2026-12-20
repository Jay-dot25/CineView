import Navbar from "@/components/site/Navbar";
import {
  HeroSkeleton,
  MovieGridSkeleton,
} from "@/components/ui/skeletons";

/** Route-level skeleton for the film catalogue. */
export default function Loading() {
  return (
    <main className="min-h-screen bg-ink-950">
      <Navbar />
      <div className="mx-auto max-w-6xl px-3 sm:px-5">
        <HeroSkeleton />
        <div className="mt-8 border-b border-ink-700 pb-2">
          <div className="skeleton h-4 w-52" />
        </div>
        <MovieGridSkeleton />
      </div>
    </main>
  );
}
