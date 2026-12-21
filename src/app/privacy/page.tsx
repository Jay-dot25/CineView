import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "@/components/site/Navbar";
import Footer from "@/components/site/Footer";
import { ChevronLeftIcon } from "@/components/ui/icons";

export const metadata: Metadata = {
  title: "Privacy",
  description:
    "What CineView stores in your browser, what the extension reads, and what never leaves your device.",
};

const FACTS: { label: string; value: string }[] = [
  { label: "Accounts", value: "None. There is no sign-in." },
  { label: "Cookies", value: "None are set by this site." },
  { label: "Analytics", value: "None. No third-party scripts load." },
  { label: "Payments", value: "None are collected or processed." },
  { label: "Fonts", value: "Self-hosted. No request reaches a font CDN." },
];

export default function PrivacyPage() {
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
          Privacy
        </h1>
        <p className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-slate-500">
          Last updated 11 December 2026
        </p>

        <dl className="mt-6 divide-y divide-ink-700 border-y border-ink-700">
          {FACTS.map((f) => (
            <div
              key={f.label}
              className="flex items-baseline justify-between gap-3 py-2"
            >
              <dt className="font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">
                {f.label}
              </dt>
              <dd className="text-right text-[12px] text-slate-300">
                {f.value}
              </dd>
            </div>
          ))}
        </dl>

        <section className="mt-7">
          <h2 className="border-b border-ink-700 pb-1.5 text-[14px] font-semibold text-paper-50">
            What stays on your device
          </h2>
          <div className="mt-2.5 space-y-2.5 text-[12.5px] leading-relaxed text-slate-400">
            <p>
              Your seat selection lives in memory for the length of the page
              session. Reloading clears it.
            </p>
            <p>
              If you install the browser extension, it keeps a cache of seat
              layouts you have already parsed, keyed by theatre and screen, in
              the extension&apos;s own local storage. The cache holds geometry only:
              row labels, column positions, aisles and tier bands. It never
              leaves your browser, and you can delete entries from the extension
              popup.
            </p>
          </div>
        </section>

        <section className="mt-7">
          <h2 className="border-b border-ink-700 pb-1.5 text-[14px] font-semibold text-paper-50">
            What the extension reads
          </h2>
          <div className="mt-2.5 space-y-2.5 text-[12.5px] leading-relaxed text-slate-400">
            <p>
              On a booking page that shows a seat layout, the extension reads
              the seat grid so it can rebuild that room in three dimensions. It
              reads the page only while that tab is open, and only after you
              press its button.
            </p>
            <p>
              Nothing is uploaded. When you select a seat in the 3D view, the
              extension clicks the matching seat control on the page you are
              already looking at, so both views agree. That is the only way it
              writes to a page.
            </p>
            <p>
              On other pages it injects nothing at all, and it never opens an
              overlay on its own.
            </p>
          </div>
        </section>

        <section className="mt-7">
          <h2 className="border-b border-ink-700 pb-1.5 text-[14px] font-semibold text-paper-50">
            Removing data
          </h2>
          <div className="mt-2.5 space-y-2.5 text-[12.5px] leading-relaxed text-slate-400">
            <p>
              Open the extension popup and use Clear saved screens to drop the
              layout cache. Uninstalling the extension removes everything the
              extension has stored.
            </p>
          </div>
        </section>

        <p className="mt-9 border-t border-ink-700 pt-4 text-[11px] text-slate-500">
          See also the{" "}
          <Link
            href="/terms"
            className="text-crimson-300 underline-offset-2 hover:underline"
          >
            terms of use
          </Link>
          .
        </p>
      </div>

      <Footer />
    </main>
  );
}
