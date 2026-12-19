import { CREATURE_RADIUS, type Creature } from "../state/types";

/** Closest living creature whose body contains (x, y). */
export function pickCreatureAt(
  creatures: Creature[],
  x: number,
  y: number,
): Creature | null {
  let best: Creature | null = null;
  let bestD = Infinity;
  const r2 = CREATURE_RADIUS * CREATURE_RADIUS;

  for (const c of creatures) {
    if (!c.alive) continue;
    const dx = c.x - x;
    const dy = c.y - y;
    const d = dx * dx + dy * dy;
    if (d > r2 || d >= bestD) continue;
    bestD = d;
    best = c;
  }

  return best;
}
