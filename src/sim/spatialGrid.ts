import { CREATURE_RADIUS, type Creature } from "../state/types";

/** World-unit cell size; ~1 tile. */
export const SPATIAL_CELL_SIZE = 1;

export type SpatialGrid = {
  cellSize: number;
  cols: number;
  rows: number;
  /** cell index → creature indices into the source array */
  cells: number[][];
  creatures: Creature[];
};

export function buildSpatialGrid(
  creatures: Creature[],
  worldWidth: number,
  worldHeight: number,
  tileSize: number,
  cellSize = SPATIAL_CELL_SIZE,
): SpatialGrid {
  const worldW = worldWidth * tileSize;
  const worldH = worldHeight * tileSize;
  const cols = Math.max(1, Math.ceil(worldW / cellSize));
  const rows = Math.max(1, Math.ceil(worldH / cellSize));
  const cells: number[][] = Array.from({ length: cols * rows }, () => []);

  for (let i = 0; i < creatures.length; i++) {
    const c = creatures[i]!;
    if (!c.alive) continue;
    const cx = Math.floor(c.x / cellSize);
    const cy = Math.floor(c.y / cellSize);
    if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
    cells[cy * cols + cx]!.push(i);
  }

  return { cellSize, cols, rows, cells, creatures };
}

/** Closest living creature other than `selfId` whose body covers (x, y). */
export function findCreatureAtPoint(
  grid: SpatialGrid,
  x: number,
  y: number,
  selfId: number,
  radius = CREATURE_RADIUS,
): Creature | null {
  const { cellSize, cols, rows, cells, creatures } = grid;
  const r2 = radius * radius;
  const ccx = Math.floor(x / cellSize);
  const ccy = Math.floor(y / cellSize);
  let best: Creature | null = null;
  let bestD = Infinity;

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ccx + ox;
      const cy = ccy + oy;
      if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
      const bucket = cells[cy * cols + cx]!;
      for (const idx of bucket) {
        const other = creatures[idx]!;
        if (!other.alive || other.id === selfId) continue;
        const dx = other.x - x;
        const dy = other.y - y;
        const d = dx * dx + dy * dy;
        if (d <= r2 && d < bestD) {
          bestD = d;
          best = other;
        }
      }
    }
  }
  return best;
}

/** True if any living creature other than `selfId` covers point (x, y). */
export function creatureAtPoint(
  grid: SpatialGrid,
  x: number,
  y: number,
  selfId: number,
  radius = CREATURE_RADIUS,
): boolean {
  return findCreatureAtPoint(grid, x, y, selfId, radius) != null;
}
