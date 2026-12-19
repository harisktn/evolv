/**
 * Live world multipliers. 1 = current baseline behavior.
 * Impedance divides move speed (higher = slower); rates multiply drains/regen.
 */
export type WorldParams = {
  /** Multiplier on base food regen for land tiles. */
  landRegen: number;
  /** Multiplier on base food regen for water tiles. */
  waterRegen: number;
  /** Multiplier on water oxygen drain. */
  waterOxygenDepletion: number;
  /** Divides land move speed (1 = baseline). */
  landImpedance: number;
  /** Divides water move speed after WATER_SPEED_FACTOR (1 = baseline). */
  waterImpedance: number;
  /**
   * Max brain geneticDistance allowed for mating (0..1).
   * Default matches MAX_MATE_GENETIC_DISTANCE; 1 ≈ no barrier.
   */
  maxMateDistance: number;
  /** Genetic distance below this uses 1× mating energy. */
  mateCostFreeDistance: number;
  /** Mating/birth energy multiplier at maxMateDistance. */
  mateCostAtMax: number;
  /**
   * Max ticks a creature may live. 0 = unlimited (baseline).
   * Creatures die when `age >= lifespan`.
   */
  lifespan: number;
};

export const DEFAULT_WORLD_PARAMS: WorldParams = {
  landRegen: 1,
  waterRegen: 1,
  waterOxygenDepletion: 1,
  landImpedance: 1,
  waterImpedance: 1,
  maxMateDistance: 0.35,
  mateCostFreeDistance: 0.05,
  mateCostAtMax: 3,
  lifespan: 0,
};

/** Mutated by UI; read each tick. Changing these does not reset the world. */
export const worldParams: WorldParams = { ...DEFAULT_WORLD_PARAMS };

export function setWorldParam<K extends keyof WorldParams>(
  key: K,
  value: number,
): void {
  worldParams[key] = value;
}
