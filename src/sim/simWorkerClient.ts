import type { State, World } from "../state/types";
import { worldParams, type WorldParams } from "../state/worldParams";
import type { WorkerInMsg, WorkerOutMsg } from "./simWorker";
import {
  applyLightSnapshot,
  creaturesTransferables,
  DEFAULT_W1,
  DEFAULT_W2,
  packCreatures,
  packedTransferables,
  packState,
  unpackPackedState,
  type LightSnapshot,
  type PackedGeneRefresh,
  type PackedState,
  type TileRect,
} from "./wasmBridge";

export type WorkerStats = {
  tick: number;
  creatures: number;
  nextId: number;
  measuredTps: number;
};

type PendingLight = {
  gen: number;
  resolve: (snap: LightSnapshot | null) => void;
};

type PendingFull = {
  gen: number;
  resolve: (packed: PackedState | null) => void;
};

type PendingGenes = {
  gen: number;
  resolve: (genes: PackedGeneRefresh | null) => void;
};

type PendingGenerated = {
  gen: number;
  resolve: (world: World | null) => void;
};

/**
 * Main-thread client for the background WASM simulation worker.
 * Keeps `state` synced once per displayed frame (with buffer recycling) and
 * lets burn mode run unthrottled in background tabs.
 */
export class SimWorkerClient {
  private worker: Worker | null = null;
  private readyPromise: Promise<boolean> | null = null;
  private isReady = false;
  private w1Len = DEFAULT_W1;
  private w2Len = DEFAULT_W2;

  private gen = 0;
  private loadedGen = -1;
  private frameInFlight = false;
  private pendingReturnFoods: ArrayBuffer | null = null;
  private pendingReturnRender: ArrayBuffer | null = null;

  private nextReqId = 1;
  private pendingLight = new Map<number, PendingLight>();
  private pendingFull = new Map<number, PendingFull>();
  private pendingGenes = new Map<number, PendingGenes>();
  private pendingGenerated = new Map<number, PendingGenerated>();

  private latestStats: WorkerStats | null = null;
  private latestSnapshot: { gen: number; snap: LightSnapshot } | null = null;

  init(): Promise<boolean> {
    if (this.readyPromise) return this.readyPromise;
    if (typeof Worker === "undefined") {
      this.readyPromise = Promise.resolve(false);
      return this.readyPromise;
    }

    this.readyPromise = new Promise<boolean>((resolve) => {
      try {
        const w = new Worker(new URL("./simWorker.ts", import.meta.url), {
          type: "module",
        });
        this.worker = w;

        const onInitMsg = (ev: MessageEvent<WorkerOutMsg>) => {
          const msg = ev.data;
          if (msg.type === "ready") {
            w.removeEventListener("message", onInitMsg);
            w.addEventListener("message", this.handleMessage);
            this.isReady = msg.ok;
            this.w1Len = msg.w1Len;
            this.w2Len = msg.w2Len;
            if (!msg.ok) {
              console.warn("WASM worker init failed:", msg.error);
              w.terminate();
              this.worker = null;
            }
            resolve(msg.ok);
          }
        };

        w.addEventListener("message", onInitMsg);
        w.addEventListener("error", (err) => {
          console.warn("WASM worker error:", err);
          if (!this.isReady) {
            this.worker = null;
            resolve(false);
          }
        });
        this.post({ type: "init" });
      } catch (err) {
        console.warn("Could not start WASM worker:", err);
        this.worker = null;
        resolve(false);
      }
    });

    return this.readyPromise;
  }

  get available(): boolean {
    return this.isReady && this.worker !== null;
  }

  get stats(): WorkerStats | null {
    return this.loadedGen === this.gen ? this.latestStats : null;
  }

  private post(msg: WorkerInMsg, transfer?: Transferable[]): void {
    if (!this.worker) return;
    if (transfer && transfer.length > 0) {
      this.worker.postMessage(msg, transfer);
    } else {
      this.worker.postMessage(msg);
    }
  }

