export type SeatCategory = "Normal" | "Executive" | "Premium" | "Recliner";

/** Server-authoritative seat status synced across tabs. */
export type SeatStatus = "available" | "locked" | "booked";

/** Display status blends the server status with local selection overlays. */
export type DisplayStatus = "available" | "locked" | "booked" | "selected";

export type CameraMode = "aerial" | "side" | "firstPerson";

/** Recommendation strategies exposed in the HUD. */
export type RecommendMode =
  | "bestOverall"
  | "adjacentPair"
  | "immersion"
  | "aisleAccess";

/* ------------------------------------------------------------------ */
/* Explicit 2D seat grid                                               */
/* ------------------------------------------------------------------ */

/**
 * A single occupied cell of the layout matrix.
 *
 * `gridCol` is the cell's column; the row index is the seat row's position in
 * `AuditoriumGrid.rows`. `null` cells are *void*: they become empty floor or
 * walkway in 3D and render as blank space in 2D.
 */
export interface GridSeatCell {
  kind: "seat";
  /** Number printed on the seat (may restart per block in real halls). */
  number: number;
  /**
   * The printed label, when it is not a plain number.
   *
   * A hall that numbers right to left prints `20` where the grid column is 1,
   * and a wheelchair space prints `W1`. The id and the label both come from
   * here, never from the column, so the map shows what the hall shows.
   */
  label?: string;
  /** Tier id, resolves a price, chair category and colour. */
  tier: string;
}

export type GridCell = GridSeatCell | null;

export interface GridSeatRow {
  kind: "row";
  /** Row label exactly as printed in the hall (`AA`, `A`, …, `Z`). */
  label: string;
  /** One entry per grid column; `null` = no seat (aisle / cutout). */
  cells: GridCell[];
}

/** A full-width horizontal cross-aisle between two seat rows. */
export interface GridAisleRow {
  kind: "aisle";
  label?: string;
}

export type GridRowEntry = GridSeatRow | GridAisleRow;

export interface GridTier {
  id: string;
  /** Printed tier header, e.g. `3D GOLD`. */
  label: string;
  price: number;
  category: SeatCategory;
  /** Swatch for the 2D map legend and price headers. */
  color: string;
}

/**
 * A complete auditorium described as an explicit seat matrix.
 * Everything the 2D map and the 3D hall render is derived from this.
 */
export interface AuditoriumGrid {
  /**
   * Order of `rows` as authored. Booking pages print the back row first, so
   * `"backToFront"` (the default) means `rows[0]` is the rearmost row and the
   * rake must be built from the last entry forward.
   */
  rowOrder?: "backToFront" | "frontToBack";
  /** Screen id, unique within its theatre. */
  id: string;
  /** Printed screen name, e.g. `SC 3 CHRISTIE 4K`. */
  screenName: string;
  /** Projection format tag, e.g. `3D`. */
  format: string;
  /** Total grid columns (including void / aisle columns). */
  gridCols: number;
  /** Rows ordered front to back, with cross-aisles inline. */
  rows: GridRowEntry[];
  tiers: GridTier[];
  /* --- physical dimensions (metres) ---------------------------------- */
  seatPitch: number;
  rowSpacing: number;
  aisleRowDepth: number;
  riserHeight: number;
  /** Z of the first (front) seat row. */
  startZ: number;
  screenWidth: number;
  screenHeight: number;
  ceilingHeight: number;
  /** Walkway between the outermost seat column and the side wall. */
  sideMargin: number;
}

/* ------------------------------------------------------------------ */
/* Derived geometry                                                    */
/* ------------------------------------------------------------------ */

export interface Seat {
  /** Stable id, e.g. "A-3". */
  id: string;
  row: string;
  number: number;
  /** Printed label exactly as the seat is sold (`"20"`, `"W1"`). */
  label: string;
  category: SeatCategory;
  /** Tier id + printed label + price (kept on the seat for 2D/3D parity). */
  tier: string;
  tierLabel: string;
  price: number;
  /** Exact position in the 2D matrix (0-based). */
  gridCol: number;
  gridRow: number;
  /** Seat base-center (floor level) in world metres. */
  x: number;
  y: number;
  z: number;
  /** Server-authoritative status (synced via /api/seats). */
  status: SeatStatus;
  /**
   * Opaque key back to the source DOM node. Only set when the seat came from an
   * external seat map (the District extension bridge), so a click in 3D can be
   * applied to the real page.
   */
  domKey?: string;
  /** Final geometry quality score 0–100. */
  score: number;
  /** True for the single best available seat. */
  best: boolean;
}

