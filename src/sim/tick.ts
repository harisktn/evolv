import { tileAt } from "../state/createWorld";
import {
  BIRTH_ENERGY_COST,
  FOOD_MAX,
  GESTATION_DURATION,
  GESTATION_ENERGY_DRAIN,
  GESTATION_MISCARRIAGE_ENERGY,
  INPUT_COUNT,
  KIND_ROCK,
  KIND_WATER,
  MEMORY_GATE_OUT0,
  MEMORY_SLOT_COUNT,
  MEMORY_VALUE_OUT0,
  OXYGEN_DRAIN_WATER,
  OXYGEN_REGEN_LAND,
  OUTPUT_COUNT,
  SPEED_SCALE,
  TURN_MAX,
  WATER_SPEED_FACTOR,
  type Creature,
  type State,
  type World,
} from "../state/types";
import { worldParams } from "../state/worldParams";
import {
  maxHealthCapacity,
  maxOxygenCapacity,
  statMultiplier,
} from "./bodyGenes";
import { forward } from "./brain";
import { resolveMutualMating } from "./mate";
import { birthChild } from "./reproduce";
import { senseCreature } from "./sense";
import { applySpikeDamage, spikeLengthAndCost } from "./spike";
import { buildSpatialGrid, type SpatialGrid } from "./spatialGrid";
import { tickWasm } from "./wasmBridge";

/** Baseline food regen; scaled by landRegen / waterRegen world params. */
const FOOD_REGEN_PER_TICK = 0.00025;
const IDLE_ENERGY_COST = 0.0008;
const MOVE_ENERGY_COST = 0.0075;
const EAT_RATE = 0.04;
const EAT_EFFICIENCY = 0.85;
const HEALTH_RECOVER = 0.003;
const HEALTH_DECAY_LOW = 0.004;
const HEALTH_DECAY_EMPTY = 0.012;

function worldPointWalkable(world: World, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= world.width * world.tileSize || y >= world.height * world.tileSize) {
    return false;
  }
  const tile = tileAt(
    world,
    Math.floor(x / world.tileSize),
    Math.floor(y / world.tileSize),
  );
  return !!tile && tile.kind !== "rock";
}

/** Roughly half the creature's energy fertilizes the tile under it. */
function depositDeathEnergy(
  world: World,
  foods: Float32Array,
  creature: Creature,
): void {
  const tx = Math.floor(creature.x / world.tileSize);
  const ty = Math.floor(creature.y / world.tileSize);
  if (tx < 0 || ty < 0 || tx >= world.width || ty >= world.height) return;
  const idx = ty * world.width + tx;
  if (world.kinds[idx] === KIND_ROCK) return;
  foods[idx] = Math.min(FOOD_MAX, foods[idx]! + creature.energy * 0.5);
}

function killCreature(
  world: World,
  foods: Float32Array,
  creature: Creature,
  opts: { depositToGround?: boolean } = {},
): void {
  if (!creature.alive) return;
  const depositToGround = opts.depositToGround ?? true;
  if (depositToGround) depositDeathEnergy(world, foods, creature);
  creature.alive = false;
  creature.health = 0;
  creature.gestation = -1;
  creature.mateBrain = null;
  creature.mateBody = null;
  creature.mateCostMult = 1;
  creature.lastSpike = 0;
}