  private handleMessage = (ev: MessageEvent<WorkerOutMsg>): void => {
    const msg = ev.data;
    if (msg.type === "ready") return;
    if (msg.gen !== this.gen) {
      // Stale generation from before a reset/load/paint.
      return;
    }

    if (msg.type === "stats") {
      this.latestStats = {
        tick: msg.tick,
        creatures: msg.creatures,
        nextId: msg.nextId,
        measuredTps: msg.measuredTps,
      };
      return;
    }

    if (msg.type === "light") {
      this.latestStats = {
        tick: msg.snap.tick,
        creatures: msg.snap.count,
        nextId: msg.snap.nextId,
        measuredTps: msg.measuredTps,
      };
      this.frameInFlight = false;
      if (msg.reqId !== undefined) {
        const pending = this.pendingLight.get(msg.reqId);
        if (pending) {
          this.pendingLight.delete(msg.reqId);
          pending.resolve(msg.snap);
          return;
        }
      }
      this.latestSnapshot = { gen: msg.gen, snap: msg.snap };
      return;
    }

    if (msg.type === "generated") {
      const pending = this.pendingGenerated.get(msg.reqId);
      if (pending) {
        this.pendingGenerated.delete(msg.reqId);
        pending.resolve({
          width: msg.width,
          height: msg.height,
          tileSize: msg.tileSize,
          kinds: msg.kinds,
          foods: msg.foods,
        });
      }
      return;
    }

    if (msg.type === "full") {
      const pending = this.pendingFull.get(msg.reqId);
      if (pending) {
        this.pendingFull.delete(msg.reqId);
        pending.resolve(msg.packed);
      }
      return;
    }

    if (msg.type === "genes") {
      const pending = this.pendingGenes.get(msg.reqId);
      if (pending) {
        this.pendingGenes.delete(msg.reqId);
        pending.resolve({
          tick: msg.tick,
          count: msg.count,
          ids: msg.ids,
          xy: msg.xy,
          nn: msg.nn,
        });
      }
    }
  };

  /** Mark JS state as modified outside the worker; discards any in-flight worker messages. */
  invalidate(): void {
    this.gen += 1;
    this.loadedGen = -1;
    this.frameInFlight = false;
    this.latestStats = null;
    this.latestSnapshot = null;
    for (const p of this.pendingLight.values()) p.resolve(null);
    this.pendingLight.clear();
    for (const p of this.pendingFull.values()) p.resolve(null);
    this.pendingFull.clear();
    for (const p of this.pendingGenes.values()) p.resolve(null);
    this.pendingGenes.clear();
    for (const p of this.pendingGenerated.values()) p.resolve(null);
    this.pendingGenerated.clear();
  }

  ensureLoaded(state: State, params: WorldParams = worldParams): void {
    if (!this.available || this.loadedGen === this.gen) return;
    const packed = packState(state, this.w1Len, this.w2Len);
    let maxKnownId = -1;
    for (let i = 0; i < state.creatures.length; i++) {
      const id = state.creatures[i]!.id;
      if (id > maxKnownId) maxKnownId = id;
    }
    this.loadedGen = this.gen;
    this.frameInFlight = false;
    this.latestStats = {
      tick: state.tick,
      creatures: state.creatures.length,
      nextId: state.nextCreatureId,
      measuredTps: 0,
    };
    this.post(
      {
        type: "load",
        gen: this.gen,
        packed,
        params: { ...params },
        maxKnownId,
      },
      packedTransferables(packed),
    );
  }

  setParams(params: WorldParams): void {
    if (!this.available) return;
    this.post({ type: "setParams", params: { ...params } });
  }

  setConfig(running: boolean, targetTps: number, displayOn: boolean): void {
    if (!this.available) return;
    this.post({ type: "config", running, targetTps, displayOn });
  }

  /** Apply any newly arrived light snapshot to `state` and recycle its buffers. */
  consumeSnapshot(state: State): boolean {
    if (!this.latestSnapshot || this.latestSnapshot.gen !== this.gen) {
      return false;
    }
    const snap = this.latestSnapshot.snap;
    this.latestSnapshot = null;
    applyLightSnapshot(state, snap);
    this.pendingReturnFoods = snap.foods.buffer as ArrayBuffer;
    this.pendingReturnRender = snap.render.buffer as ArrayBuffer;
    return true;
  }

  /** Generate terrain inside WASM off the main thread; returns transferred flat `World`. */
  async generateWorld(opts: {
    width: number;
    height: number;
    tileSize: number;
    seed: number;
    noiseScale: number;
    waterLevel: number;
    rockLevel: number;
    octaves: number;
    foodRichness: number;
    params?: WorldParams;
  }): Promise<World | null> {
    if (!this.available) return null;
    this.invalidate();
    const myGen = this.gen;
    const reqId = this.nextReqId++;
    const world = await new Promise<World | null>((resolve) => {
      this.pendingGenerated.set(reqId, { gen: myGen, resolve });
      this.post({
        type: "generateWorld",
        reqId,
        gen: myGen,
        width: opts.width,
        height: opts.height,
        tileSize: opts.tileSize,
        seed: opts.seed,
        noiseScale: opts.noiseScale,
        waterLevel: opts.waterLevel,
        rockLevel: opts.rockLevel,
        octaves: opts.octaves,
        foodRichness: opts.foodRichness,
        params: { ...(opts.params ?? worldParams) },
      });
    });
    if (world && this.gen === myGen) {
      this.loadedGen = myGen;
    }
    return world;
  }

