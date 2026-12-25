import type {
  SeatStatus,
  AuditoriumGrid,
  GridCell,
  GridRowEntry,
  GridSeatRow,
  GridTier,
  SeatCategory,
} from "@/types";
import type { EmbedLayoutPayload, EmbedRow, ScrapedSeatStatus } from "./bridge";

/**
 * ---------------------------------------------------------------------------
 * scraped payload to AuditoriumGrid
 * ---------------------------------------------------------------------------
 * This is the only place the extension touches geometry. It converts the
 * payload into the very same `AuditoriumGrid` the built-in Vijayawada screens
 * use, so `buildGridLayout` / `Seats3D` / `CameraRig` render the live District
 * map with no special-casing anywhere downstream.
 *
 * Two things need care:
 *   • `colIndex` gaps must survive, they *are* the aisles, so the grid's
 *     column count is the maximum column seen, not `seats.length`.
 *   • rows arrive front to back (`rowIndex` 0 is nearest the screen), while
 *     `AuditoriumGrid` is authored **back to front** the way a booking page prints
 *     it. We therefore reverse on the way in and declare `rowOrder`.
 * ---------------------------------------------------------------------------
 */

/** Seat category from the tier's printed name (falls back to the price band). */
function categoryFor(name: string, price: number): SeatCategory {
  const n = name.toLowerCase();
  if (/reclin|loung|sofa|plush|cabana/.test(n)) return "Recliner";
  if (/gold|premium|vip|lux|prime|club|infinity/.test(n)) return "Premium";
  if (/exec|silver|classic|balcony/.test(n)) return "Executive";
  if (/normal|regular|standard|value|economy|base/.test(n)) return "Normal";
  // No recognisable word, infer from relative price.
  if (price >= 400) return "Recliner";
  if (price >= 280) return "Premium";
  if (price >= 180) return "Executive";
  return "Normal";
}

const PALETTE = ["#c99a2e", "#3f7fbf", "#4b7b52", "#8b5cf6", "#b5473f"];

/**
 * Row labels, screen axis and tier identity determine physical size. A scraped
 * map has no metres in it, so we assume a normal Indian multiplex: ~0.56 m
 * pitch, ~0.95 m row spacing, and a rake steep enough for a clear sightline.
 */
function geometryFor(payload: EmbedLayoutPayload) {
  const maxCols = payload.rows.reduce(
    (m, r) => Math.max(m, ...r.seats.map((s) => s.colIndex + 1), 0),
    0
  );
  const totalSeats = payload.rows.reduce((n, r) => n + r.seats.length, 0);
  const widest = Math.max(maxCols, 8);

  const seatPitch = widest > 24 ? 0.54 : 0.58;
  const rowSpacing = 0.95;
  // Estimated stadium rake, not a measured property of the source venue.
  const riserHeight = 0.26;

  return {
    gridCols: Math.min(Math.max(maxCols, 1), 160),
    seatPitch,
    rowSpacing,
    aisleRowDepth: 1.25,
    riserHeight,
    startZ: -6.4,
    // Screen is a little wider than the house so it reads as wall-to-wall.
    screenWidth: Math.max(9, widest * seatPitch * 1.06),
    screenHeight: Math.max(4.6, widest * seatPitch * 0.44),
    ceilingHeight: 8.4 + Math.min(4, payload.rows.length * 0.22),
    sideMargin: 1.5,
    totalSeats,
  };
}

/** Collapse per-row tiers into unique `GridTier`s, keeping a stable order. */
function buildTiers(payload: EmbedLayoutPayload): GridTier[] {
  const byName = new Map<string, GridTier>();
  let index = 0;
  const add = (name: string, price: number) => {
    const key = name || `Tier ${index + 1}`;
    if (byName.has(key)) return;
    byName.set(key, {
      id: `tier-${slug(key)}`,
      label: key.toUpperCase(),
      price,
      category: categoryFor(key, price),
      color: PALETTE[index % PALETTE.length],
    });
    index++;
  };

  for (const t of payload.tiers ?? []) add(t.name, Number(t.price) || 0);
  // Rows carry their own tier, which may know about a tier the header omitted.
  for (const r of payload.rows) add(r.tierName, Number(r.price) || 0);
  return Array.from(byName.values());
}

