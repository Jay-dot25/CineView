import {
  TRAILER_REGISTRY,
  normalizeTrailerKey,
  type TrailerPin,
  type TrailerRegistry,
} from "@/config/trailerRegistry";

/**
 * ---------------------------------------------------------------------------
 * Movie-matched trailer resolution (pure, dependency-injectable)
 * ---------------------------------------------------------------------------
 * `parseMovieQuery` cleans the title a booking page hands us — BMS event
 * codes live in the URL, languages arrive in parentheses or after a dash,
 * and format/certification tags are noise — so the lookup keys are stable.
 *
 * `resolveTrailer` walks the resolution order with an injectable fetch and
 * env, so the whole pipeline (registry → TMDB → YouTube Data API → local
 * fallback) is unit-testable offline. The API route is a thin wrapper that
 * adds the TTL cache on top.
 * ---------------------------------------------------------------------------
 */

/* ------------------------------------------------------------------ */
/* Title & metadata cleaning                                           */
/* ------------------------------------------------------------------ */

export interface ParsedMovieQuery {
  /** Clean title to send to TMDB / YouTube (noise tags stripped). */
  searchTitle: string;
  /** Detected spoken-language tag, canonical casing (e.g. "Telugu"). */
  language: string | null;
  /** BMS event code harvested from the source URL (e.g. "ET00526400"). */
  eventCode: string | null;
}

export const MOVIE_LANGUAGES = [
  "Telugu",
  "Hindi",
  "Tamil",
  "Malayalam",
  "Kannada",
  "English",
] as const;

/** Format / certification tags that carry no search value. */
const NOISE_TAG =
  /^(?:\d{1,3}D|IMAX(?:\s*3D)?|4DX|Dolby\s*Atmos|Dolby\s*Vision|D-BOX|U\/A|UA?\d*\+?|[ASU]|2K|4K|HFR|Recliner)$/i;

function canonicalLanguage(token: string): string | null {
  const t = token.trim().toLowerCase();
  return MOVIE_LANGUAGES.find((l) => l.toLowerCase() === t) ?? null;
}

/**
 * Extract the BMS event code (e.g. `ET00526400`) from a source URL — it
 * appears as a path segment (`/movies/pushpa-2/ET00526400`) or a query
 * parameter (`?eventCode=ET00526400`), so a plain word match covers both.
 */
export function extractEventCode(sourceUrl?: string): string | null {
  if (!sourceUrl) return null;
  const m = sourceUrl.match(/\bET\d{6,}\b/);
  return m ? m[0] : null;
}

/**
 * Clean a raw booking-page title into a search query.
 *
 *   "Avengers: Doomsday (3D)(Telugu)"  → { searchTitle: "Avengers: Doomsday",
 *                                          language: "Telugu" }
 *   "Kalki 2898 AD (IMAX 3D)"          → { searchTitle: "Kalki 2898 AD" }
 *   "Pushpa 2: The Rule - Hindi (2D)"  → { searchTitle: "Pushpa 2: The Rule",
 *                                          language: "Hindi" }
 *
 * Language tags are recognised in parentheses or after a dash; every
 * format/certification tag in parentheses is stripped in a loop so
 * compounds like `(2D)(Telugu)` unwind cleanly.
 */
export function parseMovieQuery(rawTitle: string, sourceUrl?: string): ParsedMovieQuery {
  const eventCode = extractEventCode(sourceUrl);
  let title = (rawTitle ?? "").trim();

  // --- language: paren form first, then dash form, then bare detect ---
  let language: string | null = null;
  const langAlt = MOVIE_LANGUAGES.join("|");
  const parenLang = new RegExp(`\\(\\s*(${langAlt})\\s*\\)`, "i");
  const dashLang = new RegExp(`\\s*[-–—]\\s*(${langAlt})\\b`, "i");

  const pm = title.match(parenLang);
  const dm = title.match(dashLang);
  if (pm) {
    language = canonicalLanguage(pm[1]);
    title = title.replace(parenLang, " ");
  } else if (dm) {
    language = canonicalLanguage(dm[1]);
    title = title.replace(dashLang, " ");
  } else {
    const bare = title.match(new RegExp(`\\b(${langAlt})\\b`, "i"));
    if (bare) language = canonicalLanguage(bare[1]);
  }

  // --- format / certification noise, parenthesised, until stable ---
  let prev = "";
  while (prev !== title) {
    prev = title;
    title = title.replace(/\(([^()]*)\)/g, (full, inner: string) =>
      NOISE_TAG.test(inner.trim()) ? " " : full
    );
  }

  // Collapse the wreckage: stray spaces, dangling separators, empty shells.
  title = title
    .replace(/\s+/g, " ")
    .replace(/^[\s([{–—:-]+/, "")
    .replace(/[\s)\]}–—:,]+$/, "")
    .trim();

  return { searchTitle: title, language, eventCode };
}

