import type { Creature, State } from "../state/types";
import { MEMORY_SLOT_COUNT } from "../state/types";
import { worldParams, type WorldParams } from "../state/worldParams";
import init, { Engine, w1_len, w2_len } from "../wasm-pkg/evolv_sim.js";

export const SCALAR_STRIDE = 24;
export const RENDER_STRIDE = 23;

export const DEFAULT_W1 = 492;
export const DEFAULT_W2 = 208;

let ready: Promise<boolean> | null = null;
let engine: Engine | null = null;
let W1 = DEFAULT_W1;
let W2 = DEFAULT_W2;

/** Bump whenever JS mutates world/creatures outside wasm tick. */
let syncGeneration = 0;
let loadedGeneration = -1;
/** True when JS creature/food mirrors may be behind WASM (burn mode). */
let jsMirrorStale = false;

/** Reused scratch buffers for main-thread light sync. */
let foodsScratch = new Float32Array(0);
let renderScratch = new Float64Array(0);
const prevMapScratch = new Map<number, Creature>();

export type TileRect = {
  x: number;
  y: number;
  w: number;
  h: number;
  /** When > 1, `foods` is sampled every `stride` tiles. */
  stride?: number;
};

export type PackedCreatures = {
  tick: number;
  nextId: number;
  count: number;
  scalars: Float64Array;
  body: Float64Array;
  w1: Float64Array;
  w2: Float64Array;
  mateW1: Float64Array;
  mateW2: Float64Array;
  mateBody: Float64Array;
};

export type PackedState = PackedCreatures & {
  width: number;
  height: number;
  tileSize: number;
  kinds: Uint8Array;
  foods: Float32Array;
};

export type PackedNewborn = {
  id: number;
  w1: Float64Array;
  w2: Float64Array;
  body: Float64Array;
};

export type LightSnapshot = {
  tick: number;
  nextId: number;
  count: number;
  /** Either full map (`width * height`) or cropped to `rect` (`rect.w * rect.h`). */
  rect?: TileRect;
  foods: Float32Array;
  render: Float64Array;
  newborns: PackedNewborn[];
};

export function invalidateWasmSim(): void {
  syncGeneration += 1;
  jsMirrorStale = false;
}

export function isWasmMirrorStale(): boolean {
  return jsMirrorStale;
}

export function ensureWasm(): Promise<boolean> {
  if (!ready) {
    ready = (async () => {
      try {
        await init();
        W1 = w1_len();
        W2 = w2_len();
        engine = new Engine();
        return true;
      } catch (err) {
        console.warn("WASM sim unavailable, using JS tick", err);
        engine = null;
        return false;
      }
    })();
  }
  return ready;
}

export function packCreatures(state: State, w1Len = W1, w2Len = W2): PackedCreatures {
  const creatures = state.creatures;
  const n = creatures.length;
  const scalars = new Float64Array(n * SCALAR_STRIDE);
  const body = new Float64Array(n * 5);
  const w1 = new Float64Array(n * w1Len);
  const w2 = new Float64Array(n * w2Len);

  let mateCount = 0;
  for (let i = 0; i < n; i++) {
    if (creatures[i]!.mateBrain && creatures[i]!.mateBody) mateCount += 1;
  }
  const mateW1 = new Float64Array(mateCount * w1Len);
  const mateW2 = new Float64Array(mateCount * w2Len);
  const mateBody = new Float64Array(mateCount * 5);
  let mateI = 0;

  for (let i = 0; i < n; i++) {
    const c = creatures[i]!;
    const s = i * SCALAR_STRIDE;
    scalars[s] = c.id;
    scalars[s + 1] = c.x;
    scalars[s + 2] = c.y;
    scalars[s + 3] = c.heading;
    scalars[s + 4] = c.energy;
    scalars[s + 5] = c.health;
    scalars[s + 6] = c.oxygen;
    scalars[s + 7] = c.alive ? 1 : 0;
    scalars[s + 8] = c.gestation;
    scalars[s + 9] = c.mateCostMult;
    scalars[s + 10] = c.lastSpeed;
    scalars[s + 11] = c.lastTurn;
    scalars[s + 12] = c.lastEat;
    scalars[s + 13] = c.lastGestate;
    scalars[s + 14] = c.lastSpike;
    scalars[s + 15] = c.colorR;
    scalars[s + 16] = c.colorG;
    scalars[s + 17] = c.colorB;
    scalars[s + 18] = c.memory[0] ?? 0;
    scalars[s + 19] = c.memory[1] ?? 0;
    scalars[s + 20] = c.memory[2] ?? 0;
    scalars[s + 21] = c.memory[3] ?? 0;
    scalars[s + 22] = c.mateBrain && c.mateBody ? 1 : 0;
    scalars[s + 23] = c.age ?? 0;

    const b = i * 5;
    body[b] = c.body.landSpeed;
    body[b + 1] = c.body.waterSpeed;
    body[b + 2] = c.body.oxygen;
    body[b + 3] = c.body.maxHealth;
    body[b + 4] = c.body.spikeDamage;

    w1.set(c.brain.w1, i * w1Len);
    w2.set(c.brain.w2, i * w2Len);

    if (c.mateBrain && c.mateBody) {
      mateW1.set(c.mateBrain.w1, mateI * w1Len);
      mateW2.set(c.mateBrain.w2, mateI * w2Len);
      const mb = mateI * 5;
      mateBody[mb] = c.mateBody.landSpeed;
      mateBody[mb + 1] = c.mateBody.waterSpeed;
      mateBody[mb + 2] = c.mateBody.oxygen;
      mateBody[mb + 3] = c.mateBody.maxHealth;
      mateBody[mb + 4] = c.mateBody.spikeDamage;
      mateI += 1;
    }
  }

  return {
    tick: state.tick,
    nextId: state.nextCreatureId,
    count: n,
    scalars,
    body,
    w1,
    w2,
    mateW1,
    mateW2,
    mateBody,
  };
}

