import type { WorldParams } from "../state/worldParams";
import init, { Engine, w1_len, w2_len } from "../wasm-pkg/evolv_sim.js";
import {
  applyParamsToEngine,
  dumpPackedFromEngine,
  packedTransferables,
  refreshGenesFromEngine,
  RENDER_STRIDE,
  type LightSnapshot,
  type PackedCreatures,
  type PackedNewborn,
  type PackedState,
  type TileRect,
} from "./wasmBridge";

export type WorkerInMsg =
  | { type: "init" }
  | {
      type: "load";
      gen: number;
      packed: PackedState;
      params: WorldParams;
      maxKnownId: number;
    }
  | {
      type: "generateWorld";
      reqId: number;
      gen: number;
      width: number;
      height: number;
      tileSize: number;
      seed: number;
      noiseScale: number;
      waterLevel: number;
      rockLevel: number;
      octaves: number;
      foodRichness: number;
      params: WorldParams;
    }
  | {
      type: "loadCreatures";
      gen: number;
      creatures: PackedCreatures;
      maxKnownId: number;
    }
  | { type: "setParams"; params: WorldParams }
  | {
      type: "config";
      running: boolean;
      targetTps: number;
      displayOn: boolean;
    }
  | {
      type: "needFrame";
      gen: number;
      viewport?: TileRect;
      foodsBuf?: ArrayBuffer;
      renderBuf?: ArrayBuffer;
    }
  | { type: "step"; gen: number; viewport?: TileRect }
  | { type: "syncLight"; reqId: number; gen: number; viewport?: TileRect }
  | { type: "flushFull"; reqId: number; gen: number }
  | { type: "refreshGenes"; reqId: number; gen: number };

export type WorkerOutMsg =
  | {
      type: "ready";
      ok: boolean;
      w1Len: number;
      w2Len: number;
      error?: string;
    }
  | {
      type: "generated";
      gen: number;
      reqId: number;
      width: number;
      height: number;
      tileSize: number;
      kinds: Uint8Array;
      foods: Float32Array;
    }
  | {
      type: "stats";
      gen: number;
      tick: number;
      creatures: number;
      nextId: number;
      measuredTps: number;
    }
  | {
      type: "light";
      gen: number;
      reqId?: number;
      snap: LightSnapshot;
      measuredTps: number;
    }
  | {
      type: "full";
      gen: number;
      reqId: number;
      packed: PackedState;
    }
  | {
      type: "genes";
      gen: number;
      reqId: number;
      tick: number;
      count: number;
      ids: Uint32Array;
      xy: Float64Array;
      nn: number | null;
    };

const workerSelf = globalThis as unknown as {
  postMessage: (msg: WorkerOutMsg, transfer?: Transferable[]) => void;
  onmessage: ((ev: MessageEvent<WorkerInMsg>) => void) | null;
};

let engine: Engine | null = null;
let W1 = 492;
let W2 = 208;
let currentGen = -1;
let loaded = false;

let running = false;
let targetTps = 12;
let displayOn = true;

let accMs = 0;
let lastLoopMs = 0;
let winTicks = 0;
let winStartMs = 0;
let measuredTps = 0;
let lastStatsPostMs = 0;

let sentMaxId = -1;
let lastSentTick = -1;
let frameRequested = false;
let requestedViewport: TileRect | undefined;
let lastSentViewport: TileRect | undefined;

let recycledFoods: ArrayBuffer | null = null;
let recycledRender: ArrayBuffer | null = null;

// MessageChannel yields to incoming messages without the 4ms setTimeout clamp in background tabs.
const channel = new MessageChannel();
let channelScheduled = false;
let timerId: ReturnType<typeof setTimeout> | null = null;

channel.port1.onmessage = () => {
  channelScheduled = false;
  runSlice();
};

function cancelSchedule(): void {
  if (timerId !== null) {
    clearTimeout(timerId);
    timerId = null;
  }
}

