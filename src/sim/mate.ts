import { copyBrain } from "./brain";
import { copyBodyGenes } from "./bodyGenes";
import { geneticDistance } from "./genetics";
import { mateCostMultiplier } from "./mateCost";
import {
  BIRTH_ENERGY_COST,
  EYE_SIDE_ANGLE,
  GESTATION_ENERGY_DRAIN,
  GESTATION_MIN_ENERGY_TO_START,
  LOOK_DISTANCE,
  type Creature,
} from "../state/types";
import { findCreatureAtPoint, type SpatialGrid } from "./spatialGrid";

function wrapHeading(h: number): number {
  const tau = Math.PI * 2;
  h %= tau;
  if (h < 0) h += tau;
  return h;
}

function eyePoints(self: Creature): { x: number; y: number }[] {
  const heading = wrapHeading(self.heading);
  return [
    { x: self.x, y: self.y },
    {
      x: self.x + Math.cos(heading) * LOOK_DISTANCE,
      y: self.y + Math.sin(heading) * LOOK_DISTANCE,
    },
    {
      x: self.x + Math.cos(heading - EYE_SIDE_ANGLE) * LOOK_DISTANCE,
      y: self.y + Math.sin(heading - EYE_SIDE_ANGLE) * LOOK_DISTANCE,
    },
    {
      x: self.x + Math.cos(heading + EYE_SIDE_ANGLE) * LOOK_DISTANCE,
      y: self.y + Math.sin(heading + EYE_SIDE_ANGLE) * LOOK_DISTANCE,
    },
  ];
}

/** True if any of viewer's eyes cover target's body. */
export function canSee(
  grid: SpatialGrid,
  viewer: Creature,
  target: Creature,
): boolean {
  if (!viewer.alive || !target.alive || viewer.id === target.id) return false;
  for (const eye of eyePoints(viewer)) {
    const hit = findCreatureAtPoint(grid, eye.x, eye.y, viewer.id);
    if (hit && hit.id === target.id) return true;
  }
  return false;
}

/**
 * Mutual-consent mating after everyone's gestate output is known for this tick.
 * Both must see each other and have gestate > 0.
 * Lower gestate signal carries; equal signals → no pregnancy.
 */
export function resolveMutualMating(
  grid: SpatialGrid,
  creatures: Creature[],
): void {
  const paired = new Set<number>();

  const order = creatures
    .map((_, i) => i)
    .sort((ia, ib) => creatures[ia]!.id - creatures[ib]!.id);

  for (const ia of order) {
    const a = creatures[ia]!;
    if (!a.alive || a.gestation >= 0 || paired.has(a.id)) continue;
    if (a.lastGestate <= 0) continue;

    let best: Creature | null = null;
    let bestD = Infinity;
    for (const eye of eyePoints(a)) {
      const b = findCreatureAtPoint(grid, eye.x, eye.y, a.id);
      if (!b || !b.alive || b.gestation >= 0 || paired.has(b.id)) continue;
      if (b.lastGestate <= 0) continue;
      if (!canSee(grid, b, a)) continue;
      const geneD = geneticDistance(a.brain, b.brain);
      if (mateCostMultiplier(geneD) == null) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    if (!best) continue;

    const ga = a.lastGestate;
    const gb = best.lastGestate;
    if (ga === gb) continue; // tie → nothing

    const carrier = ga < gb ? a : best;
    const donor = carrier === a ? best : a;

    // Already pregnant creatures cannot carry again or sire (donate genome).
    if (carrier.gestation >= 0 || donor.gestation >= 0) continue;

    const geneD = geneticDistance(carrier.brain, donor.brain);
    const costMult = mateCostMultiplier(geneD);
    if (costMult == null) continue;

    const birthCommitment = BIRTH_ENERGY_COST * costMult;
    const minEnergy = Math.max(
      GESTATION_MIN_ENERGY_TO_START,
      birthCommitment,
    );
    if (carrier.energy < minEnergy) continue;

    carrier.gestation = 0;
    carrier.mateBrain = copyBrain(donor.brain);
    carrier.mateBody = copyBodyGenes(donor.body);
    carrier.mateCostMult = costMult;
    carrier.energy = Math.max(
      0,
      carrier.energy - GESTATION_ENERGY_DRAIN * costMult,
    );

    paired.add(a.id);
    paired.add(best.id);
  }
}
