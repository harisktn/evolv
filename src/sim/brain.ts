import {
  HIDDEN_COUNT,
  INPUT_COUNT,
  OUTPUT_COUNT,
  type Brain,
} from "../state/types";

function randWeight(rng: () => number): number {
  return rng() * 2 - 1;
}

export function createBrain(rng: () => number): Brain {
  const w1 = new Float64Array(HIDDEN_COUNT * (INPUT_COUNT + 1));
  const w2 = new Float64Array(OUTPUT_COUNT * (HIDDEN_COUNT + 1));
  for (let i = 0; i < w1.length; i++) w1[i] = randWeight(rng);
  for (let i = 0; i < w2.length; i++) w2[i] = randWeight(rng);
  return { w1, w2 };
}

function mutateArray(src: Float64Array, rng: () => number, scale: number): Float64Array {
  const out = new Float64Array(src.length);
  for (let i = 0; i < src.length; i++) {
    let w = src[i]!;
    if (rng() < 0.08) {
      w += (rng() * 2 - 1) * scale * 3;
    } else {
      w += (rng() * 2 - 1) * scale;
    }
    out[i] = Math.max(-3, Math.min(3, w));
  }
  return out;
}

export function copyBrain(brain: Brain): Brain {
  return {
    w1: new Float64Array(brain.w1),
    w2: new Float64Array(brain.w2),
  };
}

export function averageBrains(a: Brain, b: Brain): Brain {
  const w1 = new Float64Array(a.w1.length);
  const w2 = new Float64Array(a.w2.length);
  for (let i = 0; i < w1.length; i++) w1[i] = (a.w1[i]! + b.w1[i]!) * 0.5;
  for (let i = 0; i < w2.length; i++) w2[i] = (a.w2[i]! + b.w2[i]!) * 0.5;
  return { w1, w2 };
}

export function mutateBrain(parent: Brain, rng: () => number, scale = 0.12): Brain {
  return {
    w1: mutateArray(parent.w1, rng, scale),
    w2: mutateArray(parent.w2, rng, scale),
  };
}

/** Writes outputs into `out` (each in [-1, 1]). */
export function forward(brain: Brain, inputs: Float64Array, out: Float64Array): void {
  const hidden = new Float64Array(HIDDEN_COUNT);

  for (let j = 0; j < HIDDEN_COUNT; j++) {
    const row = j * (INPUT_COUNT + 1);
    let sum = brain.w1[row + INPUT_COUNT]!; // bias
    for (let i = 0; i < INPUT_COUNT; i++) {
      sum += brain.w1[row + i]! * inputs[i]!;
    }
    hidden[j] = Math.tanh(sum);
  }

  for (let k = 0; k < OUTPUT_COUNT; k++) {
    const row = k * (HIDDEN_COUNT + 1);
    let sum = brain.w2[row + HIDDEN_COUNT]!; // bias
    for (let j = 0; j < HIDDEN_COUNT; j++) {
      sum += brain.w2[row + j]! * hidden[j]!;
    }
    out[k] = Math.tanh(sum);
  }
}
