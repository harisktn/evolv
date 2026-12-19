import type { BodyGenes } from "../sim/bodyGenes";
export type { BodyGenes };

export const KIND_LAND = 0;
export const KIND_WATER = 1;
export const KIND_ROCK = 2;

export type TileKind = "land" | "water" | "rock";

export const U8_TO_TILE_KIND: readonly TileKind[] = ["land", "water", "rock"];

export function tileKindToU8(kind: TileKind): number {
  if (kind === "water") return KIND_WATER;
  if (kind === "rock") return KIND_ROCK;
  return KIND_LAND;
}

export type Tile = {
  kind: TileKind;
  /** Available food energy on this tile. Always 0 for rock. */
  food: number;
};

export type World = {
  width: number;
  height: number;
  /** World units per tile edge. Creature positions will be continuous in these units. */
  tileSize: number;
  /** Row-major tile kinds: 0 = land, 1 = water, 2 = rock. */
  kinds: Uint8Array;
  /** Row-major tile food in [0, FOOD_MAX]. Always 0 for rock. */
  foods: Float32Array;
};

export type Brain = {
  /** hidden × (inputs + 1 bias) row-major */
  w1: Float64Array;
  /** outputs × (hidden + 1 bias) row-major */
  w2: Float64Array;
};

export type Creature = {
  id: number;
  x: number;
  y: number;
  heading: number; // radians
  energy: number; // 0..1
  /** Absolute health; max is maxHealthCapacity(body). */
  health: number;
  /** Absolute oxygen; max is maxOxygenCapacity(body). */
  oxygen: number;
  alive: boolean;
  /** Ticks this creature has been alive. */
  age: number;
  /** Ticks completed while gestating; -1 = not pregnant. */
  gestation: number;
  /** Partner genome snapshot at conception (sexual only). */
  mateBrain: Brain | null;
  mateBody: BodyGenes | null;
  /** Birth energy multiplier locked in at conception (1 when not pregnant). */
  mateCostMult: number;
  brain: Brain;
  body: BodyGenes;
  /**
   * Gated scratchpad memory (−1..1). Fed as inputs; updated from outputs
   * only when the matching write-gate is positive.
   */
  memory: Float64Array;
  /** Last brain outputs, for UI. */
  lastSpeed: number;
  lastTurn: number;
  lastEat: number;
  lastGestate: number;
  /** Last spike length in world units (0 = retracted). */
  lastSpike: number;
  /** Body color 0..1, set by brain each tick. */
  colorR: number;
  colorG: number;
  colorB: number;
};

export type State = {
  tick: number;
  world: World;
  creatures: Creature[];
  nextCreatureId: number;
};

export const FOOD_MAX = 1;

export const CREATURE_RADIUS = 0.375;
export const LOOK_DISTANCE = 1;
export const EYE_SIDE_ANGLE = (30 * Math.PI) / 180;
export const TURN_MAX = (20 * Math.PI) / 180;
/** Max world-units moved per tick at |speed| = 1. */
export const SPEED_SCALE = 0.36;

export const MEMORY_SLOT_COUNT = 4;
/** energy, health, oxygen, gestation, 4 eyes × 8, memory×4 */
export const INPUT_COUNT = 40;
export const HIDDEN_COUNT = 12;
/**
 * speed, turn, eat, gestate, spike, R, G, B,
 * then memory value×4 + write gate×4 (gate>0 ⇒ store value).
 */
export const OUTPUT_COUNT = 16;
/** Output index of first memory value (gates follow immediately after). */
export const MEMORY_VALUE_OUT0 = 8;
export const MEMORY_GATE_OUT0 = 12;

/** Spike reaches up to this far from creature center, forward only. */
export const SPIKE_MAX_LENGTH = 1;
/** Base energy cost X; full extension costs 2X per tick. */
export const SPIKE_COST_X = 0.006;
/** Flat health damage per tick while the spike line hits a body. */
export const SPIKE_DAMAGE = 0.06;

/** Movement multiplier while on water. */
export const WATER_SPEED_FACTOR = 0.45;
export const OXYGEN_DRAIN_WATER = 0.012;
export const OXYGEN_REGEN_LAND = 0.05;

export const GESTATION_DURATION = 200;
/**
 * Brain geneticDistance above this blocks mating (0..1 scale used by eyes / relatedness).
 * Random strangers are often ~0.3; close kin are much lower.
 */
export const MAX_MATE_GENETIC_DISTANCE = 0.35;
/** Extra energy drain each tick while pregnant. */
export const GESTATION_ENERGY_DRAIN = 0.0035;
export const GESTATION_MIN_ENERGY_TO_START = 0.55;
export const GESTATION_MISCARRIAGE_ENERGY = 0.12;
/** Energy removed from parent at birth. */
export const BIRTH_ENERGY_COST = 0.3;
/** Fraction of birth cost given to the child. */
export const BIRTH_ENERGY_TO_CHILD = 0.7;

export const INITIAL_CREATURE_COUNT = 1000;
