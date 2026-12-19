import { buildGridLayout } from "@/config/theatreGeometry";
import type {
  AuditoriumGrid,
  Availability,
  BookingDate,
  GridAisleRow,
  GridCell,
  GridRowEntry,
  GridSeatRow,
  Movie,
  Showtime,
  Theatre,
} from "@/types";

/**
 * ---------------------------------------------------------------------------
 * CineView 3D: Vijayawada catalogue
 * ---------------------------------------------------------------------------
 * Movies, theatres and (most importantly) literal seat matrices for each
 * screen. The grids below are the single source of truth: the 2D booking map
 * and the 3D auditorium are both produced from them, so an asymmetric wing, a
 * cross-aisle or a booked seat looks identical in both views.
 *
 * Grid convention:
 *   • column 1 is house-left as printed on the map,
 *   • `cells[c]` is the seat in that column or `null` for a void column,
 *   • a `{ kind: "aisle" }` entry is a full-width walkway between rows.
 * ---------------------------------------------------------------------------
 */

/* ------------------------------------------------------------------ */
/* Movies                                                              */
/* ------------------------------------------------------------------ */

export const MOVIES: Movie[] = [
  {
    id: "avengers-doomsday",
    title: "Avengers: Doomsday",
    certification: "UA13+",
    genres: ["Action", "Adventure", "Sci-Fi"],
    durationMins: 168,
    languages: ["English", "Telugu", "Hindi"],
    formats: ["3D", "MS Infinity Vision 3D", "IMAX 3D"],
    rating: 8.9,
    synopsis:
      "The multiverse fractures one last time. Earth's mightiest heroes and their fractured variants must stand together against a threat that has already won elsewhere.",
    releaseLabel: "In cinemas now",
    poster: {
      from: "#1b2b4a",
      to: "#070d1a",
      accent: "#f0b429",
      motif: "A",
    },
    trailerUrl:
      "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
    featured: true,
  },
  {
    id: "kalki-2898-ad",
    title: "Kalki 2898 AD",
    certification: "UA16+",
    genres: ["Sci-Fi", "Mythology", "Action"],
    durationMins: 181,
    languages: ["Telugu", "Hindi", "English"],
    formats: ["3D", "IMAX 3D"],
    rating: 8.4,
    synopsis:
      "In the ruins of Kasi, a bounty hunter, an immortal warrior and a child of prophecy collide as the last city on Earth waits for its avatar.",
    releaseLabel: "Re-released",
    poster: {
      from: "#3b1d2c",
      to: "#0d0709",
      accent: "#c084fc",
      motif: "K",
    },
    trailerUrl:
      "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4",
  },
  {
    id: "pushpa-3",
    title: "Pushpa 3: The Rampage",
    certification: "UA16+",
    genres: ["Action", "Drama", "Crime"],
    durationMins: 172,
    languages: ["Telugu", "Hindi", "Tamil"],
    formats: ["2D", "4DX"],
    rating: 8.7,
    synopsis:
      "The red sandalwood empire burns. Pushpa Raj returns to settle every debt in the Seshachalam hills. Interest is not negotiable.",
    releaseLabel: "In cinemas now",
    poster: {
      from: "#4a2312",
      to: "#120804",
      accent: "#fb923c",
      motif: "P",
    },
    trailerUrl:
      "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
  },
  {
    id: "salaar-2",
    title: "Salaar: Part 2 – Shouryanga Parvam",
    certification: "UA16+",
    genres: ["Action", "Thriller"],
    durationMins: 165,
    languages: ["Telugu", "Hindi", "Kannada"],
    formats: ["2D", "IMAX"],
    rating: 8.1,
    synopsis:
      "Khansar's throne is empty and the truce is over. Deva must choose between the man he called brother and the blood he swore to protect.",
    releaseLabel: "Advance booking",
    poster: {
      from: "#20261f",
      to: "#070907",
      accent: "#84cc16",
      motif: "S",
    },
    trailerUrl:
      "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
  },
  {
    id: "devara-2",
    title: "Devara: Part 2",
    certification: "UA13+",
    genres: ["Action", "Drama"],
    durationMins: 159,
    languages: ["Telugu", "Hindi", "Tamil"],
    formats: ["2D", "3D"],
    rating: 7.8,
    synopsis:
      "The sea remembers. Vara must become the fear his father once was, before the coast drowns in the war the elders left unfinished.",
    releaseLabel: "Coming this Friday",
    poster: {
      from: "#0d2f3a",
      to: "#040b0e",
      accent: "#22d3ee",
      motif: "D",
    },
    trailerUrl:
      "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
  },
];

