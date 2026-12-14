import Link from "next/link";
import Navbar from "@/components/site/Navbar";
import Footer from "@/components/site/Footer";
import Poster from "@/components/site/Poster";
import { MOVIES, DATE_TABS, LOCATION } from "@/data/vijayawadaData";
import { ClockIcon, CubeIcon } from "@/components/ui/icons";

/**
 * Rating chip. A number in a bordered box; deliberately not a star glyph,
 * because star icons and star ratings both belong to the pattern list.
 */
function Rating({ value }: { value: number }) {
  return (
    <span className="inline-flex items-center border border-ink-600 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-paper-100">
      {value.toFixed(1)}
      <span className="ml-0.5 text-slate-500">/10</span>
    </span>
  );
}

export default function HomePage() {
  const featured = MOVIES.find((m) => m.featured) ?? MOVIES[0];
  const rest = MOVIES.filter((m) => m.id !== featured.id);

  return (
    <main className="min-h-screen bg-ink-950 pb-10">
      <Navbar />

      <div className="mx-auto max-w-6xl px-3 sm:px-5">
        {/* ---------------- Hero ---------------- */}
        <section className="mt-4 overflow-hidden rounded-lg border border-ink-700 bg-ink-800">
          <div className="grid gap-5 p-4 sm:grid-cols-[168px_1fr] sm:p-6">
            <Poster
              movie={featured}
              showTitle={false}
              className="mx-auto h-60 w-40 rounded-md border border-ink-600 sm:mx-0"
            />
            <div className="flex flex-col justify-center">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-crimson-400">
                {featured.releaseLabel} · Now showing
              </p>
              <h1 className="mt-2 text-[26px] font-semibold leading-tight tracking-tight text-paper-50 sm:text-[32px]">
                {featured.title}
              </h1>

              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-slate-400">
                <Rating value={featured.rating} />
                <span className="border border-ink-600 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                  {featured.certification}
                </span>
                <span>{featured.genres.join(" · ")}</span>
                <span className="inline-flex items-center gap-1 text-slate-500">
                  <ClockIcon size={12} />
                  {Math.floor(featured.durationMins / 60)}h{" "}
                  {featured.durationMins % 60}m
                </span>
              </div>

              <p className="mt-3 max-w-xl text-[13px] leading-relaxed text-slate-400">
                {featured.synopsis}
              </p>

              <div className="mt-3 flex flex-wrap gap-1.5">
                {featured.formats.map((f) => (
                  <span
                    key={f}
                    className="border border-ink-600 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                  >
                    {f}
                  </span>
                ))}
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2">
                <Link
                  href={`/movie/${featured.id}`}
                  className="inline-flex h-10 items-center rounded-sm bg-crimson-600 px-4 text-[12px] font-semibold text-paper-50 transition-colors duration-100 hover:bg-crimson-500"
                >
                  Pick a seat
                </Link>
                <Link
                  href={`/movie/${featured.id}`}
                  className="inline-flex h-10 items-center rounded-sm border border-ink-600 px-3.5 text-[12px] font-medium text-slate-300 transition-colors duration-100 hover:border-ink-500 hover:text-paper-50"
                >
                  Showtimes
                </Link>
                <span className="ml-1 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.1em] text-slate-500">
                  <CubeIcon size={12} />
                  3D from the 2D map
                </span>
              </div>
            </div>
          </div>

          {/* One real product statement, not a generic marketing band. */}
          <div className="border-t border-ink-700 px-4 py-2.5 sm:px-6">
            <p className="text-[11px] text-slate-500">
              {LOCATION.city} · {LOCATION.state} · {MOVIES.length} films ·{" "}
              {DATE_TABS.length} booking dates
            </p>
          </div>
        </section>

        {/* ---------------- Movie grid ---------------- */}
        <section className="mt-8">
          <div className="flex items-baseline justify-between border-b border-ink-700 pb-2">
            <h2 className="text-[15px] font-semibold tracking-tight text-paper-50">
              Now showing in {LOCATION.city}
            </h2>
            <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-slate-500">
              {rest.length} films
            </span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {rest.map((movie) => (
              <Link
                key={movie.id}
                href={`/movie/${movie.id}`}
                className="group overflow-hidden rounded-lg border border-ink-700 bg-ink-800 transition-colors duration-100 hover:border-ink-500"
              >
                <Poster
                  movie={movie}
                  showTitle={false}
                  className="h-48 w-full sm:h-56"
                />
                <div className="p-2.5">
                  <p className="truncate text-[13px] font-medium text-paper-50">
                    {movie.title}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-slate-500">
                    {movie.genres.slice(0, 2).join(" · ")}
                  </p>
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <Rating value={movie.rating} />
                    <span className="font-mono text-[10px] text-slate-500">
                      {movie.certification}
                    </span>
                  </div>
                  <p className="mt-1.5 truncate font-mono text-[9px] uppercase tracking-[0.08em] text-slate-500">
                    {movie.languages.slice(0, 3).join(" · ")}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      </div>

      <Footer />
    </main>
  );
}
