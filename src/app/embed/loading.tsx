import { EmbedSkeleton } from "@/components/ui/skeletons";

/** Full-screen skeleton while the 3D viewer frame initialises. */
export default function Loading() {
  return (
    <div className="h-screen w-screen bg-ink-950">
      <EmbedSkeleton />
    </div>
  );
}