export function getMovie(id: string): Movie | undefined {
  return MOVIES.find((m) => m.id === id);
}

/* ------------------------------------------------------------------ */
/* Grid helpers                                                        */
/* ------------------------------------------------------------------ */

/**
 * A run of numbered seats starting at array index `startIdx`.
 * NOTE: `startIdx` is a **0-based matrix index**; the printed column is
 * `startIdx + 1`.
 */
function seatRun(
  tier: string,
  count: number,
  startNumber: number,
  startIdx: number,
  cells: GridCell[]
) {
  for (let i = 0; i < count; i++) {
    const idx = startIdx + i;
    if (idx >= cells.length) break;
    cells[idx] = { kind: "seat", number: startNumber + i, tier };
  }
}

function row(label: string, cells: GridCell[]): GridSeatRow {
  return { kind: "row", label, cells };
}

function aisle(label?: string): GridAisleRow {
  return { kind: "aisle", label };
}

/* ------------------------------------------------------------------ */
/* 1 · Capital Cinemas Trendset Mall, SC 3 CHRISTIE 4K (3D)           */
/* ------------------------------------------------------------------ */

/**
 * The exact asymmetric house from the printed map. 22 columns (1-based):
 *
 *   cols 1–3    void in the lower house (G and forward)
 *   cols 4–6    left wing, 3 seats
 *   cols 7–8    centre aisle (2 columns)
 *   cols 9–22   right block, 14 seats
 *
 * Rows J, I and H additionally carry cols 1–3, giving a 6-seat left wing, so
 * the back of the house is 3 columns wider on the left than the front. That
 * asymmetry is the whole point: the 2D map shows it, and the 3D hall rebuilds
 * it as real floor. No phantom chairs and no mirrored wing.
 */
function capitalSc3Grid(): AuditoriumGrid {
  const COLS = 22;
  const blank = (): GridCell[] => Array.from({ length: COLS }, () => null);

  /** Rows J–H: left wing cols 1–6 (idx 0–5) + right block cols 9–22 (idx 8–21). */
  const wideWing = (label: string, tier: string): GridSeatRow => {
    const cells = blank();
    seatRun(tier, 6, 1, 0, cells); // printed 1–6
    seatRun(tier, 14, 7, 8, cells); // printed 7–20
    return row(label, cells);
  };

  /** Rows G–AA: left wing cols 4–6 (idx 3–5) + right block cols 9–22 (idx 8–21). */
  const narrowWing = (label: string, tier: string): GridSeatRow => {
    const cells = blank();
    seatRun(tier, 3, 1, 3, cells); // printed 1–3
    seatRun(tier, 14, 4, 8, cells); // printed 4–17
    return row(label, cells);
  };

  /** Row Z: the 3D GOLD strip, cols 9–22 (idx 8–21). */
  const goldRow = (label: string): GridSeatRow => {
    const cells = blank();
    seatRun("gold", 14, 1, 8, cells); // printed 1–14
    return row(label, cells);
  };

  const rows: GridRowEntry[] = [
    goldRow("Z"),
    aisle("Cross-aisle"),
    wideWing("J", "executive"),
    wideWing("I", "executive"),
    wideWing("H", "executive"),
    narrowWing("G", "executive"),
    narrowWing("F", "executive"),
    // Horizontal cross-aisle between Row F and Row E.
    aisle("Cross-aisle"),
    narrowWing("E", "executive"),
    narrowWing("D", "executive"),
    narrowWing("C", "executive"),
    narrowWing("B", "executive"),
    narrowWing("A", "executive"),
    narrowWing("AA", "executive"),
  ];

  return {
    id: "capital-sc3",
    screenName: "SC 3 CHRISTIE 4K",
    format: "3D",
    gridCols: COLS,
    rows,
    tiers: [
      {
        id: "gold",
        label: "3D GOLD",
        price: 330,
        category: "Premium",
        color: "#c99a2e",
      },
      {
        id: "executive",
        label: "3D EXECUTIVE",
        price: 212,
        category: "Executive",
        color: "#3f7fbf",
      },
    ],
    seatPitch: 0.56,
    rowSpacing: 0.92,
    aisleRowDepth: 1.35,
    riserHeight: 0.3,
    startZ: -7.4,
    screenWidth: 15.5,
    screenHeight: 6.5,
    ceilingHeight: 11,
    sideMargin: 1.6,
  };
}

