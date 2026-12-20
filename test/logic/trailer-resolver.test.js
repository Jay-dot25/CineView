/**
 * ---------------------------------------------------------------------------
 * Trailer resolver — title cleaning, TMDB client, candidate selection
 * ---------------------------------------------------------------------------
 * The 3D screen plays the movie-matched trailer for whatever title the
 * booking page hands us. These checks pin the pure pipeline:
 *
 *   - parseMovieQuery cleans BMS/District titles (format + certification
 *     noise, language tags, event codes in the source URL);
 *   - the TMDB client targets https://api.tmdb.org/3 (the ISP-safe host)
 *     and handles both v3 query keys and v4 Bearer tokens;
 *   - the local registry pins win without spending a single fetch;
 *   - candidate selection prefers official Trailers over Clips/Featurettes
 *     and honors the spoken language;
 *   - YouTube URL/id extraction for the manual override;
 *   - offline (every network path dead) still returns the default reel.
 * ---------------------------------------------------------------------------
 */
const { compileTs } = require("./ts-harness");

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log("  ok   " + name);
  } else {
    fail++;
    console.log(
      "  FAIL " + name + (extra !== undefined ? "  :: " + JSON.stringify(extra) : "")
    );
  }
}

const files = ["src/config/trailerRegistry.ts", "src/utils/trailerResolver.ts"];

let harness = null;
try {
  harness = compileTs(files);
  check("the trailer modules compile", true);
} catch (e) {
  check("the trailer modules compile", false, String(e.message).slice(0, 400));
}

