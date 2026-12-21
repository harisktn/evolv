import { copyBrain, createBrain } from "../sim/brain";
import {
  copyBodyGenes,
  createBodyGenes,
  maxHealthCapacity,
  maxOxygenCapacity,
} from "../sim/bodyGenes";
import type { SavedCreatureTemplate } from "../sim/paintCreatures";
import {
  CREATURE_RADIUS,
  INITIAL_CREATURE_COUNT,
  KIND_LAND,
  KIND_ROCK,
  MEMORY_SLOT_COUNT,
  type Creature,
  type World,
} from "./types";

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pick a random walkable tile index without allocating a 25M-element list on huge maps. */
function collectWalkableIndices(world: World): Uint32Array {
  const { kinds } = world;
  let walkable = 0;
  for (let i = 0; i < kinds.length; i++) {
    if (kinds[i] !== KIND_ROCK) walkable++;
  }
  const out = new Uint32Array(walkable);
  let w = 0;
  for (let i = 0; i < kinds.length; i++) {
    if (kinds[i] !== KIND_ROCK) out[w++] = i;
  }
  return out;
}

function collectSpawnIndices(world: World, landOnly: boolean): Uint32Array {
  const { kinds } = world;
  let n = 0;
  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i]!;
    if (landOnly ? kind === KIND_LAND : kind !== KIND_ROCK) n++;
  }
  const out = new Uint32Array(n);
  let w = 0;
  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i]!;
    if (landOnly ? kind === KIND_LAND : kind !== KIND_ROCK) out[w++] = i;
  }
  return out;
}

function shuffleIndices(indices: Uint32Array, rng: () => number): void {
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = indices[i]!;
    indices[i] = indices[j]!;
    indices[j] = tmp;
  }
}

export function spawnCreatures(
  world: World,
  count = INITIAL_CREATURE_COUNT,
  seed = 2,
  startId = 1,
  template: SavedCreatureTemplate | null = null,
  landOnly = false,
  spread = false,
): { creatures: Creature[]; nextCreatureId: number } {
  const rng = mulberry32(seed);
  const { width, height, tileSize, kinds } = world;
  const total = width * height;
  if (total === 0) {
    return { creatures: [], nextCreatureId: startId };
  }

  const canSpawn = (kind: number) =>
    landOnly ? kind === KIND_LAND : kind !== KIND_ROCK;

  let fallbackWalkable: Uint32Array | null = null;
  let attemptsLeft = count * 64 + 1024;
  const creatures: Creature[] = [];
  let nextId = startId;

  if (spread) {
    fallbackWalkable = landOnly
      ? collectSpawnIndices(world, true)
      : collectWalkableIndices(world);
    if (fallbackWalkable.length === 0) {
      return { creatures: [], nextCreatureId: startId };
    }
    shuffleIndices(fallbackWalkable, rng);
  }

  for (let i = 0; i < count; i++) {
    let idx = -1;
    if (spread && fallbackWalkable !== null) {
      idx = fallbackWalkable[i % fallbackWalkable.length]!;
    } else if (fallbackWalkable === null) {
      while (attemptsLeft > 0) {
        attemptsLeft--;
        const cand = Math.floor(rng() * total);
        if (canSpawn(kinds[cand]!)) {
          idx = cand;
          break;
        }
      }
      if (idx === -1) {
        fallbackWalkable = landOnly
          ? collectSpawnIndices(world, true)
          : collectWalkableIndices(world);
        if (fallbackWalkable.length === 0) break;
      }
    }
    if (idx === -1 && fallbackWalkable !== null) {
      idx = fallbackWalkable[Math.floor(rng() * fallbackWalkable.length)]!;
    }
    const ty = Math.floor(idx / width);
    const tx = idx - ty * width;
    const spot = {
      x: (tx + 0.5) * tileSize,
      y: (ty + 0.5) * tileSize,
    };
    const jx = (rng() - 0.5) * (tileSize - CREATURE_RADIUS * 2);
    const jy = (rng() - 0.5) * (tileSize - CREATURE_RADIUS * 2);
    const body = template ? copyBodyGenes(template.body) : createBodyGenes(rng);
    const maxHp = maxHealthCapacity(body);
    const maxO2 = maxOxygenCapacity(body);
    creatures.push({
      id: nextId++,
      x: spot.x + jx,
      y: spot.y + jy,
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
      brain: template ? copyBrain(template.brain) : createBrain(rng),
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
    });
  }

  return { creatures, nextCreatureId: nextId };
}