/**
 * SC 5 RGB LASER 4K, the larger premium hall (MS Infinity Vision 3D).
 * 26 columns: cols 1–7 wing, cols 8–9 aisle, cols 10–24 main block.
 */
function capitalSc5Grid(): AuditoriumGrid {
  const COLS = 26;
  const blank = (): GridCell[] => Array.from({ length: COLS }, () => null);

  const premium = (label: string, tier: string, wing: number) => {
    const cells = blank();
    seatRun(tier, wing, 1, 0, cells);
    seatRun(tier, 15, wing + 1, 9, cells);
    return row(label, cells);
  };

  return {
    id: "capital-sc5",
    screenName: "SC 5 RGB LASER 4K",
    format: "MS INFINITY VISION 3D",
    gridCols: COLS,
    rows: [
      premium("H", "infinity", 7),
      premium("G", "infinity", 7),
      aisle("Cross-aisle"),
      premium("F", "premium", 7),
      premium("E", "premium", 7),
      premium("D", "premium", 7),
      // Lower house pulls in by two columns on each side.
      premium("C", "premium", 5),
      premium("B", "premium", 5),
      premium("A", "premium", 5),
    ],
    tiers: [
      {
        id: "infinity",
        label: "INFINITY RECLINER",
        price: 420,
        category: "Recliner",
        color: "#8b5cf6",
      },
      {
        id: "premium",
        label: "MS PREMIUM",
        price: 260,
        category: "Premium",
        color: "#3f7fbf",
      },
    ],
    seatPitch: 0.62,
    rowSpacing: 1.05,
    aisleRowDepth: 1.5,
    riserHeight: 0.42,
    startZ: -8.6,
    screenWidth: 20,
    screenHeight: 8.4,
    ceilingHeight: 14,
    sideMargin: 2,
  };
}

/* ------------------------------------------------------------------ */
/* 2 · INOX LEPL Icon, Patamata                                        */
/* ------------------------------------------------------------------ */

/** 20 columns: 5 | aisle | 6 | aisle | 5, with Royal Recliner back rows. */
function inoxGrid(): AuditoriumGrid {
  const COLS = 20;
  const blank = (): GridCell[] => Array.from({ length: COLS }, () => null);

  const balanced = (label: string, tier: string) => {
    const cells = blank();
    seatRun(tier, 5, 1, 0, cells); // cols 1–5
    seatRun(tier, 6, 6, 6, cells); // cols 7–12
    seatRun(tier, 5, 12, 13, cells); // cols 14–18
    return row(label, cells);
  };

  const royal = (label: string) => {
    const cells = blank();
    seatRun("royal", 6, 1, 2, cells); // cols 3–8
    seatRun("royal", 6, 7, 11, cells); // cols 12–17
    return row(label, cells);
  };

  return {
    id: "inox-lepl",
    screenName: "Audi 1 · RGB LASER",
    format: "2D",
    gridCols: COLS,
    rows: [
      royal("H"),
      royal("G"),
      aisle("Cross-aisle"),
      balanced("F", "executive"),
      balanced("E", "executive"),
      balanced("D", "executive"),
      aisle(),
      balanced("C", "normal"),
      balanced("B", "normal"),
      balanced("A", "normal"),
    ],
    tiers: [
      {
        id: "royal",
        label: "ROYAL RECLINER",
        price: 380,
        category: "Recliner",
        color: "#8b5cf6",
      },
      {
        id: "executive",
        label: "EXECUTIVE",
        price: 240,
        category: "Executive",
        color: "#3f7fbf",
      },
      {
        id: "normal",
        label: "NORMAL",
        price: 180,
        category: "Normal",
        color: "#4b7b52",
      },
    ],
    seatPitch: 0.58,
    rowSpacing: 0.95,
    aisleRowDepth: 1.2,
    riserHeight: 0.26,
    startZ: -6.4,
    screenWidth: 12.5,
    screenHeight: 5.4,
    ceilingHeight: 9,
    sideMargin: 1.4,
  };
}

