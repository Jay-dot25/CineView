import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "@/components/site/Navbar";
import Footer from "@/components/site/Footer";
import { ChevronLeftIcon } from "@/components/ui/icons";

export const metadata: Metadata = {
  title: "Terms of use",
  description:
    "How the CineView seat-map demo works, what it does not do, and the limits of the data it shows.",
};

const SECTIONS: { heading: string; body: string[] }[] = [
  {
    heading: "What this is",
    body: [
      "CineView is a portfolio project that builds a three-dimensional model of a cinema auditorium from its two-dimensional seat map. It exists to demonstrate geometry reconstruction, camera design and seat-quality scoring.",
      "It is not a ticketing service. No payment is taken, no card details are collected, and no booking is sent to any cinema operator.",
    ],
  },
  {
    heading: "Data",
    body: [
      "The catalogue covers three Vijayawada venues with a small set of films and showtimes. Occupancy figures are generated deterministically from the showtime identifier so the seat maps behave consistently between visits and between browser tabs.",
      "Screen dimensions, seat pitches and tier prices are plausible values for Indian multiplexes, not measurements of any specific venue. They are labelled as such wherever they appear.",
    ],
  },
  {
    heading: "The browser extension",
    body: [
      "The optional Chrome extension reads the seat map of the booking page you are already on and mirrors it into the 3D viewer. It reads the page only while that page is open, and only when you press its button.",
      "The extension does not open anything on its own, does not modify the booking page unless you click a seat in the 3D view, and does not transmit page content anywhere.",
    ],
  },
  {
    heading: "Availability and changes",
    body: [
      "The demo can change or be withdrawn at any time. Interfaces, URLs and the extension may change without notice.",
      "Seat selections are held in your browser session only. Reloading a page clears them.",
    ],
  },
  {
    heading: "No warranty",
    body: [
      "The software is provided as is, without warranty of any kind. It is not a source of truth about seat availability at any real cinema.",
      "Do not rely on it when making a real purchase decision. Always confirm availability on the operator's own booking page.",
    ],
  },
];

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-ink-950">
      <Navbar />

      <div className="mx-auto max-w-2xl px-4 py-8 sm:px-5 sm:py-12">
        <Link
          href="/"
          className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.1em] text-slate-500 transition-colors duration-100 hover:text-paper-100"
        >
          <ChevronLeftIcon size={12} />
          Films
        </Link>

        <h1 className="mt-3 text-[26px] font-semibold tracking-tight text-paper-50">
          Terms of use
        </h1>
        <p className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-slate-500">
          Last updated 11 December 2026
        </p>

        <div className="mt-7 space-y-7">
          {SECTIONS.map((s, i) => (
            <section key={s.heading}>
              <div className="flex items-baseline gap-2 border-b border-ink-700 pb-1.5">
                <span className="font-mono text-[10px] tabular-nums text-slate-600">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <h2 className="text-[14px] font-semibold text-paper-50">
                  {s.heading}
                </h2>
              </div>
              <div className="mt-2.5 space-y-2.5">
                {s.body.map((p) => (
                  <p
                    key={p.slice(0, 24)}
                    className="text-[12.5px] leading-relaxed text-slate-400"
                  >
                    {p}
                  </p>
                ))}
              </div>
            </section>
          ))}
        </div>

        <p className="mt-9 border-t border-ink-700 pt-4 text-[11px] text-slate-500">
          Questions about this document: see the{" "}
          <Link
            href="/privacy"
            className="text-crimson-300 underline-offset-2 hover:underline"
          >
            privacy notice
          </Link>
          .
        </p>
      </div>

      <Footer />
    </main>
  );
}
