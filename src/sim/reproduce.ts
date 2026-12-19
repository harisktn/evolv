import { averageBrains, mutateBrain } from "./brain";
import {
  averageBodyGenes,
  maxHealthCapacity,
  maxOxygenCapacity,
  mutateBodyGenes,
} from "./bodyGenes";
import { tileAt } from "../state/createWorld";
import {
  BIRTH_ENERGY_COST,
  BIRTH_ENERGY_TO_CHILD,
  CREATURE_RADIUS,
  GESTATION_DURATION,
  MEMORY_SLOT_COUNT,
  type Creature,
  type World,
} from "../state/types";

function walkable(world: World, x: number, y: number): boolean {
  if (
    x < 0 ||
    y < 0 ||
    x >= world.width * world.tileSize ||
    y >= world.height * world.tileSize
  ) {
    return false;
  }
  const tile = tileAt(
    world,
    Math.floor(x / world.tileSize),
    Math.floor(y / world.tileSize),
  );
  return !!tile && tile.kind !== "rock";
}

function findBirthSpot(world: World, parent: Creature, rng: () => number): { x: number; y: number } {
  const dist = CREATURE_RADIUS * 2.4;
  for (let attempt = 0; attempt < 12; attempt++) {
    const angle = parent.heading + Math.PI + (rng() - 0.5) * Math.PI;
    const x = parent.x + Math.cos(angle) * dist;
    const y = parent.y + Math.sin(angle) * dist;
    if (walkable(world, x, y)) return { x, y };
  }
  return { x: parent.x, y: parent.y };
}

/** Sexual birth: average brain + body of parents, then mutate. */
export function birthChild(
  world: World,
  parent: Creature,
  id: number,
  rng: () => number,
): Creature | null {
  const birthCost = BIRTH_ENERGY_COST * Math.max(1, parent.mateCostMult);
  if (parent.energy < birthCost || !parent.mateBrain || !parent.mateBody) {
    parent.gestation = -1;
    parent.mateBrain = null;
    parent.mateBody = null;
    parent.mateCostMult = 1;
    return null;
  }

  const spot = findBirthSpot(world, parent, rng);
  const given = birthCost * BIRTH_ENERGY_TO_CHILD;
  parent.energy = Math.max(0, parent.energy - birthCost);
  parent.gestation = -1;

  const blendedBrain = averageBrains(parent.brain, parent.mateBrain);
  const blendedBody = averageBodyGenes(parent.body, parent.mateBody);
  parent.mateBrain = null;
  parent.mateBody = null;
  parent.mateCostMult = 1;

  const body = mutateBodyGenes(blendedBody, rng);
  const maxHp = maxHealthCapacity(body);
  const maxO2 = maxOxygenCapacity(body);

  return {
    id,
    x: spot.x,
    y: spot.y,
    heading: parent.heading + (rng() - 0.5) * 0.8,
    energy: Math.min(1, given),
    health: maxHp * (0.85 + rng() * 0.15),
    oxygen: maxO2,
    alive: true,
    age: 0,
    gestation: -1,
    mateBrain: null,
    mateBody: null,
    mateCostMult: 1,
    brain: mutateBrain(blendedBrain, rng, 0.1),
    body,
    memory: new Float64Array(MEMORY_SLOT_COUNT),
    lastSpeed: 0,
    lastTurn: 0,
    lastEat: 0,
    lastGestate: 0,
    lastSpike: 0,
    colorR: 0.5,
    colorG: 0.5,
    colorB: 0.5,
  };
}

export function gestationProgress(creature: Creature): number {
  if (creature.gestation < 0) return 0;
  return Math.min(1, creature.gestation / GESTATION_DURATION);
}
