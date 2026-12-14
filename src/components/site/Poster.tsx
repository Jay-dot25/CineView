import type { Movie } from "@/types";

/**
 * Procedural poster art.
 *
 * There are no licensed stills in this project, so each film gets a
 * deterministic two-tone field plus a typographic motif derived from its own
 * metadata. No glow, no grain overlay, no blur: flat panels, one accent rule,
 * and the title set in the interface font so a poster never fights the layout.
 */
export default function Poster({
  movie,
  className = "",
  showTitle = true,
}: {
  movie: Movie;
  className?: string;
  showTitle?: boolean;
}) {
  const { from, to, accent, motif } = movie.poster;

  // Mix the two poster tones into a matte, slightly desaturated field. Keeping
  // it to two stops at 90 degrees avoids the harsh diagonal gradients.
  return (
    <div
      className={`relative overflow-hidden ${className}`}
      style={{ background: `linear-gradient(90deg, ${from} 0%, ${to} 100%)` }}
      aria-label={`${movie.title} poster`}
      role="img"
    >
      {/* motif letterform, clipped at the baseline */}
      <span
        className="pointer-events-none absolute -bottom-8 -left-2 select-none font-semibold leading-none"
        style={{
          fontSize: "12rem",
          color: accent,
          opacity: 0.16,
          letterSpacing: "-0.06em",
        }}
        aria-hidden
      >
        {motif}
      </span>

      {/* single accent rule: a flat hairline, no accent stripe down the side */}
      <span
        className="pointer-events-none absolute inset-x-0 top-0 h-0.5"
        style={{ background: accent }}
        aria-hidden
      />

      {showTitle && (
        <div className="absolute inset-x-0 bottom-0 border-t border-ink-500 bg-ink-950 p-2.5">
          <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-slate-400">
            {movie.certification} · {movie.formats[0]}
          </p>
          <p className="mt-0.5 text-[12px] font-semibold leading-tight text-paper-50">
            {movie.title}
          </p>
        </div>
      )}
    </div>
  );
}