  /** Replace only creatures in the worker (keeps already-loaded/generated world tiles). */
  loadCreaturesOnly(state: State): boolean {
    if (!this.available || this.loadedGen !== this.gen) return false;
    const creatures = packCreatures(state, this.w1Len, this.w2Len);
    let maxKnownId = -1;
    for (let i = 0; i < state.creatures.length; i++) {
      const id = state.creatures[i]!.id;
      if (id > maxKnownId) maxKnownId = id;
    }
    this.gen += 1;
    this.loadedGen = this.gen;
    this.frameInFlight = false;
    this.latestSnapshot = null;
    this.latestStats = {
      tick: state.tick,
      creatures: state.creatures.length,
      nextId: state.nextCreatureId,
      measuredTps: 0,
    };
    this.post(
      {
        type: "loadCreatures",
        gen: this.gen,
        creatures,
        maxKnownId,
      },
      creaturesTransferables(creatures),
    );
    return true;
  }

  /** Request at most one light snapshot (cropped to `viewport` when given) for the upcoming frame. */
  requestFrame(viewport?: TileRect): void {
    if (!this.available || this.loadedGen !== this.gen || this.frameInFlight) {
      return;
    }
    this.frameInFlight = true;
    const transfers: Transferable[] = [];
    const msg: WorkerInMsg = { type: "needFrame", gen: this.gen, viewport };
    if (this.pendingReturnFoods) {
      msg.foodsBuf = this.pendingReturnFoods;
      transfers.push(this.pendingReturnFoods);
      this.pendingReturnFoods = null;
    }
    if (this.pendingReturnRender) {
      msg.renderBuf = this.pendingReturnRender;
      transfers.push(this.pendingReturnRender);
      this.pendingReturnRender = null;
    }
    this.post(msg, transfers);
  }

  step(state: State, viewport?: TileRect): void {
    if (!this.available) return;
    this.ensureLoaded(state);
    this.frameInFlight = true;
    this.post({ type: "step", gen: this.gen, viewport });
  }

  /** Pull the latest light snapshot (cropped to `viewport`, or full map if omitted). */
  async syncLight(state: State, viewport?: TileRect): Promise<State> {
    this.consumeSnapshot(state);
    if (!this.available || this.loadedGen !== this.gen) return state;
    const reqId = this.nextReqId++;
    const snap = await new Promise<LightSnapshot | null>((resolve) => {
      this.pendingLight.set(reqId, { gen: this.gen, resolve });
      this.post({ type: "syncLight", reqId, gen: this.gen, viewport });
    });
    if (snap) {
      applyLightSnapshot(state, snap);
      this.pendingReturnFoods = snap.foods.buffer as ArrayBuffer;
      this.pendingReturnRender = snap.render.buffer as ArrayBuffer;
    }
    return state;
  }

  /** Pull the full state (including all brains and mate genomes) from the worker. */
  async flushFull(state: State): Promise<State> {
    if (!this.available || this.loadedGen !== this.gen) return state;
    const reqId = this.nextReqId++;
    const packed = await new Promise<PackedState | null>((resolve) => {
      this.pendingFull.set(reqId, { gen: this.gen, resolve });
      this.post({ type: "flushFull", reqId, gen: this.gen });
    });
    if (!packed) return state;
    return unpackPackedState(packed, this.w1Len, this.w2Len);
  }

  /** PCA relatedness snapshot computed inside the worker WASM engine. */
  async refreshGenes(state: State): Promise<PackedGeneRefresh | null> {
    if (!this.available) return null;
    this.ensureLoaded(state);
    if (this.loadedGen !== this.gen) return null;
    const reqId = this.nextReqId++;
    return await new Promise<PackedGeneRefresh | null>((resolve) => {
      this.pendingGenes.set(reqId, { gen: this.gen, resolve });
      this.post({ type: "refreshGenes", reqId, gen: this.gen });
    });
  }
}

export const simWorker = new SimWorkerClient();
