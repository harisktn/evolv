export const BODY_STAT_KEYS = [
  "landSpeed",
  "waterSpeed",
  "oxygen",
  "maxHealth",
  "spikeDamage",
] as const;

export type BodyStatKey = (typeof BODY_STAT_KEYS)[number];

/** Point allocations (sum = HEREDITY_POINTS). Effective stat = BASE + points. */
export type BodyGenes = Record<BodyStatKey, number>;

export const HEREDITY_POINTS = 100;
export const BODY_STAT_BASE = 50;

/** Effective value in [50, 150]. */
export function effectiveStat(points: number): number {
  return BODY_STAT_BASE + points;
}

/** Multiplier vs a floor-stat creature (50): 1..3. */
export function statMultiplier(points: number): number {
  return effectiveStat(points) / BODY_STAT_BASE;
}

export function maxHealthCapacity(genes: BodyGenes): number {
  return statMultiplier(genes.maxHealth);
}

export function maxOxygenCapacity(genes: BodyGenes): number {
  return statMultiplier(genes.oxygen);
}

export function normalizeBodyGenes(genes: BodyGenes): BodyGenes {
  let sum = 0;
  for (const k of BODY_STAT_KEYS) sum += Math.max(0, genes[k]);
  if (sum <= 1e-9) {
    const even = HEREDITY_POINTS / BODY_STAT_KEYS.length;
    return {
      landSpeed: even,
      waterSpeed: even,
      oxygen: even,
      maxHealth: even,
      spikeDamage: even,
    };
  }
  const scale = HEREDITY_POINTS / sum;
  const out = {} as BodyGenes;
  for (const k of BODY_STAT_KEYS) out[k] = Math.max(0, genes[k]) * scale;
  // Fix tiny float drift on last key.
  let used = 0;
  for (let i = 0; i < BODY_STAT_KEYS.length - 1; i++) {
    const k = BODY_STAT_KEYS[i]!;
    out[k] = Math.round(out[k]! * 1000) / 1000;
    used += out[k]!;
  }
  out[BODY_STAT_KEYS[BODY_STAT_KEYS.length - 1]!] = Math.max(
    0,
    HEREDITY_POINTS - used,
  );
  return out;
}

/** Random break of 100 points across the five stats. */
export function createBodyGenes(rng: () => number): BodyGenes {
  const cuts = Array.from({ length: BODY_STAT_KEYS.length - 1 }, () => rng());
  cuts.sort((a, b) => a - b);
  const edges = [0, ...cuts, 1];
  const raw = {} as BodyGenes;
  for (let i = 0; i < BODY_STAT_KEYS.length; i++) {
    raw[BODY_STAT_KEYS[i]!] =
      (edges[i + 1]! - edges[i]!) * HEREDITY_POINTS;
  }
  return normalizeBodyGenes(raw);
}

export function copyBodyGenes(genes: BodyGenes): BodyGenes {
  return {
    landSpeed: genes.landSpeed,
    waterSpeed: genes.waterSpeed,
    oxygen: genes.oxygen,
    maxHealth: genes.maxHealth,
    spikeDamage: genes.spikeDamage,
  };
}

export function averageBodyGenes(a: BodyGenes, b: BodyGenes): BodyGenes {
  const raw = {} as BodyGenes;
  for (const k of BODY_STAT_KEYS) {
    raw[k] = (a[k] + b[k]) * 0.5;
  }
  return normalizeBodyGenes(raw);
}

export function mutateBodyGenes(
  genes: BodyGenes,
  rng: () => number,
  scale = 4,
): BodyGenes {
  const raw = copyBodyGenes(genes);
  for (const k of BODY_STAT_KEYS) {
    raw[k] += (rng() * 2 - 1) * scale;
    if (rng() < 0.05) raw[k] += (rng() * 2 - 1) * scale * 3;
  }
  return normalizeBodyGenes(raw);
}