function slug(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Seat number from the payload label.
 *
 * A hall that numbers right to left prints `20` on its leftmost seat, so the
 * label is the authority and the column is only a last resort. Returning the
 * column when a label exists is how a right-to-left hall came out mirrored:
 * seat 20 displayed as seat 1. `label` carries the exact string either way, so
 * a wheelchair space (`W1`) keeps both its name and its place.
 */
function seatNumber(row: EmbedRow, colIndex: number, seatLabel: string) {
  const n = Number.parseInt(seatLabel, 10);
  return Number.isFinite(n) ? n : colIndex + 1;
}

/** Widen a label into the numeric field without inventing a number. */
function printedNumber(colIndex: number, seatLabel: string): number {
  const n = Number.parseInt(seatLabel, 10);
  return Number.isFinite(n) ? n : colIndex + 1;
}

export interface ConvertedLayout {
  grid: AuditoriumGrid;
  /** Per-seat payload details the grid cannot carry (domKey, printed label). */
  extras: Map<string, { domKey: string; label: string; sourceId: string }>;
  /** Seats the payload reported as booked or selected, keyed by seat id. */
  statuses: Map<string, SeatStatus>;
  sourceToGrid: Map<string, string>;
}

export function payloadToGrid(payload: EmbedLayoutPayload): ConvertedLayout {
  const tiers = buildTiers(payload);
  const tierByName = new Map(tiers.map((t) => [t.label, t]));
  const geo = geometryFor(payload);
  const extras: ConvertedLayout["extras"] = new Map();
  const statuses: ConvertedLayout["statuses"] = new Map();
  const sourceToGrid = new Map<string, string>();

  // Physical order is front to back; author back to front like a printed map.
  const ordered = [...payload.rows].sort((a, b) => b.rowIndex - a.rowIndex);

  const rows: GridRowEntry[] = [];
  ordered.forEach((row, listIndex) => {
    const width = Math.max(
      geo.gridCols,
      ...row.seats.map((s) => s.colIndex + 1),
      1
    );
    const cells: GridCell[] = Array.from({ length: width }, () => null);

    const tierLabel = (row.tierName || "Standard").toUpperCase();
    const tier =
      tierByName.get(tierLabel) ?? tierByName.get(tiers[0]?.label ?? "") ?? tiers[0];

    const labelCounts = new Map<string, number>();
    for (const seat of row.seats) labelCounts.set(seat.label,(labelCounts.get(seat.label) ?? 0)+1);
    for (const seat of row.seats) {
      const col = Math.max(0, Math.min(width - 1, seat.colIndex));
      // `seat.id` is built from the printed label by the parser, so it is the
      // only id that can be trusted for a hall that numbers right to left.
      const label = seat.label || String(seatNumber(row, seat.colIndex, seat.label));
      cells[col] = {
        kind: "seat",
        number: printedNumber(seat.colIndex, label),
        label,
        tier: tier?.id ?? "tier-standard",
      };
      // buildGridLayout disambiguates repeated printed labels by physical column.
      const gridId = `${row.rowLabel}-${label}${(labelCounts.get(label) ?? 0)>1 ? `c${col+1}` : ''}`;
      extras.set(gridId, { domKey: seat.domKey, label: seat.label, sourceId: seat.id });
      statuses.set(gridId, initialStatus(seat.status));
      sourceToGrid.set(seat.id, gridId);
    }

    const gridRow: GridSeatRow = {
      kind: "row",
      label: row.rowLabel,
      cells,
    };
    rows.push(gridRow);

    // `hasCrossAisleBefore` means the walkway sits *in front of* this row, i.e.
    // closer to the screen. We are authoring back to front, so it is emitted
    // immediately after the row it precedes.
    if (row.hasCrossAisleBefore) {
      rows.push({ kind: "aisle", label: `aisle-${row.rowLabel}` });
    }
    void listIndex;
  });

  // A leading aisle in the payload (`hasCrossAisleBefore` on the back-most row)
  // becomes the walkway behind the last row.
  const last = ordered[ordered.length - 1];
  if (last?.hasCrossAisleBefore && rows.length > 0) {
    rows.push({ kind: "aisle", label: "aisle-back" });
  }

  const grid: AuditoriumGrid = {
    rowOrder: "backToFront",
    id: `embed-${slug(payload.movieTitle) || "live"}`,
    screenName: payload.screenName ?? "Live screen",
    format: payload.tiers.length > 1 ? "MULTIPLEX" : "SCREEN",
    gridCols: geo.gridCols,
    rows,
    tiers: tiers.length
      ? tiers
      : [
          {
            id: "tier-standard",
            label: "STANDARD",
            price: 0,
            category: "Executive",
            color: PALETTE[0],
          },
        ],
    seatPitch: geo.seatPitch,
    rowSpacing: geo.rowSpacing,
    aisleRowDepth: geo.aisleRowDepth,
    riserHeight: geo.riserHeight,
    startZ: geo.startZ,
    screenWidth: geo.screenWidth,
    screenHeight: geo.screenHeight,
    ceilingHeight: geo.ceilingHeight,
    sideMargin: geo.sideMargin,
  };

  return { grid, extras, statuses, sourceToGrid };
}

/* ------------------------------------------------------------------ */
/* Payload to seat list helpers                                        */
/* ------------------------------------------------------------------ */

/**
 * The scrape reports only `available | booked | selected`, while the engine's
 * `SeatStatus` additionally has `locked` (a transient server hold). A seat the
 * user already picked on the page is *selected*, which the UI treats as ours:
 * it surfaces as available and is pre-selected in the store, so it renders as
 * a selected seat with a price rather than as an occupied one.
 */
export function initialStatus(
  s: ScrapedSeatStatus
): "available" | "booked" {
  return s === "booked" ? "booked" : "available";
}