export function creaturesTransferables(p: PackedCreatures): Transferable[] {
  return [
    p.scalars.buffer,
    p.body.buffer,
    p.w1.buffer,
    p.w2.buffer,
    p.mateW1.buffer,
    p.mateW2.buffer,
    p.mateBody.buffer,
  ];
}

export function packState(state: State, w1Len = W1, w2Len = W2): PackedState {
  const kinds = state.world.kinds.slice();
  const foods = state.world.foods.slice();
  return {
    width: state.world.width,
    height: state.world.height,
    tileSize: state.world.tileSize,
    kinds,
    foods,
    ...packCreatures(state, w1Len, w2Len),
  };
}

export function unpackPackedState(packed: PackedState, w1Len = W1, w2Len = W2): State {
  const { width, height, tileSize, kinds, foods, count: n, scalars, body, w1, w2, mateW1, mateW2, mateBody } = packed;

  let mateI = 0;
  const creatures: Creature[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const s = i * SCALAR_STRIDE;
    const hasMate = scalars[s + 22]! > 0.5;
    let mateBrain = null;
    let mateBodyGenes = null;
    if (hasMate) {
      mateBrain = {
        w1: mateW1.slice(mateI * w1Len, (mateI + 1) * w1Len),
        w2: mateW2.slice(mateI * w2Len, (mateI + 1) * w2Len),
      };
      const mb = mateI * 5;
      mateBodyGenes = {
        landSpeed: mateBody[mb]!,
        waterSpeed: mateBody[mb + 1]!,
        oxygen: mateBody[mb + 2]!,
        maxHealth: mateBody[mb + 3]!,
        spikeDamage: mateBody[mb + 4]!,
      };
      mateI += 1;
    }
    const b = i * 5;
    const memory = new Float64Array(MEMORY_SLOT_COUNT);
    memory[0] = scalars[s + 18]!;
    memory[1] = scalars[s + 19]!;
    memory[2] = scalars[s + 20]!;
    memory[3] = scalars[s + 21]!;
    creatures[i] = {
      id: scalars[s]! | 0,
      x: scalars[s + 1]!,
      y: scalars[s + 2]!,
      heading: scalars[s + 3]!,
      energy: scalars[s + 4]!,
      health: scalars[s + 5]!,
      oxygen: scalars[s + 6]!,
      alive: scalars[s + 7]! > 0.5,
      age: scalars[s + 23]! | 0,
      gestation: scalars[s + 8]! | 0,
      mateCostMult: scalars[s + 9]!,
      lastSpeed: scalars[s + 10]!,
      lastTurn: scalars[s + 11]!,
      lastEat: scalars[s + 12]!,
      lastGestate: scalars[s + 13]!,
      lastSpike: scalars[s + 14]!,
      colorR: scalars[s + 15]!,
      colorG: scalars[s + 16]!,
      colorB: scalars[s + 17]!,
      memory,
      mateBrain,
      mateBody: mateBodyGenes,
      brain: {
        w1: w1.slice(i * w1Len, (i + 1) * w1Len),
        w2: w2.slice(i * w2Len, (i + 1) * w2Len),
      },
      body: {
        landSpeed: body[b]!,
        waterSpeed: body[b + 1]!,
        oxygen: body[b + 2]!,
        maxHealth: body[b + 3]!,
        spikeDamage: body[b + 4]!,
      },
    };
  }

  return {
    tick: packed.tick,
    nextCreatureId: packed.nextId,
    world: { width, height, tileSize, kinds, foods },
    creatures,
  };
}