function scheduleImmediate(): void {
  if (!running || !loaded || !engine) return;
  if (timerId !== null) {
    clearTimeout(timerId);
    timerId = null;
  }
  if (!channelScheduled) {
    channelScheduled = true;
    channel.port2.postMessage(null);
  }
}

function scheduleDelay(ms: number): void {
  if (!running || !loaded || !engine) return;
  if (channelScheduled || timerId !== null) return;
  timerId = setTimeout(() => {
    timerId = null;
    runSlice();
  }, Math.max(1, Math.min(50, Math.ceil(ms))));
}

function takeFoodsBuf(count: number): Float32Array {
  const bytes = count * 4;
  if (recycledFoods && recycledFoods.byteLength === bytes) {
    const buf = recycledFoods;
    recycledFoods = null;
    return new Float32Array(buf);
  }
  return new Float32Array(count);
}

function sameRect(a?: TileRect, b?: TileRect): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.w === b.w &&
    a.h === b.h &&
    (a.stride ?? 1) === (b.stride ?? 1)
  );
}

function takeRenderBuf(n: number): Float64Array {
  const bytes = n * RENDER_STRIDE * 8;
  if (recycledRender && recycledRender.byteLength === bytes) {
    const buf = recycledRender;
    recycledRender = null;
    return new Float64Array(buf);
  }
  return new Float64Array(n * RENDER_STRIDE);
}

function buildAndPostLight(reqId?: number, viewport?: TileRect): void {
  if (!engine || !loaded) return;
  const w = engine.width();
  const h = engine.height();
  let rect: TileRect | undefined;
  let foods: Float32Array;
  if (viewport) {
    const x = Math.max(0, Math.min(w, viewport.x | 0));
    const y = Math.max(0, Math.min(h, viewport.y | 0));
    const cw = Math.max(0, Math.min(w - x, viewport.w | 0));
    const ch = Math.max(0, Math.min(h - y, viewport.h | 0));
    const stride = Math.max(1, viewport.stride ?? 1);
    rect = { x, y, w: cw, h: ch, stride };
    const ow = cw === 0 ? 0 : Math.ceil(cw / stride);
    const oh = ch === 0 ? 0 : Math.ceil(ch / stride);
    foods = takeFoodsBuf(ow * oh);
    if (ow > 0 && oh > 0) {
      if (stride === 1) {
        engine.fill_foods_rect(x, y, cw, ch, foods);
      } else {
        engine.fill_foods_strided(x, y, cw, ch, stride, foods);
      }
    }
  } else {
    foods = takeFoodsBuf(w * h);
    engine.fill_foods(foods);
  }

  const n = engine.creature_count();
  const render = takeRenderBuf(n);
  engine.fill_render(render);

  const newborns: PackedNewborn[] = [];
  const transfers: Transferable[] = [foods.buffer, render.buffer];
  let newMaxId = sentMaxId;

  // Engine stores creatures sorted by ascending id; scan backward for newborns.
  for (let i = n - 1; i >= 0; i--) {
    const id = render[i * RENDER_STRIDE]! | 0;
    if (id <= sentMaxId) break;
    if (id > newMaxId) newMaxId = id;
    const w1 = new Float64Array(W1);
    const w2 = new Float64Array(W2);
    const body = new Float64Array(5);
    engine.fill_brain_at(i, w1, w2, body);
    newborns.push({ id, w1, w2, body });
    transfers.push(w1.buffer, w2.buffer, body.buffer);
  }
  sentMaxId = newMaxId;

  const tick = engine.tick_count();
  lastSentTick = tick;
  lastSentViewport = rect;
  frameRequested = false;

  workerSelf.postMessage(
    {
      type: "light",
      gen: currentGen,
      reqId,
      measuredTps,
      snap: {
        tick,
        nextId: engine.next_id(),
        count: n,
        rect,
        foods,
        render,
        newborns,
      },
    },
    transfers,
  );
}

function postStats(): void {
  if (!engine || !loaded) return;
  workerSelf.postMessage({
    type: "stats",
    gen: currentGen,
    tick: engine.tick_count(),
    creatures: engine.creature_count(),
    nextId: engine.next_id(),
    measuredTps,
  });
}

