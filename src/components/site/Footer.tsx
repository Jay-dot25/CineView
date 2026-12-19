import Link from "next/link";

/** Site footer. Present on every public page so `/terms` and `/privacy` are reachable. */
export default function Footer() {
  return (
    <footer className="mt-14 border-t border-ink-700 bg-ink-900">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div>
          <p className="text-[12px] font-medium text-paper-100">CineView</p>
          <p className="mt-0.5 max-w-md text-[11px] leading-relaxed text-slate-500">
            Seat maps and 3D auditoriums for Vijayawada cinemas. Built as a
            portfolio project; no real payments are processed.
          </p>
        </div>
        <nav aria-label="Legal">
          <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px]">
            <li>
              <Link
                href="/terms"
                className="text-slate-400 transition-colors duration-100 hover:text-paper-50"
              >
                Terms
              </Link>
            </li>
            <li>
              <Link
                href="/privacy"
                className="text-slate-400 transition-colors duration-100 hover:text-paper-50"
              >
                Privacy
              </Link>
            </li>
            <li>
              <a
                href="https://github.com/jai9315/CineView"
                target="_blank"
                rel="noreferrer noopener"
                className="text-slate-400 transition-colors duration-100 hover:text-paper-50"
              >
                Source
              </a>
            </li>
          </ul>
        </nav>
      </div>
    </footer>
  );
}