/** Where one grid entry sits in the resolved rake (2D map + 3D hall agree). */
export interface GridRowSlot {
  /** Index into `AuditoriumGrid.rows`. */
  index: number;
  entry: GridRowEntry;
  /** Position among *seat* rows only (cross-aisles excluded). */
  seatRowIndex: number;
  /** Tread height of this row above the front row (m). */
  y: number;
  /** Z centre of this row (m). */
  z: number;
  /** Depth of the tread: seat rows use `rowSpacing`, aisles use `aisleRowDepth`. */
  depth: number;
}

/** A grid resolved into world coordinates. Produced only by `buildGridLayout`. */
export interface GridLayout {
  grid: AuditoriumGrid;
  seats: Seat[];
  slots: GridRowSlot[];
  aisleSlots: GridRowSlot[];
  /** World X centre of each grid column. */
  colX: number[];
  /** Interior void-column runs, resolved to world space. */
  verticalAisles: { x: number; z: number; width: number }[];
  width: number;
  ceilingHeight: number;
  zMin: number;
  zMax: number;
  depth: number;
  centerZ: number;
  /** Tread height of the rearmost seat row. */
  backY: number;
  screenZ: number;
  screenWidth: number;
  screenHeight: number;
  screenBottom: number;
  screenCenter: { x: number; y: number; z: number };
}

export interface SeatScore {
  score: number;
  fov: number;
  neckTilt: number;
  offAxis: number;
  distance: number;
  obstructed: boolean;
}

export interface TicketData {
  id: string;
  movie: string;
  theatre: string;
  screen: string;
  format: string;
  showtime: string;
  date: string;
  seats: string[];
  tiers: string[];
  subtotal: number;
  currency: string;
  issuedAt: number;
}

/* ------------------------------------------------------------------ */
/* Catalogue                                                           */
/* ------------------------------------------------------------------ */

export interface Movie {
  id: string;
  title: string;
  /** Certification badge, e.g. `UA13+`. */
  certification: string;
  genres: string[];
  durationMins: number;
  languages: string[];
  formats: string[];
  rating: number;
  synopsis: string;
  releaseLabel: string;
  /** CSS gradients double as the poster artwork (offline, licence-free). */
  poster: { from: string; to: string; accent: string; motif: string };
  trailerUrl: string;
  featured?: boolean;
}

export type Availability = "available" | "filling" | "almostFull";

export interface Showtime {
  id: string;
  movieId: string;
  theatreId: string;
  screenId: string;
  dateKey: string;
  /** Display time, e.g. `07:15 PM`. */
  time: string;
  /** Sortable 24h time, e.g. `19:15`. */
  time24: string;
  language: string;
  format: string;
  screenName: string;
  tierLabels: string[];
  priceFrom: number;
  recliner: boolean;
  /** Deterministic booked ratio in [0,1]. */
  occupancy: number;
  availability: Availability;
}

export interface TheatreScreen {
  id: string;
  name: string;
  format: string;
}

export interface Theatre {
  id: string;
  name: string;
  area: string;
  distanceKm: number;
  amenities: string[];
  screens: TheatreScreen[];
}

export interface BookingDate {
  key: string;
  /** `Thu`, `Fri`, … */
  weekday: string;
  /** `10` */
  day: string;
  /** `Dec` */
  month: string;
  /** `Today` / `Tomorrow` label for the strip. */
  relative: string;
}

/* ------------------------------------------------------------------ */
/* Scoring adapter                                                     */
/* ------------------------------------------------------------------ */

export interface RowConfig {
  label: string;
  category: SeatCategory;
  seats: number;
  pitch?: number;
}

/**
 * Lightweight projection of a grid used by the scoring, camera and room
 * modules. Keeps those modules independent of the grid's cell matrix.
 */
export interface ScreenPreset {
  id: string;
  name: string;
  label: string;
  badge: string;
  format: string;
  auditorium: { width: number; ceilingHeight: number };
  screen: {
    width: number;
    height: number;
    bottomElevation: number;
    z: number;
  };
  rows: RowConfig[];
  layout: {
    startZ: number;
    rowSpacing: number;
    riserHeight: number;
    seatPitch: number;
    centerAisleGap: number;
    sideAisleGap: number;
  };
  pricing: Record<SeatCategory, number>;
  bookedRatio: number;
  scoring?: {
    referenceFov?: number;
    referenceDistance?: number;
    designRowFraction?: number;
  };
}