/* ------------------------------------------------------------------ */
/* 3 · Cinepolis PVP Square                                            */
/* ------------------------------------------------------------------ */

/** 18 columns: 6 | centre aisle (2 cols) | 6, with VIP back rows of 8 + 6. */
function cinepolisGrid(): AuditoriumGrid {
  const COLS = 18;
  const blank = (): GridCell[] => Array.from({ length: COLS }, () => null);

  const classic = (label: string, tier: string) => {
    const cells = blank();
    seatRun(tier, 6, 1, 0, cells); // cols 1–6
    seatRun(tier, 6, 7, 8, cells); // cols 9–14
    return row(label, cells);
  };

  const vip = (label: string) => {
    const cells = blank();
    seatRun("vip", 8, 1, 2, cells); // cols 3–10
    seatRun("vip", 6, 9, 11, cells); // cols 12–17
    return row(label, cells);
  };

  return {
    id: "cinepolis-pvp",
    screenName: "Audi 3 · DOLBY ATMOS",
    format: "2D",
    gridCols: COLS,
    rows: [
      vip("G"),
      vip("F"),
      aisle("Cross-aisle"),
      classic("E", "premium"),
      classic("D", "premium"),
      classic("C", "premium"),
      classic("B", "normal"),
      classic("A", "normal"),
    ],
    tiers: [
      {
        id: "vip",
        label: "VIP GOLD",
        price: 350,
        category: "Premium",
        color: "#c99a2e",
      },
      {
        id: "premium",
        label: "PREMIUM",
        price: 250,
        category: "Executive",
        color: "#3f7fbf",
      },
      {
        id: "normal",
        label: "NORMAL",
        price: 190,
        category: "Normal",
        color: "#4b7b52",
      },
    ],
    seatPitch: 0.58,
    rowSpacing: 0.95,
    aisleRowDepth: 1.2,
    riserHeight: 0.24,
    startZ: -5.8,
    screenWidth: 11.5,
    screenHeight: 5,
    ceilingHeight: 8.5,
    sideMargin: 1.4,
  };
}

/* ------------------------------------------------------------------ */
/* Theatres                                                            */
/* ------------------------------------------------------------------ */

export interface TheatreWithScreens extends Theatre {
  grids: Record<string, AuditoriumGrid>;
}

