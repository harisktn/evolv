import { copyBrain, createBrain } from "./brain";
import {
  copyBodyGenes,
  createBodyGenes,
  maxHealthCapacity,
  maxOxygenCapacity,
} from "./bodyGenes";
import { tileAt } from "../state/createWorld";
import {
  CREATURE_RADIUS,
  MEMORY_SLOT_COUNT,
  type BodyGenes,
  type Brain,
  type Creature,
  type World,
} from "../state/types";

export type SavedCreatureTemplate = {
  sourceId: number;
  brain: Brain;
  body: BodyGenes;
};

export function saveCreatureTemplate(creature: Creature): SavedCreatureTemplate {
  return {
    sourceId: creature.id,
    brain: copyBrain(creature.brain),
    body: copyBodyGenes(creature.body),
  };
}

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

function occupiedNear(
  creatures: Creature[],
  x: number,
  y: number,
  minDist: number,
): boolean {
  const r2 = minDist * minDist;
  for (const c of creatures) {
    if (!c.alive) continue;
    const dx = c.x - x;
    const dy = c.y - y;
    if (dx * dx + dy * dy < r2) return true;
  }
  return false;
}

function makeCreature(
  id: number,
  x: number,
  y: number,
  rng: () => number,
  template: SavedCreatureTemplate | null,
): Creature {
  const body = template
    ? copyBodyGenes(template.body)
    : createBodyGenes(rng);
  const brain = template ? copyBrain(template.brain) : createBrain(rng);
  const maxHp = maxHealthCapacity(body);
  const maxO2 = maxOxygenCapacity(body);
  return {
    id,
    x,
    y,
    heading: rng() * Math.PI * 2,
    energy: 0.7 + rng() * 0.3,
    health: maxHp,
    oxygen: maxO2,
    alive: true,
    age: 0,
    gestation: -1,
    mateBrain: null,
    mateBody: null,
    mateCostMult: 1,
    brain,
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

/**
 * Stamp creatures onto walkable tile centers inside the brush.
 * Skips spots that already have a nearby living creature.
 */
export function paintAddCreatures(
  world: World,
  creatures: Creature[],
  worldX: number,
  worldY: number,
  radiusTiles: number,
  nextId: { value: number },
  rng: () => number,
  template: SavedCreatureTemplate | null,
): number {
  const r = Math.max(0.05, radiusTiles);
  const r2 = r * r;
  const minTx = Math.max(0, Math.floor(worldX - r));
  const maxTx = Math.min(world.width - 1, Math.ceil(worldX + r));
  const minTy = Math.max(0, Math.floor(worldY - r));
  const maxTy = Math.min(world.height - 1, Math.ceil(worldY + r));
  const minDist = CREATURE_RADIUS * 2.2;
  let added = 0;

  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      const cx = (tx + 0.5) * world.tileSize;
      const cy = (ty + 0.5) * world.tileSize;
      const dx = cx - worldX;
      const dy = cy - worldY;
      if (dx * dx + dy * dy > r2) continue;
      if (!walkable(world, cx, cy)) continue;
      if (occupiedNear(creatures, cx, cy, minDist)) continue;
      creatures.push(makeCreature(nextId.value++, cx, cy, rng, template));
      added += 1;
    }
  }
  return added;
}

/** Remove living creatures whose centers fall inside the brush. */
export function paintEraseCreatures(
  creatures: Creature[],
  worldX: number,
  worldY: number,
  radiusTiles: number,
): number {
  const r = Math.max(0.05, radiusTiles);
  const r2 = r * r;
  let removed = 0;
  for (const c of creatures) {
    if (!c.alive) continue;
    const dx = c.x - worldX;
    const dy = c.y - worldY;
    if (dx * dx + dy * dy > r2) continue;
    c.alive = false;
    removed += 1;
  }
  return removed;
}