export function dumpPackedFromEngine(eng: Engine, w1Len = W1, w2Len = W2): PackedState {
  const width = eng.width();
  const height = eng.height();
  const tileSize = eng.tile_size();
  const nTiles = width * height;
  const kinds = new Uint8Array(nTiles);
  const foods = new Float32Array(nTiles);
  eng.fill_tiles(kinds, foods);

  const n = eng.creature_count();
  const mateN = eng.mate_count();
  const scalars = new Float64Array(n * SCALAR_STRIDE);
  const body = new Float64Array(n * 5);
  const w1 = new Float64Array(n * w1Len);
  const w2 = new Float64Array(n * w2Len);
  const mateW1 = new Float64Array(mateN * w1Len);
  const mateW2 = new Float64Array(mateN * w2Len);
  const mateBody = new Float64Array(mateN * 5);
  eng.fill_creatures(scalars, body, w1, w2, mateW1, mateW2, mateBody);

  return {
    width,
    height,
    tileSize,
    tick: eng.tick_count(),
    nextId: eng.next_id(),
    count: n,
    kinds,
    foods,
    scalars,
    body,
    w1,
    w2,
    mateW1,
    mateW2,
    mateBody,
  };
}

export function packedTransferables(p: PackedState): Transferable[] {
  return [
    p.kinds.buffer,
    p.foods.buffer,
    p.scalars.buffer,
    p.body.buffer,
    p.w1.buffer,
    p.w2.buffer,
    p.mateW1.buffer,
    p.mateW2.buffer,
    p.mateBody.buffer,
  ];
}

function applyRenderToCreature(c: Creature, r: Float64Array, base: number): void {
  c.x = r[base + 1]!;
  c.y = r[base + 2]!;
  c.heading = r[base + 3]!;
  c.energy = r[base + 4]!;
  c.health = r[base + 5]!;
  c.oxygen = r[base + 6]!;
  c.alive = r[base + 7]! > 0.5;
  c.gestation = r[base + 8]! | 0;
  c.mateCostMult = r[base + 9]!;
  c.lastSpeed = r[base + 10]!;
  c.lastTurn = r[base + 11]!;
  c.lastEat = r[base + 12]!;
  c.lastGestate = r[base + 13]!;
  c.lastSpike = r[base + 14]!;
  c.colorR = r[base + 15]!;
  c.colorG = r[base + 16]!;
  c.colorB = r[base + 17]!;
  c.memory[0] = r[base + 18]!;
  c.memory[1] = r[base + 19]!;
  c.memory[2] = r[base + 20]!;
  c.memory[3] = r[base + 21]!;
  c.age = r[base + 22]! | 0;
  if (c.gestation < 0) {
    c.mateBrain = null;
    c.mateBody = null;
  }
}