export const THEATRES: TheatreWithScreens[] = [
  {
    id: "capital-trendset",
    name: "Capital Cinemas Trendset Mall",
    area: "Benz Circle, Vijayawada",
    distanceKm: 2.4,
    amenities: ["Recliners", "Dolby Atmos", "Parking", "Food Court"],
    screens: [
      { id: "capital-sc3", name: "SC 3 CHRISTIE 4K", format: "3D" },
      {
        id: "capital-sc5",
        name: "SC 5 RGB LASER 4K",
        format: "MS INFINITY VISION 3D",
      },
    ],
    grids: {
      "capital-sc3": capitalSc3Grid(),
      "capital-sc5": capitalSc5Grid(),
    },
  },
  {
    id: "inox-lepl-icon",
    name: "INOX LEPL Icon",
    area: "Patamata, Vijayawada",
    distanceKm: 5.1,
    amenities: ["Royal Recliner", "4K Laser", "Parking"],
    screens: [
      { id: "inox-lepl", name: "Audi 1 · RGB LASER", format: "2D" },
    ],
    grids: { "inox-lepl": inoxGrid() },
  },
  {
    id: "cinepolis-pvp",
    name: "Cinepolis PVP Square",
    area: "MG Road, Vijayawada",
    distanceKm: 3.7,
    amenities: ["Dolby Atmos", "VIP Recliner", "Valet Parking"],
    screens: [
      { id: "cinepolis-pvp", name: "Audi 3 · DOLBY ATMOS", format: "2D" },
    ],
    grids: { "cinepolis-pvp": cinepolisGrid() },
  },
];

export function getTheatre(id: string): TheatreWithScreens | undefined {
  return THEATRES.find((t) => t.id === id);
}

const GRID_INDEX = new Map<string, AuditoriumGrid>();
for (const t of THEATRES) {
  for (const [id, grid] of Object.entries(t.grids)) GRID_INDEX.set(id, grid);
}

export function getGrid(screenId: string): AuditoriumGrid | undefined {
  return GRID_INDEX.get(screenId);
}

export function allGrids(): AuditoriumGrid[] {
  return Array.from(GRID_INDEX.values());
}

/* ------------------------------------------------------------------ */
/* Dates                                                               */
/* ------------------------------------------------------------------ */

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** Four booking days starting today (Thu–Sun in a typical Thu release week). */
export function bookingDates(from = new Date()): BookingDate[] {
  return Array.from({ length: 4 }, (_, i) => {
    const d = new Date(from);
    d.setDate(from.getDate() + i);
    return {
      key: d.toISOString().slice(0, 10),
      weekday: WEEKDAYS[d.getDay()],
      day: String(d.getDate()).padStart(2, "0"),
      month: MONTHS[d.getMonth()],
      relative: i === 0 ? "Today" : i === 1 ? "Tomorrow" : WEEKDAYS[d.getDay()],
    };
  });
}

export const DATE_TABS = bookingDates();
export const BOOKING = { date: DATE_TABS[0] };

/* ------------------------------------------------------------------ */
/* Showtimes                                                           */
/* ------------------------------------------------------------------ */

function availabilityFor(occupancy: number): Availability {
  if (occupancy >= 0.82) return "almostFull";
  if (occupancy >= 0.55) return "filling";
  return "available";
}

/** Deterministic occupancy derived from the showtime id. */
function occupancyFor(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const unit = (h >>> 0) / 4294967296;
  // Skew toward "filling" so the UI shows all three states.
  return Math.round((0.18 + unit * 0.78) * 100) / 100;
}

/** Share of seats already booked in this exact screening. */
function occupancyOfScreening(id: string, grid: AuditoriumGrid): number {
  const seed = occupancyFor(id);
  const layout = buildGridLayout(grid, id, seed);
  if (layout.seats.length === 0) return seed;
  const booked = layout.seats.filter((s) => s.status === "booked").length;
  return booked / layout.seats.length;
}