/** Sense, move, metabolism. Spike intent stored; damage applied in a later pass. */
function stepCreature(
  world: World,
  foods: Float32Array,
  grid: SpatialGrid,
  creature: Creature,
  inputs: Float64Array,
  outputs: Float64Array,
  newborns: Creature[],
  nextId: { value: number },
  spikeIntent: { norm: number },
): void {
  if (!creature.alive) return;

  creature.age = (creature.age ?? 0) + 1;
  const lifespan = worldParams.lifespan;
  if (lifespan > 0 && creature.age >= lifespan) {
    killCreature(world, foods, creature);
    return;
  }

  senseCreature(world, grid, creature, inputs);
  forward(creature.brain, inputs, outputs);

  const speed = outputs[0]!;
  const turn = outputs[1]! * TURN_MAX;
  const eat = Math.max(0, outputs[2]!);
  const gestate = outputs[3]!;
  spikeIntent.norm = Math.max(0, outputs[4]!);
  // tanh [-1,1] → color [0,1]
  creature.colorR = (outputs[5]! + 1) * 0.5;
  creature.colorG = (outputs[6]! + 1) * 0.5;
  creature.colorB = (outputs[7]! + 1) * 0.5;

  // Gated memory: gate>0 writes value into the slot; otherwise keep prior value.
  for (let i = 0; i < MEMORY_SLOT_COUNT; i++) {
    if (outputs[MEMORY_GATE_OUT0 + i]! > 0) {
      creature.memory[i] = outputs[MEMORY_VALUE_OUT0 + i]!;
    }
  }

  creature.lastSpeed = speed;
  creature.lastTurn = turn;
  creature.lastEat = eat;
  creature.lastGestate = gestate;

  const startTx = Math.floor(creature.x / world.tileSize);
  const startTy = Math.floor(creature.y / world.tileSize);
  const leavingWater = world.kinds[startTy * world.width + startTx] === KIND_WATER;

  creature.heading += turn;

  const moveGene = leavingWater
    ? creature.body.waterSpeed
    : creature.body.landSpeed;
  const terrainFactor = leavingWater
    ? WATER_SPEED_FACTOR / Math.max(1e-6, worldParams.waterImpedance)
    : 1 / Math.max(1e-6, worldParams.landImpedance);
  const moveScale =
    SPEED_SCALE * statMultiplier(moveGene) * terrainFactor;
  const nx = creature.x + Math.cos(creature.heading) * speed * moveScale;
  const ny = creature.y + Math.sin(creature.heading) * speed * moveScale;
  if (worldPointWalkable(world, nx, ny)) {
    creature.x = nx;
    creature.y = ny;
  }

  const maxO2 = maxOxygenCapacity(creature.body);
  const footTx = Math.floor(creature.x / world.tileSize);
  const footTy = Math.floor(creature.y / world.tileSize);
  if (world.kinds[footTy * world.width + footTx] === KIND_WATER) {
    const drain =
      OXYGEN_DRAIN_WATER *
      Math.max(0, worldParams.waterOxygenDepletion);
    creature.oxygen = Math.max(0, creature.oxygen - drain);
  } else {
    creature.oxygen = Math.min(maxO2, creature.oxygen + OXYGEN_REGEN_LAND);
  }
  if (creature.oxygen <= 0) {
    killCreature(world, foods, creature);
    creature.oxygen = 0;
    return;
  }

  const spike = spikeLengthAndCost(spikeIntent.norm);
  creature.lastSpike = spike.length;

  let energy = creature.energy;
  energy -= IDLE_ENERGY_COST;
  energy -= MOVE_ENERGY_COST * Math.abs(speed);
  energy -= spike.energyCost;

  if (eat > 0) {
    const tx = Math.floor(creature.x / world.tileSize);
    const ty = Math.floor(creature.y / world.tileSize);
    const idx = ty * world.width + tx;
    const avail = foods[idx] ?? 0;
    if (world.kinds[idx] !== KIND_ROCK && avail > 0) {
      const taken = Math.min(avail, EAT_RATE * eat);
      foods[idx] = avail - taken;
      energy += taken * EAT_EFFICIENCY;
    }
  }

  // Ongoing pregnancy only; new pairs are resolved after everyone's gestate is known.
  if (creature.gestation >= 0) {
    energy -= GESTATION_ENERGY_DRAIN;
    if (energy < GESTATION_MISCARRIAGE_ENERGY) {
      creature.gestation = -1;
      creature.mateBrain = null;
      creature.mateBody = null;
      creature.mateCostMult = 1;
    } else {
      creature.gestation += 1;
      if (creature.gestation >= GESTATION_DURATION) {
        creature.energy = Math.min(1, Math.max(0, energy));
        energy = creature.energy;
        const birthCost =
          BIRTH_ENERGY_COST * Math.max(1, creature.mateCostMult);
        if (energy >= birthCost && creature.mateBrain && creature.mateBody) {
          const child = birthChild(world, creature, nextId.value, Math.random);
          if (child) {
            nextId.value += 1;
            newborns.push(child);
          }
        } else {
          creature.gestation = -1;
          creature.mateBrain = null;
          creature.mateBody = null;
          creature.mateCostMult = 1;
        }
        energy = creature.energy;
      }
    }
  }

  energy = Math.min(1, Math.max(0, energy));
  creature.energy = energy;

  const maxHp = maxHealthCapacity(creature.body);
  let health = creature.health;
  if (energy >= 0.45) health += HEALTH_RECOVER * ((energy - 0.45) / 0.55);
  else if (energy <= 0) health -= HEALTH_DECAY_EMPTY;
  else if (energy < 0.2) health -= HEALTH_DECAY_LOW * ((0.2 - energy) / 0.2);

  creature.health = Math.min(maxHp, Math.max(0, health));
  if (creature.health <= 0) {
    killCreature(world, foods, creature);
  }
}

