/* tslint:disable */
/* eslint-disable */

export class Engine {
    free(): void;
    [Symbol.dispose](): void;
    creature_count(): number;
    /**
     * Copy one creature's brain + body genes (for newborns during light sync).
     */
    fill_brain_at(index: number, w1: Float64Array, w2: Float64Array, body: Float64Array): void;
    fill_creatures(scalars: Float64Array, body: Float64Array, w1: Float64Array, w2: Float64Array, mate_w1: Float64Array, mate_w2: Float64Array, mate_body: Float64Array): number;
    fill_foods(foods: Float32Array): void;
    /**
     * Fill only the visible viewport rectangle `[x0, x0+rw) × [y0, y0+rh)` into row-major `out`.
     */
    fill_foods_rect(x0: number, y0: number, rw: number, rh: number, out: Float32Array): void;
    /**
     * Sample foods from `[x0, x0+rw) × [y0, y0+rh)` every `stride` tiles.
     * Output is row-major `ceil(rw/stride) × ceil(rh/stride)`.
     */
    fill_foods_strided(x0: number, y0: number, rw: number, rh: number, stride: number, out: Float32Array): void;
    /**
     * Lightweight per-creature snapshot for render/UI (no brains).
     * Stride 23: id,x,y,heading,energy,health,oxygen,alive,gestation,mateCost,
     * lastSpeed,lastTurn,lastEat,lastGestate,lastSpike,r,g,b,mem0..3,age
     */
    fill_render(out: Float64Array): void;
    fill_tiles(kinds: Uint8Array, foods: Float32Array): void;
    /**
     * Generate terrain directly inside WASM (16×16 chunked 8-byte tiles).
     */
    generate_world(width: number, height: number, tile_size: number, seed: number, noise_scale: number, water_level: number, rock_level: number, octaves: number, food_richness: number): void;
    height(): number;
    /**
     * Living creature count, used to size gene-refresh output buffers.
     */
    living_count(): number;
    /**
     * Replace only creatures/tick/next_id (keeping the already-loaded/generated world tiles).
     */
    load_creatures(tick: number, next_id: number, count: number, scalars: Float64Array | number[], body: Float64Array | number[], w1: Float64Array | number[], w2: Float64Array | number[], mate_w1: Float64Array | number[], mate_w2: Float64Array | number[], mate_body: Float64Array | number[]): void;
    /**
     * Load full sim state from flat row-major buffers (`foods` is `Float32Array`).
     */
    load(width: number, height: number, tile_size: number, tick: number, next_id: number, kinds: Uint8Array | number[], foods: Float32Array | number[], count: number, scalars: Float64Array | number[], body: Float64Array | number[], w1: Float64Array | number[], w2: Float64Array | number[], mate_w1: Float64Array | number[], mate_w2: Float64Array | number[], mate_body: Float64Array | number[]): void;
    mate_count(): number;
    constructor();
    next_id(): number;
    /**
     * PCA projection + mean nearest genetic distance for living creatures.
     * Writes ids and xy for the living prefix and returns that living count.
     * `nn_out[0]` is the mean nearest distance, or NaN if fewer than 2 living.
     */
    refresh_genes(ids: Uint32Array, xy: Float64Array, nn_out: Float64Array): number;
    set_params(land_regen: number, water_regen: number, water_oxygen_depletion: number, land_impedance: number, water_impedance: number, max_mate_distance: number, mate_cost_free_distance: number, mate_cost_at_max: number, lifespan: number): void;
    /**
     * Run many ticks inside WASM with no JS round-trips.
     */
    tick_batch(n: number): void;
    tick_count(): number;
    tick(): void;
    tile_size(): number;
    width(): number;
}

export function w1_len(): number;

export function w2_len(): number;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_engine_free: (a: number, b: number) => void;
    readonly engine_creature_count: (a: number) => number;
    readonly engine_fill_brain_at: (a: number, b: number, c: number, d: number, e: any, f: number, g: number, h: any, i: number, j: number, k: any) => void;
    readonly engine_fill_creatures: (a: number, b: number, c: number, d: any, e: number, f: number, g: any, h: number, i: number, j: any, k: number, l: number, m: any, n: number, o: number, p: any, q: number, r: number, s: any, t: number, u: number, v: any) => number;
    readonly engine_fill_foods: (a: number, b: number, c: number, d: any) => void;
    readonly engine_fill_foods_rect: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: any) => void;
    readonly engine_fill_foods_strided: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: any) => void;
    readonly engine_fill_render: (a: number, b: number, c: number, d: any) => void;
    readonly engine_fill_tiles: (a: number, b: number, c: number, d: any, e: number, f: number, g: any) => void;
    readonly engine_generate_world: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => void;
    readonly engine_height: (a: number) => number;
    readonly engine_living_count: (a: number) => number;
    readonly engine_load: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number, p: number, q: number, r: number, s: number, t: number, u: number, v: number, w: number, x: number, y: number) => void;
    readonly engine_load_creatures: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number, p: number, q: number, r: number) => void;
    readonly engine_mate_count: (a: number) => number;
    readonly engine_new: () => number;
    readonly engine_next_id: (a: number) => number;
    readonly engine_refresh_genes: (a: number, b: number, c: number, d: any, e: number, f: number, g: any, h: number, i: number, j: any) => number;
    readonly engine_set_params: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => void;
    readonly engine_tick: (a: number) => void;
    readonly engine_tick_batch: (a: number, b: number) => void;
    readonly engine_tick_count: (a: number) => number;
    readonly engine_tile_size: (a: number) => number;
    readonly engine_width: (a: number) => number;
    readonly w1_len: () => number;
    readonly w2_len: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
