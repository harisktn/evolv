import type { Brain, Creature } from "../state/types";

/** Flatten brain weights into one vector (the heritable genome). */
export function brainVector(brain: Brain): Float64Array {
  const out = new Float64Array(brain.w1.length + brain.w2.length);
  out.set(brain.w1, 0);
  out.set(brain.w2, brain.w1.length);
  return out;
}

/** Mean absolute weight difference, normalized roughly to ~0..1 for typical weights. */
export function geneticDistance(a: Brain, b: Brain): number {
  const va = brainVector(a);
  const vb = brainVector(b);
  let sum = 0;
  for (let i = 0; i < va.length; i++) {
    sum += Math.abs(va[i]! - vb[i]!);
  }
  const meanAbs = sum / va.length;
  // Weights are roughly in [-3, 3]; map into a softer 0..1-ish range.
  return Math.min(1, meanAbs / 2);
}

export type GenePoint = {
  id: number;
  x: number;
  y: number;
};

/**
 * Project living creatures into 2D by PCA on brain weights.
 * Nearby points ⇒ similar genomes (clusters = related lineages).
 */
export function projectCreaturesByGenetics(creatures: Creature[]): GenePoint[] {
  const living = creatures.filter((c) => c.alive);
  if (living.length === 0) return [];

  const vectors = living.map((c) => brainVector(c.brain));
  const n = vectors.length;
  const dim = vectors[0]!.length;

  const mean = new Float64Array(dim);
  for (const v of vectors) {
    for (let i = 0; i < dim; i++) mean[i]! += v[i]!;
  }
  for (let i = 0; i < dim; i++) mean[i]! /= n;

  const centered = vectors.map((v) => {
    const c = new Float64Array(dim);
    for (let i = 0; i < dim; i++) c[i] = v[i]! - mean[i]!;
    return c;
  });

  if (n === 1) {
    return [{ id: living[0]!.id, x: 0, y: 0 }];
  }

  const pc1 = powerIteration(centered, dim, null);
  const pc2 = powerIteration(centered, dim, pc1);

  const pts: GenePoint[] = centered.map((v, i) => ({
    id: living[i]!.id,
    x: dot(v, pc1),
    y: dot(v, pc2),
  }));

  // Calibrate so Euclidean distance in this plane ≈ geneticDistance on average.
  let sumEuclid = 0;
  let sumGene = 0;
  let pairs = 0;
  const nPairsTarget = Math.min(2500, (n * (n - 1)) / 2);
  const stride = Math.max(1, Math.floor(((n * (n - 1)) / 2) / nPairsTarget));
  let seen = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (seen++ % stride !== 0) continue;
      const dx = pts[i]!.x - pts[j]!.x;
      const dy = pts[i]!.y - pts[j]!.y;
      sumEuclid += Math.hypot(dx, dy);
      sumGene += geneticDistance(living[i]!.brain, living[j]!.brain);
      pairs += 1;
    }
  }
  const calib =
    pairs > 0 && sumEuclid > 1e-12 ? sumGene / sumEuclid : 1;
  for (const p of pts) {
    p.x *= calib;
    p.y *= calib;
  }
  return pts;
}

export function meanNearestGeneticDistance(creatures: Creature[]): number | null {
  const living = creatures.filter((c) => c.alive);
  if (living.length < 2) return null;

  let total = 0;
  for (let i = 0; i < living.length; i++) {
    let best = Infinity;
    for (let j = 0; j < living.length; j++) {
      if (i === j) continue;
      const d = geneticDistance(living[i]!.brain, living[j]!.brain);
      if (d < best) best = d;
    }
    total += best;
  }
  return total / living.length;
}

function dot(a: Float64Array, b: Float64Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

function norm(v: Float64Array): number {
  return Math.sqrt(dot(v, v)) || 1;
}

/** Leading eigenvector of X^T X via power iteration on feature space (dim-sized). */
function powerIteration(
  centered: Float64Array[],
  dim: number,
  orthogonalTo: Float64Array | null,
): Float64Array {
  let v = new Float64Array(dim);
  for (let i = 0; i < dim; i++) v[i] = Math.sin(i * 12.9898) * 0.5 + 0.5;
  if (orthogonalTo) {
    const proj = dot(v, orthogonalTo);
    for (let i = 0; i < dim; i++) v[i]! -= proj * orthogonalTo[i]!;
  }
  let nrm = norm(v);
  for (let i = 0; i < dim; i++) v[i]! /= nrm;

  for (let iter = 0; iter < 12; iter++) {
    const w = new Float64Array(dim);
    // w = X^T X v = sum_i (x_i · v) x_i
    for (const x of centered) {
      const coeff = dot(x, v);
      for (let i = 0; i < dim; i++) w[i]! += coeff * x[i]!;
    }
    if (orthogonalTo) {
      const proj = dot(w, orthogonalTo);
      for (let i = 0; i < dim; i++) w[i]! -= proj * orthogonalTo[i]!;
    }
    nrm = norm(w);
    for (let i = 0; i < dim; i++) v[i] = w[i]! / nrm;
  }
  return v;
}
