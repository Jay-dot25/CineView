import Link from "next/link";
import { notFound } from "next/navigation";
import Navbar from "@/components/site/Navbar";
import Footer from "@/components/site/Footer";
import Poster from "@/components/site/Poster";
import ShowtimeList from "@/components/site/ShowtimeList";
import { ChevronLeftIcon, ClockIcon } from "@/components/ui/icons";
import { MOVIES, getMovie, DATE_TABS, THEATRES } from "@/data/vijayawadaData";
import type { Metadata } from "next";

export function generateStaticParams() {
  return MOVIES.map((m) => ({ id: m.id }));
}

export function generateMetadata({
  params,
}: {
  params: { id: string };
}): Metadata {
  const movie = getMovie(params.id);
  if (!movie) return { title: "Film not found" };
  return {
    title: `${movie.title} showtimes in Vijayawada`,
    description: `${movie.title} (${movie.certification}) at Capital Cinemas, INOX LEPL Icon and Cinepolis PVP Square. Pick a seat in 3D before you book.`,
  };
}

export default function MoviePage({ params }: { params: { id: string } }) {
  const movie = getMovie(params.id);
  if (!movie) notFound();

  return (
    <main className="min-h-screen bg-ink-950 pb-10">
      <Navbar />

      {/* ---------------- Movie header ---------------- */}
      <section className="border-b border-ink-700 bg-ink-900">
        <div className="mx-auto flex max-w-6xl gap-4 px-3 py-4 sm:gap-5 sm:px-5 sm:py-6">
          <Poster
            movie={movie}
            showTitle={false}
            className="hidden h-40 w-28 shrink-0 rounded-md border border-ink-600 sm:block"
          />
          <div className="min-w-0">
            <Link
              href="/"
              className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.1em] text-slate-500 transition-colors duration-100 hover:text-paper-100"
            >
              <ChevronLeftIcon size={12} />
              All films
            </Link>

            <h1 className="mt-1.5 text-[22px] font-semibold leading-tight tracking-tight text-paper-50 sm:text-[26px]">
              {movie.title}
            </h1>

            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-slate-400">
              <span className="inline-flex items-center border border-ink-600 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-paper-100">
                {movie.rating.toFixed(1)}
                <span className="ml-0.5 text-slate-500">/10</span>
              </span>
              <span className="border border-ink-600 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                {movie.certification}
              </span>
              <span>{movie.genres.join(" · ")}</span>
              <span className="inline-flex items-center gap-1 text-slate-500">
                <ClockIcon size={12} />
                {Math.floor(movie.durationMins / 60)}h{" "}
                {movie.durationMins % 60}m
              </span>
              <span className="font-mono text-[10px] text-slate-500">
                {movie.languages.join(" · ")}
              </span>
            </div>

            <p className="mt-2 max-w-2xl text-[12px] leading-relaxed text-slate-400">
              {movie.synopsis}
            </p>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-6xl px-3 sm:px-5">
        <ShowtimeList
          movieId={movie.id}
          dates={DATE_TABS}
          theatres={THEATRES.map((t) => ({
            id: t.id,
            name: t.name,
            area: t.area,
            distanceKm: t.distanceKm,
            amenities: t.amenities,
          }))}
        />
      </div>

      <Footer />
    </main>
  );
}
