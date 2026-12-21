export type SeatCategory = "Normal" | "Executive" | "Premium" | "Recliner";

/** Server-authoritative seat status synced across tabs. */
export type SeatStatus = "available" | "locked" | "booked";

/** Display status blends the server status with local selection overlays. */
export type DisplayStatus = "available" | "locked" | "booked" | "selected";

export type CameraMode = "aerial" | "side" | "center" | "firstPerson";

/** UNIC / IS 4878 comfort classification (worst of the four rule checks). */
export type ComfortClass = "Good" | "Acceptable" | "Poor" | "Unacceptable";

/**
 * Exact engineering viewing metrics for one seat (UNIC / IS 4878 / SMPTE
 * EG 18). All angles in degrees, distances in metres, C in millimetres.
 */
export interface SeatMetrics {
  /** Horizontal FOV subtended by the screen: atan2(W/2−X, Y) − atan2(−W/2−X, Y). */
  hfov: number;
  /** Elevation of the screen centre from the eye (αc). */
  vertCenter: number;
  /** Elevation of the screen top from the eye (αt). */
  vertTop: number;
  /** Elevation of the screen bottom from the eye (αb). */
  vertBottom: number;
  /** Horizontal off-axis angle α = atan(|X| / Y). */
  offAxis: number;
  /** Geometric keystone factor 1 / cos α. */
  distortion: number;
  /** Sightline clearance over the row in front, in mm; null on row 01. */
  cValueMm: number | null;
  /** Straight-line eye-to-screen-centre distance. */
  dist3D: number;
  /** Worst-of-four classification from C, offAxis, vertTop and hfov. */
  comfortClass: ComfortClass;
}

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
  /** Optional digital-twin metadata for parametric halls. */
  yaw?: number;
  zoneId?: string;
  accessibility?: "standard" | "wheelchair" | "companion";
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
  /** Exact UNIC viewing metrics, stamped by the scorer. */
  metrics?: SeatMetrics;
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
  /** Depth of the tread: seat rows use the solved row pitch, aisles use 1.00 m. */
  depth: number;
  /** Exact riser up to this platform (0 on the front row). */
  riser?: number;
  /** Exact C-value sightline clearance over the row in front (metres). */
  cValue?: number | null;
  /** aisleSteps = ceil(riser / 0.150); stairs subdivide the riser this many times. */
  aisleSteps?: number;
  /** tread = rowPitch / aisleSteps — horizontal run of each aisle step. */
  tread?: number;
}

/** A grid resolved into world coordinates. Produced only by `buildGridLayout`. */
export interface GridLayout {
  grid: AuditoriumGrid;
  seats: Seat[];
  slots: GridRowSlot[];
  aisleSlots: GridRowSlot[];
  /** World X centre of each grid column (parametric pitch, aisle gaps 1.20 m). */
  colX: number[];
  /** True for columns that are full-height walkway gaps (aisle width 1.20 m). */
  aisleCols: boolean[];
  /** Interior void-column runs, resolved to world space. */
  verticalAisles: { x: number; z: number; width: number }[];
  /** Interior room width (seat span + aisles + wall clearances). */
  width: number;
  /** Solved seat pitch (piecewise parametric, metres). */
  seatPitch: number;
  ceilingHeight: number;
  zMin: number;
  zMax: number;
  depth: number;
  centerZ: number;
  /** Tread height of the rearmost seat row (exact C-recursion platform). */
  backY: number;
  /* --- UNIC envelope ------------------------------------------------ */
  /** Distance from the screen plane to the rear wall (Y). */
  rearWallY: number;
  /** rearWallY + SCREEN_BACK — total room length. */
  roomLength: number;
  /** Sloped acoustic ceiling at the front baffle wall (Zt + 0.10). */
  ceilFront: number;
  /** Sloped acoustic ceiling at the rear wall (plat[last] + 3.00). */
  ceilRear: number;
  /** Rear projection port lens height, rounded up to 50 mm. */
  lensY: number;
  /** True when the layout keeps a 1.20 m wall-side aisle on each flank. */
  wallSideAisles: boolean;
  /** Half-span of the outermost seat column edge (centre of the wall aisle starts here). */
  seatHalfSpan: number;
  screenZ: number;
  screenWidth: number;
  screenHeight: number;
  screenBottom: number;
  screenCenter: { x: number; y: number; z: number };
}

export interface SeatScore {
  score: number;
  /** Horizontal FOV of the screen at this seat (spec `hfov`). */
  fov: number;
  /** Vertical angle to the screen centre (spec `vertCenter`). */
  neckTilt: number;
  offAxis: number;
  distance: number;
  obstructed: boolean;
  /** The full UNIC metric set behind the score. */
  metrics: SeatMetrics;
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
  /** Exact platform height of the row (parabolic C recursion). */
  y?: number;
  /** Exact distance of the row from the screen plane. */
  z?: number;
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