function updateMeasuredTps(now: number): void {
  const elapsed = now - winStartMs;
  if (elapsed < 400) return;
  measuredTps = (winTicks / elapsed) * 1000;
  winTicks = 0;
  winStartMs = now;
}

function runSlice(): void {
  if (!running || !loaded || !engine) return;
  const now = performance.now();
  const dt = now - lastLoopMs;
  lastLoopMs = now;

  // Clamp dt spike to avoid massive catch-up bursts after OS suspend.
  accMs += Math.min(dt, 250);
  const msPerTick = 1000 / Math.max(1, targetTps);
  const wanted = Math.floor(accMs / msPerTick);

  const sliceBudgetMs = displayOn ? 6 : 20;
  const batchSize = displayOn ? 8 : 32;

  let ran = 0;
  if (wanted > 0) {
    const t0 = now;
    while (ran < wanted) {
      if (ran > 0 && performance.now() - t0 >= sliceBudgetMs) break;
      const n = Math.min(batchSize, wanted - ran);
      engine.tick_batch(n);
      ran += n;
    }
    winTicks += ran;
    if (ran < wanted) {
      accMs = 0; // CPU-bound: drop catch-up debt so we stay responsive.
    } else {
      accMs = Math.max(0, accMs - ran * msPerTick);
    }
  }

  const after = performance.now();
  updateMeasuredTps(after);

  if (displayOn) {
    if (
      frameRequested &&
      (engine.tick_count() !== lastSentTick ||
        !sameRect(requestedViewport, lastSentViewport))
    ) {
      buildAndPostLight(undefined, requestedViewport);
    } else if (after - lastStatsPostMs >= 200) {
      lastStatsPostMs = after;
      postStats();
    }
  } else if (after - lastStatsPostMs >= 150) {
    lastStatsPostMs = after;
    postStats();
  }

  if (accMs >= msPerTick || (ran > 0 && ran < wanted)) {
    scheduleImmediate();
  } else {
    const waitMs = msPerTick - accMs;
    if (waitMs <= 1.5) {
      scheduleImmediate();
    } else {
      scheduleDelay(waitMs);
    }
  }
}