/* ------------------------------------------------------------------ */
/* Registry keying                                                     */
/* ------------------------------------------------------------------ */

/**
 * Cache / registry key: the BMS event code when we have one (it is stable
 * across title spellings), otherwise the normalized `searchTitle + language`.
 */
export function trailerCacheKey(rawTitle: string, sourceUrl?: string): string {
  const parsed = parseMovieQuery(rawTitle, sourceUrl);
  if (parsed.eventCode) return parsed.eventCode.toUpperCase();
  return normalizeTrailerKey(parsed.searchTitle, parsed.language);
}

/** Look a parsed query up in the local pin registry (event code first). */
export function lookupRegistry(
  parsed: ParsedMovieQuery,
  registry: TrailerRegistry = TRAILER_REGISTRY
): TrailerPin | null {
  if (parsed.eventCode) {
    const byCode = registry[parsed.eventCode.toUpperCase()];
    if (byCode) return byCode;
  }
  const byTitle = registry[normalizeTrailerKey(parsed.searchTitle, parsed.language)];
  return byTitle ?? null;
}

/* ------------------------------------------------------------------ */
/* YouTube URL / ID extraction (manual override)                       */
/* ------------------------------------------------------------------ */

/**
 * Pull a video id out of anything the user might paste: a bare 11-char id,
 * a `youtu.be/…` short link, `watch?v=…`, `/shorts/…`, `/embed/…`,
 * `/live/…`, with or without a protocol and with extra query params.
 */