export function applyLightSnapshot(state: State, snap: LightSnapshot): State {
  const dstFoods = state.world.foods;
  const srcFoods = snap.foods;
  const rect = snap.rect;
  if (rect) {
    const worldW = state.world.width;
    const worldH = state.world.height;
    const { x, y, w, h } = rect;
    const stride = Math.max(1, rect.stride ?? 1);
    if (stride === 1) {
      for (let dy = 0; dy < h; dy++) {
        const srcOff = dy * w;
        dstFoods.set(srcFoods.subarray(srcOff, srcOff + w), (y + dy) * worldW + x);
      }
    } else {
      const ow = Math.max(1, Math.ceil(w / stride));
      const oh = Math.max(1, Math.ceil(h / stride));
      for (let dy = 0; dy < oh; dy++) {
        const ty = y + dy * stride;
        if (ty < 0 || ty >= worldH) continue;
        const dstRow = ty * worldW;
        const srcOff = dy * ow;
        for (let dx = 0; dx < ow; dx++) {
          const tx = x + dx * stride;
          if (tx < 0 || tx >= worldW) continue;
          dstFoods[dstRow + tx] = srcFoods[srcOff + dx]!;
        }
      }
    }
  } else if (srcFoods.length === dstFoods.length) {
    dstFoods.set(srcFoods);
  }

  prevMapScratch.clear();
  for (let i = 0; i < state.creatures.length; i++) {
    const c = state.creatures[i]!;
    prevMapScratch.set(c.id, c);
  }

  let nbMap: Map<number, PackedNewborn> | null = null;
  if (snap.newborns.length > 0) {
    nbMap = new Map();
    for (const nb of snap.newborns) nbMap.set(nb.id, nb);
  }

  const n = snap.count;
  const render = snap.render;
  const creatures: Creature[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const base = i * RENDER_STRIDE;
    const id = render[base]! | 0;
    const existing = prevMapScratch.get(id);
    if (existing) {
      applyRenderToCreature(existing, render, base);
      creatures[i] = existing;
    } else {
      const nb = nbMap?.get(id);
      const memory = new Float64Array(MEMORY_SLOT_COUNT);
      memory[0] = render[base + 18]!;
      memory[1] = render[base + 19]!;
      memory[2] = render[base + 20]!;
        memory[3] = render[base + 21]!;
      creatures[i] = {
        id,
        x: render[base + 1]!,
        y: render[base + 2]!,
        heading: render[base + 3]!,
        energy: render[base + 4]!,
        health: render[base + 5]!,
        oxygen: render[base + 6]!,
        alive: render[base + 7]! > 0.5,
        age: render[base + 22]! | 0,
        gestation: render[base + 8]! | 0,
        mateCostMult: render[base + 9]!,
        lastSpeed: render[base + 10]!,
        lastTurn: render[base + 11]!,
        lastEat: render[base + 12]!,
        lastGestate: render[base + 13]!,
        lastSpike: render[base + 14]!,
        colorR: render[base + 15]!,
        colorG: render[base + 16]!,
        colorB: render[base + 17]!,
        memory,
        mateBrain: null,
        mateBody: null,
        brain: nb
          ? { w1: nb.w1, w2: nb.w2 }
          : { w1: new Float64Array(W1), w2: new Float64Array(W2) },
        body: nb
          ? {
              landSpeed: nb.body[0]!,
              waterSpeed: nb.body[1]!,
              oxygen: nb.body[2]!,
              maxHealth: nb.body[3]!,
              spikeDamage: nb.body[4]!,
            }
          : { landSpeed: 20, waterSpeed: 20, oxygen: 20, maxHealth: 20, spikeDamage: 20 },
      };
    }
  }
  prevMapScratch.clear();

  state.tick = snap.tick;
  state.nextCreatureId = snap.nextId;
  state.creatures = creatures;
  return state;
}

/** Light sync on main thread using reused scratch buffers (no per-tick allocation). */
function syncLight(state: State, eng: Engine): State {
  const nTiles = state.world.width * state.world.height;
  if (foodsScratch.length !== nTiles) {
    foodsScratch = new Float32Array(nTiles);
  }
  eng.fill_foods(foodsScratch);

  const n = eng.creature_count();
  const needRender = n * RENDER_STRIDE;
  if (renderScratch.length !== needRender) {
    renderScratch = new Float64Array(needRender);
  }
  eng.fill_render(renderScratch);

  let maxKnownId = -1;
  for (let i = 0; i < state.creatures.length; i++) {
    const id = state.creatures[i]!.id;
    if (id > maxKnownId) maxKnownId = id;
  }

  const newborns: PackedNewborn[] = [];
  // Engine keeps creatures sorted by ascending id; scan from end for newborns.
  for (let i = n - 1; i >= 0; i--) {
    const id = renderScratch[i * RENDER_STRIDE]! | 0;
    if (id <= maxKnownId) break;
    const w1 = new Float64Array(W1);
    const w2 = new Float64Array(W2);
    const body = new Float64Array(5);
    eng.fill_brain_at(i, w1, w2, body);
    newborns.push({ id, w1, w2, body });
  }

  applyLightSnapshot(state, {
    tick: eng.tick_count(),
    nextId: eng.next_id(),
    count: n,
    foods: foodsScratch,
    render: renderScratch,
    newborns,
  });
  jsMirrorStale = false;
  return state;
}

