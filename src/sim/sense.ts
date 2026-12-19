import {
  EYE_SIDE_ANGLE,
  LOOK_DISTANCE,
  type Creature,
  type World,
} from "../state/types";
import { tileAt } from "../state/createWorld";
import {
  maxHealthCapacity,
  maxOxygenCapacity,
} from "./bodyGenes";
import { geneticDistance } from "./genetics";
import { gestationProgress } from "./reproduce";
import { findCreatureAtPoint, type SpatialGrid } from "./spatialGrid";

export type EyeSample = {
  food: number;
  creature: number;
  /** 0 if no creature; else genetic distance to the seen creature (0 ≈ kin, 1 ≈ distant). */
  geneticDist: number;
  /** Body color of seen creature; 0 if none. */
  r: number;
  g: number;
  b: number;
  water: number;
  rock: number;
};

function wrapHeading(h: number): number {
  const tau = Math.PI * 2;
  h %= tau;
  if (h < 0) h += tau;
  return h;
}

function sampleEye(
  world: World,
  grid: SpatialGrid,
  self: Creature,
  x: number,
  y: number,
): EyeSample {
  const tx = Math.floor(x / world.tileSize);
  const ty = Math.floor(y / world.tileSize);
  const tile = tileAt(world, tx, ty);

  let food = 0;
  let water = 0;
  let rock = 0;
  if (!tile) {
    rock = 1; // out of bounds ≈ impassable
  } else if (tile.kind === "rock") {
    rock = 1;
  } else if (tile.kind === "water") {
    water = 1;
    food = tile.food;
  } else {
    food = tile.food;
  }

  const other = findCreatureAtPoint(grid, x, y, self.id);
  if (!other) {
    return { food, creature: 0, geneticDist: 0, r: 0, g: 0, b: 0, water, rock };
  }
  return {
    food,
    creature: 1,
    geneticDist: geneticDistance(self.brain, other.brain),
    r: other.colorR,
    g: other.colorG,
    b: other.colorB,
    water,
    rock,
  };
}

/** Fills inputs: vitals, 4 eyes × 8, then gated memory slots. */
export function senseCreature(
  world: World,
  grid: SpatialGrid,
  creature: Creature,
  inputs: Float64Array,
): void {
  const maxHp = maxHealthCapacity(creature.body);
  const maxO2 = maxOxygenCapacity(creature.body);
  inputs[0] = creature.energy;
  inputs[1] = maxHp > 0 ? creature.health / maxHp : 0;
  inputs[2] = maxO2 > 0 ? creature.oxygen / maxO2 : 0;
  inputs[3] = gestationProgress(creature);

  const heading = wrapHeading(creature.heading);
  const eyes = [
    { x: creature.x, y: creature.y }, // underfoot
    {
      x: creature.x + Math.cos(heading) * LOOK_DISTANCE,
      y: creature.y + Math.sin(heading) * LOOK_DISTANCE,
    },
    {
      x: creature.x + Math.cos(heading - EYE_SIDE_ANGLE) * LOOK_DISTANCE,
      y: creature.y + Math.sin(heading - EYE_SIDE_ANGLE) * LOOK_DISTANCE,
    },
    {
      x: creature.x + Math.cos(heading + EYE_SIDE_ANGLE) * LOOK_DISTANCE,
      y: creature.y + Math.sin(heading + EYE_SIDE_ANGLE) * LOOK_DISTANCE,
    },
  ];

  let idx = 4;
  for (const eye of eyes) {
    const s = sampleEye(world, grid, creature, eye.x, eye.y);
    inputs[idx++] = s.food;
    inputs[idx++] = s.creature;
    inputs[idx++] = s.geneticDist;
    inputs[idx++] = s.r;
    inputs[idx++] = s.g;
    inputs[idx++] = s.b;
    inputs[idx++] = s.water;
    inputs[idx++] = s.rock;
  }

  for (let i = 0; i < creature.memory.length; i++) {
    inputs[idx++] = creature.memory[i]!;
  }
}