export function extractYouTubeId(input: string): string | null {
  const raw = (input ?? "").trim();
  if (!raw) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;

  let url: URL;
  try {
    url = new URL(raw.includes("://") ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  if (host === "youtu.be") {
    const id = url.pathname.slice(1).split("/")[0];
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  }
  if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
    const v = url.searchParams.get("v");
    if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
    const m = url.pathname.match(/\/(embed|shorts|live|v)\/([A-Za-z0-9_-]{11})/);
    if (m) return m[2];
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* TMDB client configuration                                           */
/* ------------------------------------------------------------------ */

export interface TmdbConfig {
  /**
   * `https://api.tmdb.org/3` — deliberately NOT `api.themoviedb.org`,
   * which several Indian ISPs resolve to nothing (DNS-blocked), so the
   * trailer lookup would silently time out on exactly the homes that use
   * BookMyShow the most.
   */
  baseUrl: string;
  headers: Record<string, string>;
  /** v3 keys travel as `?api_key=…`; v4 tokens use the Bearer header. */
  authQuery: string;
}

export const TMDB_BASE_URL = "https://api.tmdb.org/3";

export function tmdbConfig(apiKey: string): TmdbConfig {
  const key = (apiKey ?? "").trim();
  if (key.startsWith("eyJ")) {
    // TMDB v4 read access token (a JWT).
    return {
      baseUrl: TMDB_BASE_URL,
      headers: { Authorization: `Bearer ${key}` },
      authQuery: "",
    };
  }
  return {
    baseUrl: TMDB_BASE_URL,
    headers: {},
    authQuery: `api_key=${encodeURIComponent(key)}`,
  };
}

/* ------------------------------------------------------------------ */
/* Candidate selection                                                 */
/* ------------------------------------------------------------------ */

function normalizeTitle(t: string): string {
  return t
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Title similarity in [0,1]: exact, containment, then token overlap. */
export function titleSimilarity(a: string, b: string): number {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.7;
  const ta = new Set(na.split(" "));
  const tb = new Set(nb.split(" "));
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter += 1;
  return (inter / Math.max(ta.size, tb.size)) * 0.5;
}

interface TmdbMovieResult {
  id: number;
  title?: string;
  original_title?: string;
  release_date?: string;
  popularity?: number;
  vote_count?: number;
}

/**
 * Pick the search result that is actually the movie: title similarity
 * dominates, recent releases and popular entries break near-ties.
 */
export function pickBestMovie(
  results: TmdbMovieResult[],
  searchTitle: string
): TmdbMovieResult | null {
  let best: TmdbMovieResult | null = null;
  let bestScore = -Infinity;
  for (const r of results ?? []) {
    const sim = Math.max(
      titleSimilarity(r.title ?? "", searchTitle),
      titleSimilarity(r.original_title ?? "", searchTitle)
    );
    if (sim < 0.45) continue;
    const year = Number((r.release_date ?? "").slice(0, 4));
    const recency = Number.isFinite(year) ? Math.min(10, Math.max(0, year - 2015)) : 0;
    const popularity = Math.min(5, Math.log10(1 + (r.popularity ?? 0)));
    const score = sim * 100 + recency + popularity;
    if (score > bestScore) {
      bestScore = score;
      best = r;
    }
  }
  return best;
}

interface TmdbVideoResult {
  key: string;
  site?: string;
  type?: string;
  official?: boolean;
  language?: string;
  name?: string;
}

const LANG_TO_CODE: Record<string, string> = {
  Telugu: "te",
  Hindi: "hi",
  Tamil: "ta",
  Malayalam: "ml",
  Kannada: "kn",
  English: "en",
};

/**
 * Score TMDB video candidates: YouTube only, official trailers first,
 * then language-matched trailers, then teasers — clips and featurettes
 * rank below every kind of trailer.
 */
export function pickBestVideo(
  videos: TmdbVideoResult[],
  language: string | null
): TmdbVideoResult | null {
  const want = language ? LANG_TO_CODE[language] : null;
  let best: TmdbVideoResult | null = null;
  let bestScore = -Infinity;
  for (const v of videos ?? []) {
    if (v.site !== "YouTube" || !v.key) continue;
    let score = 0;
    if (v.type === "Trailer") score += 40;
    else if (v.type === "Teaser") score += 18;
    else score += 5; // Clip / Featurette
    if (v.official) score += 25;
    if (want && (v.language ?? "").toLowerCase() === want) score += 30;
    const name = (v.name ?? "").toLowerCase();
    if (/official\s+trailer/.test(name)) score += 12;
    else if (/trailer/.test(name)) score += 6;
    if (score > bestScore) {
      bestScore = score;
      best = v;
    }
  }
  return best;
}

interface YoutubeSearchItem {
  id?: { videoId?: string };
  snippet?: { title?: string; channelTitle?: string };
}

/** Prefer "Official Trailer" titles from official-looking channels. */
export function pickBestYouTube(
  items: YoutubeSearchItem[],
  searchTitle: string
): YoutubeSearchItem | null {
  let best: YoutubeSearchItem | null = null;
  let bestScore = -Infinity;
  for (const it of items ?? []) {
    if (!it.id?.videoId) continue;
    const title = (it.snippet?.title ?? "").toLowerCase();
    const channel = (it.snippet?.channelTitle ?? "").toLowerCase();
    let score = 0;
    if (title.includes("official trailer")) score += 40;
    else if (title.includes("trailer")) score += 25;
    else if (title.includes("teaser")) score += 10;
    if (channel.includes("official")) score += 20;
    score += titleSimilarity(it.snippet?.title ?? "", searchTitle) * 15;
    if (score > bestScore) {
      bestScore = score;
      best = it;
    }
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Resolution pipeline                                                 */
/* ------------------------------------------------------------------ */

export interface TrailerResultMp4 {
  kind: "mp4";
  url: string;
  title: string;
  source: "registry" | "fallback";
}

export interface TrailerResultYoutube {
  kind: "youtube";
  videoId: string;
  title: string;
  source: "tmdb" | "youtube";
}

export type TrailerResult = TrailerResultMp4 | TrailerResultYoutube;

/** The screen's built-in default reel — always available, even offline. */
export const DEFAULT_TRAILER_URL = "/trailer.mp4";

export interface ResolveTrailerDeps {
  fetchImpl?: typeof fetch;
  env?: { TMDB_API_KEY?: string; YOUTUBE_API_KEY?: string };
  registry?: TrailerRegistry;
}

/**
 * Resolve the best trailer for a movie title.
 *
 * Order: local pin registry → TMDB (search + videos) → YouTube Data API →
 * the built-in default reel. Any thrown network error falls through to the
 * next step, so the screen keeps working with no keys, no network, or a
 * blocked CDN.
 */
export async function resolveTrailer(
  rawTitle: string,
  sourceUrl?: string,
  deps: ResolveTrailerDeps = {}
): Promise<TrailerResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  // Read server env through globalThis so this module also compiles in the
  // browser bundle (the store imports it for extractYouTubeId) and in the
  // node-type-less test harness.
  const g = globalThis as {
    process?: { env?: Record<string, string | undefined> };
  };
  const env = deps.env ?? g.process?.env ?? {};
  const registry = deps.registry ?? TRAILER_REGISTRY;
  const parsed = parseMovieQuery(rawTitle, sourceUrl);
  const title = parsed.searchTitle || (rawTitle ?? "").trim() || "CineView";

  // 1 — local override registry (pinned event codes / titles).
  const pin = lookupRegistry(parsed, registry);
  if (pin) {
    return pin.kind === "mp4"
      ? { kind: "mp4", url: pin.id, title, source: "registry" }
      : { kind: "youtube", videoId: pin.id, title, source: "youtube" };
  }

  // 2 — TMDB: search for the movie, then its videos.
  const tmdbKey = (env.TMDB_API_KEY ?? "").trim();
  if (tmdbKey) {
    try {
      const cfg = tmdbConfig(tmdbKey);
      const auth = cfg.authQuery ? `${cfg.authQuery}&` : "";
      const searchUrl = `${cfg.baseUrl}/search/movie?${auth}query=${encodeURIComponent(title)}&include_adult=false`;
      const res = await fetchImpl(searchUrl, { headers: cfg.headers });
      if (res.ok) {
        const data = (await res.json()) as { results?: TmdbMovieResult[] };
        const movie = pickBestMovie(data.results ?? [], title);
        if (movie) {
          const videosUrl = `${cfg.baseUrl}/movie/${movie.id}/videos${cfg.authQuery ? `?${cfg.authQuery}` : ""}`;
          const vres = await fetchImpl(videosUrl, { headers: cfg.headers });
          if (vres.ok) {
            const vdata = (await vres.json()) as { results?: TmdbVideoResult[] };
            const video = pickBestVideo(vdata.results ?? [], parsed.language);
            if (video) {
              return {
                kind: "youtube",
                videoId: video.key,
                title: movie.title ?? title,
                source: "tmdb",
              };
            }
          }
        }
      }
    } catch {
      // Network / DNS / quota — fall through to the next source.
    }
  }

  // 3 — YouTube Data API v3, when TMDB could not produce a video.
  const ytKey = (env.YOUTUBE_API_KEY ?? "").trim();
  if (ytKey) {
    try {
      const q = `${title}${parsed.language ? ` ${parsed.language}` : ""} official trailer`;
      const searchUrl =
        `https://www.googleapis.com/youtube/v3/search?part=snippet` +
        `&type=video&videoEmbeddable=true&maxResults=5` +
        `&q=${encodeURIComponent(q)}&key=${encodeURIComponent(ytKey)}`;
      const res = await fetchImpl(searchUrl);
      if (res.ok) {
        const data = (await res.json()) as { items?: YoutubeSearchItem[] };
        const item = pickBestYouTube(data.items ?? [], title);
        if (item?.id?.videoId) {
          return {
            kind: "youtube",
            videoId: item.id.videoId,
            title: item.snippet?.title ?? title,
            source: "youtube",
          };
        }
      }
    } catch {
      // fall through
    }
  }

  // 4 — the screen always works: built-in default reel.
  return { kind: "mp4", url: DEFAULT_TRAILER_URL, title, source: "fallback" };
}