export function applyParamsToEngine(eng: Engine, p: WorldParams): void {
  eng.set_params(
    p.landRegen,
    p.waterRegen,
    p.waterOxygenDepletion,
    p.landImpedance,
    p.waterImpedance,
    p.maxMateDistance,
    p.mateCostFreeDistance,
    p.mateCostAtMax,
    p.lifespan ?? 0,
  );
}

function ensureLoaded(state: State, eng: Engine): void {
  if (loadedGeneration === syncGeneration) return;
  const packed = packState(state);
  eng.load(
    packed.width,
    packed.height,
    packed.tileSize,
    packed.tick,
    packed.nextId,
    packed.kinds,
    packed.foods,
    packed.count,
    packed.scalars,
    packed.body,
    packed.w1,
    packed.w2,
    packed.mateW1,
    packed.mateW2,
    packed.mateBody,
  );
  loadedGeneration = syncGeneration;
  jsMirrorStale = false;
}

/**
 * Pull full WASM state into a fresh JS State (brains, mates, tiles).
 * Use before save / relatedness so JS mirrors WASM.
 */
export function flushWasmToState(state: State): State {
  if (!engine || loadedGeneration !== syncGeneration) return state;
  applyParamsToEngine(engine, worldParams);
  const full = unpackPackedState(dumpPackedFromEngine(engine));
  jsMirrorStale = false;
  return full;
}

/** Pull render/food mirror from WASM into JS (after burn, or once per displayed frame). */
export function syncWasmToState(state: State): State {
  if (!engine || loadedGeneration !== syncGeneration) return state;
  return syncLight(state, engine);
}

export type WasmPeek = {
  tick: number;
  creatures: number;
  nextId: number;
};

export function peekWasm(): WasmPeek | null {
  if (!engine || loadedGeneration !== syncGeneration) return null;
  return {
    tick: engine.tick_count(),
    creatures: engine.creature_count(),
    nextId: engine.next_id(),
  };
}

/**
 * Burn ticks inside WASM with no JS mirror sync.
 * Returns ticks actually run, or null if WASM unavailable.
 */
export function burnWasmTicks(
  state: State,
  maxTicks: number,
  budgetMs: number,
): number | null {
  if (!engine || maxTicks <= 0) return null;
  applyParamsToEngine(engine, worldParams);
  ensureLoaded(state, engine);

  const batchSize = Math.min(64, Math.max(1, maxTicks));
  let ran = 0;
  const t0 = performance.now();
  while (ran < maxTicks) {
    if (performance.now() - t0 >= budgetMs) break;
    const n = Math.min(batchSize, maxTicks - ran);
    engine.tick_batch(n);
    ran += n;
  }
  jsMirrorStale = true;
  state.tick = engine.tick_count();
  state.nextCreatureId = engine.next_id();
  return ran;
}

/** Run N ticks in WASM and sync a light JS mirror once (display path). */
export function tickWasmBatch(state: State, count: number): State | null {
  if (!engine || count <= 0) return null;
  applyParamsToEngine(engine, worldParams);
  ensureLoaded(state, engine);
  engine.tick_batch(count);
  return syncLight(state, engine);
}

/** Run one tick in WASM and sync a light JS mirror (display path). */
export function tickWasm(state: State): State | null {
  return tickWasmBatch(state, 1);
}

export type PackedGeneRefresh = {
  tick: number;
  count: number;
  ids: Uint32Array;
  xy: Float64Array;
  nn: number | null;
};

/** PCA + nearest-neighbor gene stats from an already-loaded WASM engine. */
export function refreshGenesFromEngine(eng: Engine): PackedGeneRefresh {
  const cap = eng.creature_count();
  const ids = new Uint32Array(cap);
  const xy = new Float64Array(cap * 2);
  const nnOut = new Float64Array(1);
  const count = eng.refresh_genes(ids, xy, nnOut);
  const nnRaw = nnOut[0]!;
  return {
    tick: eng.tick_count(),
    count,
    ids: ids.subarray(0, count),
    xy: xy.subarray(0, count * 2),
    nn: Number.isFinite(nnRaw) ? nnRaw : null,
  };
}

/** Main-thread WASM gene refresh. Returns null if the engine is unavailable. */
export function refreshGenesWasm(state: State): PackedGeneRefresh | null {
  if (!engine) return null;
  applyParamsToEngine(engine, worldParams);
  ensureLoaded(state, engine);
  return refreshGenesFromEngine(engine);
}
