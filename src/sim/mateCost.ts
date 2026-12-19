import { worldParams } from "../state/worldParams";

/**
 * Energy multiplier for mating/birth from brain genetic distance.
 * ≤ free band → 1×; at maxMateDistance → mateCostAtMax; above max → null (forbidden).
 */
export function mateCostMultiplier(geneticDist: number): number | null {
  const maxD = Math.max(1e-6, worldParams.maxMateDistance);
  const freeD = Math.min(
    Math.max(0, worldParams.mateCostFreeDistance),
    maxD,
  );
  const atMax = Math.max(1, worldParams.mateCostAtMax);

  if (geneticDist > maxD) return null;
  if (geneticDist <= freeD) return 1;
  if (freeD >= maxD) return atMax;

  const t = (geneticDist - freeD) / (maxD - freeD);
  return 1 + t * (atMax - 1);
}