/** JS reference implementation (fallback if WASM is unavailable). */
export function tickJs(state: State): State {
  const { kinds, width, height, tileSize } = state.world;
  const foods = new Float32Array(state.world.foods);
  const landRegen = FOOD_REGEN_PER_TICK * Math.max(0, worldParams.landRegen);
  const waterRegen = FOOD_REGEN_PER_TICK * Math.max(0, worldParams.waterRegen);
  for (let i = 0; i < kinds.length; i++) {
    const k = kinds[i]!;
    if (k === KIND_ROCK) continue;
    foods[i] = Math.min(FOOD_MAX, foods[i]! + (k === KIND_WATER ? waterRegen : landRegen));
  }

  const world: World = { width, height, tileSize, kinds, foods };
  const creatures = state.creatures.map((c) => ({ ...c, brain: c.brain }));
  const senseGrid = buildSpatialGrid(
    creatures,
    world.width,
    world.height,
    world.tileSize,
  );
  const newborns: Creature[] = [];
  const nextId = { value: state.nextCreatureId };
  const spikeIntents = creatures.map(() => ({ norm: 0 }));

  const inputs = new Float64Array(INPUT_COUNT);
  const outputs = new Float64Array(OUTPUT_COUNT);

  for (let i = 0; i < creatures.length; i++) {
    stepCreature(
      world,
      foods,
      senseGrid,
      creatures[i]!,
      inputs,
      outputs,
      newborns,
      nextId,
      spikeIntents[i]!,
    );
  }

  // Mating pass: mutual consent using this tick's gestate outputs + post-move positions.
  const mateGrid = buildSpatialGrid(
    creatures,
    world.width,
    world.height,
    world.tileSize,
  );
  resolveMutualMating(mateGrid, creatures);

  // Combat pass with positions after movement.
  const combatGrid = mateGrid;
  for (let i = 0; i < creatures.length; i++) {
    const creature = creatures[i]!;
    if (!creature.alive || creature.lastSpike < 0.02) continue;
    applySpikeDamage(combatGrid, creature, creature.lastSpike, (victim) => {
      // Spike kill: attacker takes the victim's full energy; nothing left for the tile.
      if (creature.alive) {
        creature.energy = Math.min(1, creature.energy + victim.energy);
      }
      victim.energy = 0;
      killCreature(world, foods, victim, { depositToGround: false });
    });
  }

  const living = creatures.filter((c) => c.alive);
  if (newborns.length > 0) living.push(...newborns);

  return {
    ...state,
    tick: state.tick + 1,
    world,
    creatures: living,
    nextCreatureId: nextId.value,
  };
}

/** Prefer WASM engine; fall back to JS. */
export function tick(state: State): State {
  return tickWasm(state) ?? tickJs(state);
}

export function foodPercent(food: number): number {
  return (food / FOOD_MAX) * 100;
}