async function runChecks() {
  try {
    const resolver = harness.load("utils/trailerResolver.js");
    const registryMod = harness.load("config/trailerRegistry.js");
    const {
      parseMovieQuery,
      extractEventCode,
      trailerCacheKey,
      lookupRegistry,
      tmdbConfig,
      pickBestMovie,
      pickBestVideo,
      pickBestYouTube,
      extractYouTubeId,
      resolveTrailer,
      DEFAULT_TRAILER_URL,
      TMDB_BASE_URL,
    } = resolver;
    const { normalizeTrailerKey } = registryMod;

    /* ================= title & metadata cleaning ===================== */

    const avengers = parseMovieQuery(
      "Avengers: Doomsday (3D)(Telugu)",
      "https://in.bookmyshow.com/movies/avengers-doomsday/ET00526400"
    );
    check(
      "BMS title: format + language tags stripped, event code kept",
      avengers.searchTitle === "Avengers: Doomsday" &&
        avengers.language === "Telugu" &&
        avengers.eventCode === "ET00526400",
      avengers
    );

    const kalki = parseMovieQuery("Kalki 2898 AD (IMAX 3D)");
    check(
      "IMAX 3D tag stripped, no language",
      kalki.searchTitle === "Kalki 2898 AD" &&
        kalki.language === null &&
        kalki.eventCode === null,
      kalki
    );

    const pushpa = parseMovieQuery("Pushpa 2: The Rule - Hindi (2D)");
    check(
      "dash language + 2D tag stripped",
      pushpa.searchTitle === "Pushpa 2: The Rule" && pushpa.language === "Hindi",
      pushpa
    );

    const salaar = parseMovieQuery("Salaar (UA13+)(Dolby Atmos)(A)");
    check(
      "certification and Atmos noise stripped",
      salaar.searchTitle === "Salaar",
      salaar
    );

    check(
      "event code from a query parameter",
      extractEventCode("https://in.bookmyshow.com/x?eventCode=ET00526400&ref=") ===
        "ET00526400"
    );
    check("no URL, no event code", extractEventCode(undefined) === null);

    /* ================= cache key normalization ====================== */

    const keyByCode = trailerCacheKey(
      "Anything (2D)",
      "https://in.bookmyshow.com/movies/anything/ET00526400"
    );
    check("cache key prefers the event code", keyByCode === "ET00526400", keyByCode);

    const keyA = trailerCacheKey("Pushpa 2: The Rule - Hindi (2D)");
    const keyB = trailerCacheKey("  pushpa 2: THE rule ", undefined);
    // keyB has no language tag, so it must differ from the Hindi key…
    check(
      "cache key is title+language normalized",
      keyA === "pushpa 2: the rule|hindi" && keyB === "pushpa 2: the rule|",
      [keyA, keyB]
    );
    check(
      "normalization collapses case and spacing",
      normalizeTrailerKey("  Kalki   2898 AD ", "TELUGU") === "kalki 2898 ad|telugu"
    );

    /* ================= TMDB client configuration ==================== */

    const v3 = tmdbConfig("v3-key-123");
    check(
      "TMDB v3: ISP-safe base URL + api_key query",
      v3.baseUrl === "https://api.tmdb.org/3" &&
        TMDB_BASE_URL === "https://api.tmdb.org/3" &&
        v3.authQuery.includes("api_key=v3-key-123") &&
        Object.keys(v3.headers).length === 0,
      v3
    );

    const v4token = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc";
    const v4 = tmdbConfig(v4token);
    check(
      "TMDB v4: same base URL, Bearer header, no query key",
      v4.baseUrl === "https://api.tmdb.org/3" &&
        v4.headers.Authorization === `Bearer ${v4token}` &&
        v4.authQuery === "",
      v4
    );

    /* ================= registry pins ================================= */

    const customRegistry = {
      ET00526400: { kind: "mp4", id: "/pins/doomsday.mp4" },
      [normalizeTrailerKey("Kalki 2898 AD", null)]: {
        kind: "youtube",
        id: "kalkiPinId123",
      },
    };

    const pinByCode = lookupRegistry(
      parseMovieQuery("Avengers: Doomsday (3D)", "https://x/ET00526400"),
      customRegistry
    );
    check(
      "registry matches by event code",
      pinByCode && pinByCode.kind === "mp4" && pinByCode.id === "/pins/doomsday.mp4",
      pinByCode
    );

    const pinByTitle = lookupRegistry(
      parseMovieQuery("Kalki 2898 AD (IMAX 3D)"),
      customRegistry
    );
    check(
      "registry matches by normalized title",
      pinByTitle && pinByTitle.kind === "youtube" && pinByTitle.id === "kalkiPinId123",
      pinByTitle
    );

    check(
      "registry miss returns null",
      lookupRegistry(parseMovieQuery("Unknown Movie (2D)"), customRegistry) === null
    );

    /* ================= candidate selection ========================== */

    const bestMovie = pickBestMovie(
      [
        { id: 1, title: "Avengers: Doomsday", release_date: "2026-12-18", popularity: 12 },
        {
          id: 2,
          title: "Doomsday Chronicles",
          release_date: "2026-01-01",
          popularity: 99999,
        },
      ],
      "Avengers: Doomsday"
    );
    check(
      "TMDB movie pick: exact title beats a popular near-miss",
      bestMovie && bestMovie.id === 1,
      bestMovie
    );

    const trailerOverClip = pickBestVideo(
      [
        { key: "clip0000001", site: "YouTube", type: "Clip", official: true, name: "BTS" },
        { key: "feat0000001", site: "YouTube", type: "Featurette", official: true },
        { key: "trailer0001", site: "YouTube", type: "Trailer", official: true, name: "Trailer" },
        { key: "vimeo00001", site: "Vimeo", type: "Trailer", official: true },
      ],
      null
    );
    check(
      "video pick: official YouTube Trailer beats Clip/Featurette",
      trailerOverClip && trailerOverClip.key === "trailer0001",
      trailerOverClip
    );

    const teluguTrailer = pickBestVideo(
      [
        {
          key: "enTrailer001",
          site: "YouTube",
          type: "Trailer",
          official: true,
          language: "en",
          name: "Official Trailer",
        },
        {
          key: "teTrailer001",
          site: "YouTube",
          type: "Trailer",
          official: true,
          language: "te",
          name: "Official Trailer",
        },
      ],
      "Telugu"
    );
    check(
      "video pick: language-matched trailer wins for Telugu",
      teluguTrailer && teluguTrailer.key === "teTrailer001",
      teluguTrailer
    );

    const teaserFallback = pickBestVideo(
      [
        { key: "teaser00001", site: "YouTube", type: "Teaser", official: false },
        { key: "clip0000002", site: "YouTube", type: "Clip", official: false },
      ],
      null
    );
    check(
      "video pick: falls back to a Teaser over a Clip",
      teaserFallback && teaserFallback.key === "teaser00001",
      teaserFallback
    );

    const ytPick = pickBestYouTube(
      [
        { id: { videoId: "fanUpload0001" }, snippet: { title: "movie scene", channelTitle: "fan" } },
        {
          id: { videoId: "official0001" },
          snippet: {
            title: "Pushpa 2 The Rule - Official Trailer",
            channelTitle: "Mythri Movie Makers",
          },
        },
      ],
      "Pushpa 2 The Rule"
    );
    check(
      "YouTube search pick: Official Trailer from the studio channel",
      ytPick && ytPick.id.videoId === "official0001",
      ytPick
    );

    /* ================= YouTube URL/ID extraction ===================== */

    const idCases = [
      ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
      ["https://youtu.be/dQw4w9WgXcQ?t=42", "dQw4w9WgXcQ"],
      ["www.youtube.com/shorts/AbCdEfGhIjK", "AbCdEfGhIjK"],
      ["https://www.youtube.com/embed/AbCdEfGhIjK?autoplay=1", "AbCdEfGhIjK"],
      ["dQw4w9WgXcQ", "dQw4w9WgXcQ"],
      ["https://example.com/watch?v=notyoutube", null],
      ["", null],
      ["definitely not a url", null],
    ];
    let idOk = true;
    let idBad = null;
    for (const [input, want] of idCases) {
      const got = extractYouTubeId(input);
      if (got !== want) {
        idOk = false;
        idBad = [input, want, got];
        break;
      }
    }
    check("YouTube URL/id extraction covers watch/shorts/embed/bare", idOk, idBad);

    /* ================= full pipeline ================================= */

    function mockFetch(routes) {
      const calls = [];
      const fn = async (url, init) => {
        const u = String(url);
        calls.push({ url: u, init });
        const r = routes.find((x) => u.includes(x.match));
        if (!r) return { ok: false, status: 404, json: async () => ({}) };
        return { ok: true, status: 200, json: async () => r.data };
      };
      fn.calls = calls;
      return fn;
    }

    const offline = async () => {
      throw new Error("offline");
    };

    // Registry pin short-circuits every network path.
    let registryFetches = 0;
    const pinned = await resolveTrailer(
      "Avengers: Doomsday (3D)(Telugu)",
      "https://in.bookmyshow.com/movies/avengers-doomsday/ET00526400",
      {
        registry: customRegistry,
        env: { TMDB_API_KEY: "should-never-be-used", YOUTUBE_API_KEY: "also-no" },
        fetchImpl: async () => {
          registryFetches += 1;
          throw new Error("network must not run");
        },
      }
    );
    check(
      "resolve: registry pin wins without any fetch",
      pinned.kind === "mp4" &&
        pinned.url === "/pins/doomsday.mp4" &&
        pinned.source === "registry" &&
        registryFetches === 0,
      pinned
    );

    // Full TMDB flow against the ISP-safe host.
    const tmdbFetch = mockFetch([
      {
        match: "api.tmdb.org/3/search/movie",
        data: {
          results: [
            { id: 71467, title: "Pushpa 2: The Rule", release_date: "2024-12-05", popularity: 900 },
            { id: 42, title: "Rule Book", release_date: "2019-05-01", popularity: 70000 },
          ],
        },
      },
      {
        match: "/movie/71467/videos",
        data: {
          results: [
            { key: "clip0000009", site: "YouTube", type: "Clip", official: true },
            {
              key: "teTrailer009",
              site: "YouTube",
              type: "Trailer",
              official: true,
              language: "te",
              name: "Official Trailer",
            },
          ],
        },
      },
    ]);
    const fromTmdb = await resolveTrailer("Pushpa 2: The Rule - Hindi (2D)", undefined, {
      env: { TMDB_API_KEY: "v3-key-123" },
      fetchImpl: tmdbFetch,
      registry: {},
    });
    const searchCall = tmdbFetch.calls[0];
    check(
      "resolve: TMDB search hits https://api.tmdb.org/3 with the v3 key",
      searchCall.url.startsWith("https://api.tmdb.org/3/search/movie?") &&
        searchCall.url.includes("api_key=v3-key-123") &&
        searchCall.url.includes("query=Pushpa%202%3A%20The%20Rule"),
      searchCall.url
    );
    check(
      "resolve: TMDB videos fetched on the same host",
      tmdbFetch.calls[1].url.startsWith("https://api.tmdb.org/3/movie/71467/videos"),
      tmdbFetch.calls.map((c) => c.url)
    );
    check(
      "resolve: official language-matched trailer returned as tmdb youtube",
      fromTmdb.kind === "youtube" &&
        fromTmdb.videoId === "teTrailer009" &&
        fromTmdb.source === "tmdb",
      fromTmdb
    );

    // v4 token travels as a Bearer header, never in the query string.
    const v4Fetch = mockFetch([
      {
        match: "api.tmdb.org/3/search/movie",
        data: { results: [{ id: 7, title: "Devara", release_date: "2024-09-27", popularity: 500 }] },
      },
      {
        match: "/movie/7/videos",
        data: {
          results: [
            { key: "enTrailer007", site: "YouTube", type: "Trailer", official: true, language: "en" },
          ],
        },
      },
    ]);
    await resolveTrailer("Devara", undefined, {
      env: { TMDB_API_KEY: "eyJhbGciOiJIUzI1NiJ9.token" },
      fetchImpl: v4Fetch,
      registry: {},
    });
    const v4Call = v4Fetch.calls[0];
    check(
      "resolve: v4 token sent as Authorization: Bearer, not api_key",
      v4Call.init.headers.Authorization === "Bearer eyJhbGciOiJIUzI1NiJ9.token" &&
        !v4Call.url.includes("api_key="),
      { url: v4Call.url, headers: v4Call.init.headers }
    );

    // TMDB with no usable match falls through to the YouTube Data API.
    const ytFlow = mockFetch([
      { match: "api.tmdb.org/3/search/movie", data: { results: [] } },
      {
        match: "googleapis.com/youtube/v3/search",
        data: {
          items: [
            { id: { videoId: "ytFallback1" }, snippet: { title: "Trailer", channelTitle: "Studio" } },
          ],
        },
      },
    ]);
    const fromYoutube = await resolveTrailer("Salaar 2", undefined, {
      env: { TMDB_API_KEY: "v3-key-123", YOUTUBE_API_KEY: "yt-key-456" },
      fetchImpl: ytFlow,
      registry: {},
    });
    const ytCall = ytFlow.calls.find((c) => c.url.includes("googleapis.com"));
    check(
      "resolve: YouTube Data API used when TMDB finds nothing",
      !!ytCall &&
        ytCall.url.startsWith("https://www.googleapis.com/youtube/v3/search?") &&
        ytCall.url.includes("type=video") &&
        ytCall.url.includes("videoEmbeddable=true") &&
        ytCall.url.includes("maxResults=5") &&
        ytCall.url.includes("official%20trailer"),
      ytCall && ytCall.url
    );
    check(
      "resolve: youtube result carries source=youtube",
      fromYoutube.kind === "youtube" &&
        fromYoutube.videoId === "ytFallback1" &&
        fromYoutube.source === "youtube",
      fromYoutube
    );

    // Every network path dead, no keys: the screen still gets a playable mp4.
    const offlineResult = await resolveTrailer("Some Indie Film (2D)", undefined, {
      env: {},
      fetchImpl: offline,
      registry: {},
    });
    check(
      "resolve: offline fallback is the default local reel",
      offlineResult.kind === "mp4" &&
        offlineResult.url === DEFAULT_TRAILER_URL &&
        offlineResult.url === "/trailer.mp4" &&
        offlineResult.source === "fallback",
      offlineResult
    );

    // Registry lookup through the default (empty) registry is a clean miss.
    check(
      "default registry starts empty",
      Object.keys(registryMod.TRAILER_REGISTRY).length === 0
    );
  } finally {
    harness.cleanup();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

if (harness) {
  runChecks().catch((e) => {
    console.log(String((e && e.stack) || e));
    process.exit(1);
  });
} else {
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(1);
}
