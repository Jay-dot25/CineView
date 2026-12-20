"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
import HUD from "@/components/HUD";
import ViewerShell, { CloseButton } from "@/components/viewer/ViewerShell";
import { useBookingStore } from "@/store/useBookingStore";
import { Canvas3DSkeleton } from "@/components/ui/skeletons";

// R3F cannot be server-rendered; the canvas is client-only.
const SceneCanvas = dynamic(() => import("@/components/SceneCanvas"), {
  ssr: false,
  loading: () => <Canvas3DSkeleton />,
});

/**
 * Full-screen 3D view.
 *
 * It renders whatever the store currently holds, so the hall is always the exact
 * matrix and live occupancy of the screening the user opened, never a generic
 * room. Closing returns to the 2D map with the selection intact, because both
 * views read the same store. The 2D matrix sits in a left panel beside the
 * canvas on desktop and behind a `2D Map` tab on mobile.
 */
export default function View3DOverlay({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const layout = useBookingStore((s) => s.screening?.layout ?? null);
  const movieTitle = useBookingStore((s) => s.screening?.showtime.movieId);
  const screenName = useBookingStore((s) => s.screening?.showtime.screenName);
  const format = useBookingStore((s) => s.screening?.showtime.format);
  const selectedIds = useBookingStore((s) => s.selectedSeatIds);
  const toggleSeat = useBookingStore((s) => s.toggleSeat);
  const setHovered = useBookingStore((s) => s.setHovered);

  useEffect(() => {
    if (!open) return;
    document.body.classList.add("cv-locked");
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", esc);
    return () => {
      document.body.classList.remove("cv-locked");
      window.removeEventListener("keydown", esc);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50">
      <ViewerShell
        title={screenName ?? "Auditorium"}
        subtitle={format ? `${format} · Synced with the 2D map` : undefined}
        layout={layout}
        selectedIds={selectedIds}
        onToggleSeat={toggleSeat}
        onHoverSeat={setHovered}
        screenLabel="Screen this way"
        actions={<CloseButton onClick={onClose} label="Back to 2D" />}
      >
        <div className="absolute inset-0">
          <SceneCanvas />
        </div>
        <HUD />
      </ViewerShell>
    </div>
  );
}
