import {
  CREATURE_RADIUS,
  SPIKE_COST_X,
  SPIKE_DAMAGE,
  SPIKE_MAX_LENGTH,
  type Creature,
} from "../state/types";
import { statMultiplier } from "./bodyGenes";
import type { SpatialGrid } from "./spatialGrid";

function segmentHitsCircle(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  radius: number,
): boolean {
  const abx = bx - ax;
  const aby = by - ay;
  const acx = cx - ax;
  const acy = cy - ay;
  const abLen2 = abx * abx + aby * aby;
  let t = abLen2 > 1e-12 ? (acx * abx + acy * aby) / abLen2 : 0;
  t = Math.max(0, Math.min(1, t));
  const px = ax + abx * t;
  const py = ay + aby * t;
  const dx = cx - px;
  const dy = cy - py;
  return dx * dx + dy * dy <= radius * radius;
}

export function spikeLengthAndCost(lengthNorm: number): {
  length: number;
  energyCost: number;
} {
  const length = Math.max(0, Math.min(1, lengthNorm)) * SPIKE_MAX_LENGTH;
  if (length < 0.02) return { length: 0, energyCost: 0 };
  const energyCost = SPIKE_COST_X + SPIKE_COST_X * (length / SPIKE_MAX_LENGTH);
  return { length, energyCost };
}

/**
 * Flat health damage to any bodies the forward spike segment hits.
 * Calls onLethalHit when a victim's health reaches 0 from this spike.
 */
export function applySpikeDamage(
  grid: SpatialGrid,
  attacker: Creature,
  length: number,
  onLethalHit: (victim: Creature) => void,
): void {
  if (length < 0.02 || !attacker.alive) return;

  const tipX = attacker.x + Math.cos(attacker.heading) * length;
  const tipY = attacker.y + Math.sin(attacker.heading) * length;

  const pad = CREATURE_RADIUS;
  const minX = Math.min(attacker.x, tipX) - pad;
  const maxX = Math.max(attacker.x, tipX) + pad;
  const minY = Math.min(attacker.y, tipY) - pad;
  const maxY = Math.max(attacker.y, tipY) + pad;

  const { cellSize, cols, rows, cells, creatures } = grid;
  const x0 = Math.max(0, Math.floor(minX / cellSize));
  const x1 = Math.min(cols - 1, Math.floor(maxX / cellSize));
  const y0 = Math.max(0, Math.floor(minY / cellSize));
  const y1 = Math.min(rows - 1, Math.floor(maxY / cellSize));

  const hitIds = new Set<number>();
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      const bucket = cells[cy * cols + cx]!;
      for (const idx of bucket) {
        const other = creatures[idx]!;
        if (!other.alive || other.id === attacker.id || hitIds.has(other.id)) continue;
        if (
          !segmentHitsCircle(
            attacker.x,
            attacker.y,
            tipX,
            tipY,
            other.x,
            other.y,
            CREATURE_RADIUS,
          )
        ) {
          continue;
        }
        hitIds.add(other.id);
        const damage = SPIKE_DAMAGE * statMultiplier(attacker.body.spikeDamage);
        other.health = Math.max(0, other.health - damage);
        if (other.health <= 0) onLethalHit(other);
      }
    }
  }
}
