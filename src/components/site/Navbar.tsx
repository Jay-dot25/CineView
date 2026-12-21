"use client";

import Link from "next/link";
import AccountBar from "@/components/account/AccountBar";
import { usePathname } from "next/navigation";
import { LOCATION } from "@/data/vijayawadaData";
import { PinIcon, SearchIcon } from "@/components/ui/icons";

/** Sticky top bar: wordmark, locked location, search, tabs. Opaque, no blur. */
export default function Navbar() {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-40 border-b border-ink-700 bg-ink-900">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-3 sm:h-16 sm:gap-4 sm:px-5">
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2"
          aria-label="CineView home"
        >
          <span className="grid h-7 w-7 place-items-center rounded-sm border border-crimson-600 bg-crimson-700 font-mono text-[13px] font-semibold text-paper-50">
            C
          </span>
          <span className="hidden text-[15px] font-semibold tracking-tight text-paper-50 sm:block">
            CineView
          </span>
        </Link>

        {/* Location is fixed for this catalogue. */}
        <div
          className="flex min-w-0 items-center gap-1.5 border-l border-ink-700 pl-2 sm:pl-3"
          title="City is fixed for this catalogue"
        >
          <PinIcon size={14} className="shrink-0 text-slate-500" />
          <span className="min-w-0">
            <span className="block truncate text-[12px] font-medium leading-tight text-paper-100">
              {LOCATION.city}
            </span>
            <span className="block truncate font-mono text-[9px] uppercase tracking-[0.1em] leading-tight text-slate-500">
              {LOCATION.state}
            </span>
          </span>
        </div>

        <label className="ml-auto flex min-w-0 flex-1 items-center gap-2 border border-ink-600 px-2.5 py-1.5 focus-within:border-ink-500 sm:max-w-xs">
          <SearchIcon size={14} className="shrink-0 text-slate-500" />
          <input
            placeholder="Search films, theatres"
            className="w-full min-w-0 bg-transparent text-[12px] text-paper-100 outline-none placeholder:text-slate-500"
            aria-label="Search films and theatres"
          />
        </label>

        <Link href="/auditoriums" className="shrink-0 text-[11px] text-paper-100 hover:underline">Hall demos</Link>
        <Link href="/studio" aria-current={pathname === "/studio" ? "page" : undefined} className="shrink-0 rounded border border-amber-400/40 px-2 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-400/10">Studio</Link>
        <AccountBar />
        <nav className="hidden items-center gap-1 sm:flex">
          <Link
            href="/"
            aria-current={pathname === "/" ? "page" : undefined}
            className={`px-2.5 py-1.5 text-[12px] font-medium transition-colors duration-100 ${
              pathname === "/"
                ? "border-b-2 border-crimson-500 text-paper-50"
                : "border-b-2 border-transparent text-slate-400 hover:text-paper-50"
            }`}
          >
            Films
          </Link>
        </nav>
      </div>
    </header>
  );
}