function to12h(time24: string): string {
  const [hRaw, m] = time24.split(":");
  const h = Number(hRaw);
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, "0")}:${m} ${suffix}`;
}

const TIME_SLOTS: { time24: string; language: string; format?: string }[] = [
  { time24: "09:30", language: "Telugu" },
  { time24: "12:45", language: "Telugu" },
  { time24: "15:50", language: "English", format: "3D" },
  { time24: "19:15", language: "English", format: "3D" },
  { time24: "22:40", language: "Telugu" },
];

function buildShowtimes(): Showtime[] {
  const out: Showtime[] = [];

  for (const movie of MOVIES) {
    for (const theatre of THEATRES) {
      // Not every hall carries every film, keep the listing believable.
      if (movie.id === "avengers-doomsday" && theatre.id === "cinepolis-pvp") {
        continue;
      }
      for (const screen of theatre.screens) {
        const grid = theatre.grids[screen.id];
        if (!grid) continue;
        for (const date of DATE_TABS) {
          for (const slot of TIME_SLOTS) {
            // Premium 3D titles only run in the big halls.
            if (
              movie.id === "avengers-doomsday" &&
              screen.format === "2D" &&
              slot.format === "3D"
            ) {
              continue;
            }
            // URL-safe id: the colon in "19:15" is illegal in a path segment,
            // so the time is flattened to 1915 (still unambiguous).
            const id = `${movie.id}__${screen.id}__${date.key}__${slot.time24.replace(":", "")}`;
            // The pill must describe the hall the user is about to open, so the
            // ratio is measured on the real seat matrix rather than invented.
            const occupancy = occupancyOfScreening(id, grid);
            const tierLabels = grid.tiers.map((t) => t.label);
            const priceFrom = Math.min(...grid.tiers.map((t) => t.price));
            const format =
              slot.format === "3D" && screen.format !== "2D"
                ? screen.format
                : screen.format;
            out.push({
              id,
              movieId: movie.id,
              theatreId: theatre.id,
              screenId: screen.id,
              dateKey: date.key,
              time: to12h(slot.time24),
              time24: slot.time24,
              language: slot.language,
              format,
              screenName: screen.name,
              tierLabels,
              priceFrom,
              recliner: grid.tiers.some((t) => t.category === "Recliner"),
              occupancy,
              availability: availabilityFor(occupancy),
            });
          }
        }
      }
    }
  }

  return out;
}

export const SHOWTIMES: Showtime[] = buildShowtimes();

const SHOWTIME_INDEX = new Map(SHOWTIMES.map((s) => [s.id, s]));

export function getShowtime(id: string): Showtime | undefined {
  return SHOWTIME_INDEX.get(id);
}

export function showtimesFor(movieId: string, dateKey?: string): Showtime[] {
  return SHOWTIMES.filter(
    (s) => s.movieId === movieId && (!dateKey || s.dateKey === dateKey)
  );
}

export function showtimesForScreening(
  movieId: string,
  screenId: string,
  dateKey: string
): Showtime[] {
  return SHOWTIMES.filter(
    (s) =>
      s.movieId === movieId && s.screenId === screenId && s.dateKey === dateKey
  );
}

/* ------------------------------------------------------------------ */
/* Filters                                                             */
/* ------------------------------------------------------------------ */

export type LanguageFilter = "All" | "English" | "Telugu";
export type FormatFilter = "All" | "3D" | "Recliner" | "2D";
export type TimeFilter = "All" | "Morning" | "After 5 PM";

export interface Filters {
  language: LanguageFilter;
  format: FormatFilter;
  time: TimeFilter;
}

export const DEFAULT_FILTERS: Filters = {
  language: "All",
  format: "All",
  time: "All",
};

export function matchesFilters(showtime: Showtime, filters: Filters): boolean {
  if (filters.language !== "All" && showtime.language !== filters.language) {
    return false;
  }
  if (filters.format !== "All") {
    if (filters.format === "Recliner" && !showtime.recliner) return false;
    if (
      filters.format === "3D" &&
      !/3D/i.test(`${showtime.format} ${showtime.screenName}`)
    ) {
      return false;
    }
    if (
      filters.format === "2D" &&
      /3D/i.test(`${showtime.format} ${showtime.screenName}`)
    ) {
      return false;
    }
  }
  if (filters.time === "Morning" && showtime.time24 >= "12:00") return false;
  if (filters.time === "After 5 PM" && showtime.time24 < "17:00") return false;
  return true;
}

/* ------------------------------------------------------------------ */
/* Static app metadata                                                 */
/* ------------------------------------------------------------------ */

export const LOCATION = {
  city: "Vijayawada",
  state: "Andhra Pradesh",
  label: "Vijayawada, Andhra Pradesh",
};

export const CURRENCY = "₹";