workerSelf.onmessage = async (ev: MessageEvent<WorkerInMsg>) => {
  const msg = ev.data;
  if (msg.type === "init") {
    try {
      await init();
      W1 = w1_len();
      W2 = w2_len();
      engine = new Engine();
      workerSelf.postMessage({ type: "ready", ok: true, w1Len: W1, w2Len: W2 });
    } catch (err) {
      engine = null;
      workerSelf.postMessage({
        type: "ready",
        ok: false,
        w1Len: W1,
        w2Len: W2,
        error: String(err),
      });
    }
    return;
  }

  if (!engine) return;

  if (msg.type === "load") {
    cancelSchedule();
    const p = msg.packed;
    engine.load(
      p.width,
      p.height,
      p.tileSize,
      p.tick,
      p.nextId,
      p.kinds,
      p.foods,
      p.count,
      p.scalars,
      p.body,
      p.w1,
      p.w2,
      p.mateW1,
      p.mateW2,
      p.mateBody,
    );
    applyParamsToEngine(engine, msg.params);
    currentGen = msg.gen;
    loaded = true;
    sentMaxId = msg.maxKnownId;
    lastSentTick = p.tick;
    lastSentViewport = undefined;
    accMs = 0;
    lastLoopMs = performance.now();
    winTicks = 0;
    winStartMs = lastLoopMs;
    if (running) scheduleImmediate();
    return;
  }

  if (msg.type === "generateWorld") {
    cancelSchedule();
    running = false;
    engine.generate_world(
      msg.width,
      msg.height,
      msg.tileSize,
      msg.seed,
      msg.noiseScale,
      msg.waterLevel,
      msg.rockLevel,
      msg.octaves,
      msg.foodRichness,
    );
    applyParamsToEngine(engine, msg.params);
    const nTiles = msg.width * msg.height;
    const kinds = new Uint8Array(nTiles);
    const foods = new Float32Array(nTiles);
    engine.fill_tiles(kinds, foods);
    currentGen = msg.gen;
    loaded = true;
    sentMaxId = -1;
    lastSentTick = 0;
    lastSentViewport = undefined;
    accMs = 0;
    measuredTps = 0;
    winTicks = 0;
    workerSelf.postMessage(
      {
        type: "generated",
        gen: currentGen,
        reqId: msg.reqId,
        width: msg.width,
        height: msg.height,
        tileSize: msg.tileSize,
        kinds,
        foods,
      },
      [kinds.buffer, foods.buffer],
    );
    return;
  }

  if (msg.type === "loadCreatures") {
    if (!loaded) return;
    cancelSchedule();
    const c = msg.creatures;
    engine.load_creatures(
      c.tick,
      c.nextId,
      c.count,
      c.scalars,
      c.body,
      c.w1,
      c.w2,
      c.mateW1,
      c.mateW2,
      c.mateBody,
    );
    currentGen = msg.gen;
    sentMaxId = msg.maxKnownId;
    lastSentTick = c.tick;
    lastSentViewport = undefined;
    accMs = 0;
    lastLoopMs = performance.now();
    winTicks = 0;
    winStartMs = lastLoopMs;
    postStats();
    if (running) scheduleImmediate();
    return;
  }

  if (msg.type === "setParams") {
    applyParamsToEngine(engine, msg.params);
    return;
  }

  if (msg.type === "config") {
    const wasRunning = running;
    running = msg.running;
    targetTps = msg.targetTps;
    displayOn = msg.displayOn;
    if (!running) {
      cancelSchedule();
      accMs = 0;
      measuredTps = 0;
      winTicks = 0;
      if (wasRunning && loaded) postStats();
    } else if (!wasRunning) {
      lastLoopMs = performance.now();
      winStartMs = lastLoopMs;
      winTicks = 0;
      accMs = 0;
      scheduleImmediate();
    } else {
      scheduleImmediate();
    }
    return;
  }

  if (msg.type === "needFrame") {
    if (msg.foodsBuf) recycledFoods = msg.foodsBuf;
    if (msg.renderBuf) recycledRender = msg.renderBuf;
    if (!loaded || msg.gen !== currentGen) return;
    requestedViewport = msg.viewport;
    frameRequested = true;
    if (
      !running ||
      engine.tick_count() !== lastSentTick ||
      !sameRect(requestedViewport, lastSentViewport)
    ) {
      buildAndPostLight(undefined, requestedViewport);
    }
    return;
  }

  if (msg.type === "step") {
    if (!loaded || msg.gen !== currentGen) return;
    engine.tick();
    winTicks += 1;
    updateMeasuredTps(performance.now());
    buildAndPostLight(undefined, msg.viewport);
    return;
  }

  if (msg.type === "syncLight") {
    if (!loaded || msg.gen !== currentGen) return;
    buildAndPostLight(msg.reqId, msg.viewport);
    return;
  }

  if (msg.type === "flushFull") {
    if (!loaded || msg.gen !== currentGen) return;
    const packed = dumpPackedFromEngine(engine, W1, W2);
    workerSelf.postMessage(
      { type: "full", gen: currentGen, reqId: msg.reqId, packed },
      packedTransferables(packed),
    );
    return;
  }

  if (msg.type === "refreshGenes") {
    if (!loaded || msg.gen !== currentGen) return;
    const genes = refreshGenesFromEngine(engine);
    const ids = new Uint32Array(genes.ids);
    const xy = new Float64Array(genes.xy);
    workerSelf.postMessage(
      {
        type: "genes",
        gen: currentGen,
        reqId: msg.reqId,
        tick: genes.tick,
        count: genes.count,
        ids,
        xy,
        nn: genes.nn,
      },
      [ids.buffer, xy.buffer],
    );
  }
};
