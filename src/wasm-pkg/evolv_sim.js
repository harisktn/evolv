/* @ts-self-types="./evolv_sim.d.ts" */

export class Engine {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        EngineFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_engine_free(ptr, 0);
    }
    /**
     * @returns {number}
     */
    creature_count() {
        const ret = wasm.engine_creature_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Copy one creature's brain + body genes (for newborns during light sync).
     * @param {number} index
     * @param {Float64Array} w1
     * @param {Float64Array} w2
     * @param {Float64Array} body
     */
    fill_brain_at(index, w1, w2, body) {
        const val4 = +index;
        let ptr0, len0, ptr1, len1, ptr2, len2;
        try {
            ptr0 = passArrayF64ToWasm0(w1, wasm.__wbindgen_malloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF64ToWasm0(w2, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
            ptr2 = passArrayF64ToWasm0(body, wasm.__wbindgen_malloc);
            len2 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 8, 8); }
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
            throw e;
        }
        wasm.engine_fill_brain_at(this.__wbg_ptr, val4, ptr0, len0, w1, ptr1, len1, w2, ptr2, len2, body);
    }
    /**
     * @param {Float64Array} scalars
     * @param {Float64Array} body
     * @param {Float64Array} w1
     * @param {Float64Array} w2
     * @param {Float64Array} mate_w1
     * @param {Float64Array} mate_w2
     * @param {Float64Array} mate_body
     * @returns {number}
     */
    fill_creatures(scalars, body, w1, w2, mate_w1, mate_w2, mate_body) {
        let ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3, ptr4, len4, ptr5, len5, ptr6, len6;
        try {
            ptr0 = passArrayF64ToWasm0(scalars, wasm.__wbindgen_malloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF64ToWasm0(body, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
            ptr2 = passArrayF64ToWasm0(w1, wasm.__wbindgen_malloc);
            len2 = WASM_VECTOR_LEN;
            ptr3 = passArrayF64ToWasm0(w2, wasm.__wbindgen_malloc);
            len3 = WASM_VECTOR_LEN;
            ptr4 = passArrayF64ToWasm0(mate_w1, wasm.__wbindgen_malloc);
            len4 = WASM_VECTOR_LEN;
            ptr5 = passArrayF64ToWasm0(mate_w2, wasm.__wbindgen_malloc);
            len5 = WASM_VECTOR_LEN;
            ptr6 = passArrayF64ToWasm0(mate_body, wasm.__wbindgen_malloc);
            len6 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr6) { wasm.__wbindgen_free(ptr6, len6 * 8, 8); }
            if (ptr5) { wasm.__wbindgen_free(ptr5, len5 * 8, 8); }
            if (ptr4) { wasm.__wbindgen_free(ptr4, len4 * 8, 8); }
            if (ptr3) { wasm.__wbindgen_free(ptr3, len3 * 8, 8); }
            if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 8, 8); }
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
            throw e;
        }
        const ret = wasm.engine_fill_creatures(this.__wbg_ptr, ptr0, len0, scalars, ptr1, len1, body, ptr2, len2, w1, ptr3, len3, w2, ptr4, len4, mate_w1, ptr5, len5, mate_w2, ptr6, len6, mate_body);
        return ret >>> 0;
    }
    /**
     * @param {Float32Array} foods
     */
    fill_foods(foods) {
        var ptr0 = passArrayF32ToWasm0(foods, wasm.__wbindgen_malloc);
        var len0 = WASM_VECTOR_LEN;
        wasm.engine_fill_foods(this.__wbg_ptr, ptr0, len0, foods);
    }
    /**
     * Fill only the visible viewport rectangle `[x0, x0+rw) × [y0, y0+rh)` into row-major `out`.
     * @param {number} x0
     * @param {number} y0
     * @param {number} rw
     * @param {number} rh
     * @param {Float32Array} out
     */
    fill_foods_rect(x0, y0, rw, rh, out) {
        const val2 = +x0;
        const val3 = +y0;
        const val4 = +rw;
        const val5 = +rh;
        var ptr0 = passArrayF32ToWasm0(out, wasm.__wbindgen_malloc);
        var len0 = WASM_VECTOR_LEN;
        wasm.engine_fill_foods_rect(this.__wbg_ptr, val2, val3, val4, val5, ptr0, len0, out);
    }
    /**
     * Sample foods from `[x0, x0+rw) × [y0, y0+rh)` every `stride` tiles.
     * Output is row-major `ceil(rw/stride) × ceil(rh/stride)`.
     * @param {number} x0
     * @param {number} y0
     * @param {number} rw
     * @param {number} rh
     * @param {number} stride
     * @param {Float32Array} out
     */
    fill_foods_strided(x0, y0, rw, rh, stride, out) {
        const val2 = +x0;
        const val3 = +y0;
        const val4 = +rw;
        const val5 = +rh;
        const val6 = +stride;
        var ptr0 = passArrayF32ToWasm0(out, wasm.__wbindgen_malloc);
        var len0 = WASM_VECTOR_LEN;
        wasm.engine_fill_foods_strided(this.__wbg_ptr, val2, val3, val4, val5, val6, ptr0, len0, out);
    }
    /**
     * Lightweight per-creature snapshot for render/UI (no brains).
     * Stride 23: id,x,y,heading,energy,health,oxygen,alive,gestation,mateCost,
     * lastSpeed,lastTurn,lastEat,lastGestate,lastSpike,r,g,b,mem0..3,age
     * @param {Float64Array} out
     */
    fill_render(out) {
        var ptr0 = passArrayF64ToWasm0(out, wasm.__wbindgen_malloc);
        var len0 = WASM_VECTOR_LEN;
        wasm.engine_fill_render(this.__wbg_ptr, ptr0, len0, out);
    }
    /**
     * @param {Uint8Array} kinds
     * @param {Float32Array} foods
     */
    fill_tiles(kinds, foods) {
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passArray8ToWasm0(kinds, wasm.__wbindgen_malloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF32ToWasm0(foods, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
            throw e;
        }
        wasm.engine_fill_tiles(this.__wbg_ptr, ptr0, len0, kinds, ptr1, len1, foods);
    }
    /**
     * Generate terrain directly inside WASM (16×16 chunked 8-byte tiles).
     * @param {number} width
     * @param {number} height
     * @param {number} tile_size
     * @param {number} seed
     * @param {number} noise_scale
     * @param {number} water_level
     * @param {number} rock_level
     * @param {number} octaves
     * @param {number} food_richness
     */
    generate_world(width, height, tile_size, seed, noise_scale, water_level, rock_level, octaves, food_richness) {
        wasm.engine_generate_world(this.__wbg_ptr, width, height, tile_size, seed, noise_scale, water_level, rock_level, octaves, food_richness);
    }
    /**
     * @returns {number}
     */
    height() {
        const ret = wasm.engine_height(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Living creature count, used to size gene-refresh output buffers.
     * @returns {number}
     */
    living_count() {
        const ret = wasm.engine_living_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * Replace only creatures/tick/next_id (keeping the already-loaded/generated world tiles).
     * @param {number} tick
     * @param {number} next_id
     * @param {number} count
     * @param {Float64Array | number[]} scalars
     * @param {Float64Array | number[]} body
     * @param {Float64Array | number[]} w1
     * @param {Float64Array | number[]} w2
     * @param {Float64Array | number[]} mate_w1
     * @param {Float64Array | number[]} mate_w2
     * @param {Float64Array | number[]} mate_body
     */
    load_creatures(tick, next_id, count, scalars, body, w1, w2, mate_w1, mate_w2, mate_body) {
        const val8 = +tick;
        const val9 = +next_id;
        const val10 = +count;
        let ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3, ptr4, len4, ptr5, len5, ptr6, len6;
        try {
            ptr0 = passArrayF64ToWasm0(scalars, wasm.__wbindgen_malloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF64ToWasm0(body, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
            ptr2 = passArrayF64ToWasm0(w1, wasm.__wbindgen_malloc);
            len2 = WASM_VECTOR_LEN;
            ptr3 = passArrayF64ToWasm0(w2, wasm.__wbindgen_malloc);
            len3 = WASM_VECTOR_LEN;
            ptr4 = passArrayF64ToWasm0(mate_w1, wasm.__wbindgen_malloc);
            len4 = WASM_VECTOR_LEN;
            ptr5 = passArrayF64ToWasm0(mate_w2, wasm.__wbindgen_malloc);
            len5 = WASM_VECTOR_LEN;
            ptr6 = passArrayF64ToWasm0(mate_body, wasm.__wbindgen_malloc);
            len6 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr6) { wasm.__wbindgen_free(ptr6, len6 * 8, 8); }
            if (ptr5) { wasm.__wbindgen_free(ptr5, len5 * 8, 8); }
            if (ptr4) { wasm.__wbindgen_free(ptr4, len4 * 8, 8); }
            if (ptr3) { wasm.__wbindgen_free(ptr3, len3 * 8, 8); }
            if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 8, 8); }
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 8, 8); }
            throw e;
        }
        wasm.engine_load_creatures(this.__wbg_ptr, val8, val9, val10, ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3, ptr4, len4, ptr5, len5, ptr6, len6);
    }
    /**
     * Load full sim state from flat row-major buffers (`foods` is `Float32Array`).
     * @param {number} width
     * @param {number} height
     * @param {number} tile_size
     * @param {number} tick
     * @param {number} next_id
     * @param {Uint8Array | number[]} kinds
     * @param {Float32Array | number[]} foods
     * @param {number} count
     * @param {Float64Array | number[]} scalars
     * @param {Float64Array | number[]} body
     * @param {Float64Array | number[]} w1
     * @param {Float64Array | number[]} w2
     * @param {Float64Array | number[]} mate_w1
     * @param {Float64Array | number[]} mate_w2
     * @param {Float64Array | number[]} mate_body
     */
    load(width, height, tile_size, tick, next_id, kinds, foods, count, scalars, body, w1, w2, mate_w1, mate_w2, mate_body) {
        const val10 = +width;
        const val11 = +height;
        const val12 = +tile_size;
        const val13 = +tick;
        const val14 = +next_id;
        const val15 = +count;
        let ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3, ptr4, len4, ptr5, len5, ptr6, len6, ptr7, len7, ptr8, len8;
        try {
            ptr0 = passArray8ToWasm0(kinds, wasm.__wbindgen_malloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF32ToWasm0(foods, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
            ptr2 = passArrayF64ToWasm0(scalars, wasm.__wbindgen_malloc);
            len2 = WASM_VECTOR_LEN;
            ptr3 = passArrayF64ToWasm0(body, wasm.__wbindgen_malloc);
            len3 = WASM_VECTOR_LEN;
            ptr4 = passArrayF64ToWasm0(w1, wasm.__wbindgen_malloc);
            len4 = WASM_VECTOR_LEN;
            ptr5 = passArrayF64ToWasm0(w2, wasm.__wbindgen_malloc);
            len5 = WASM_VECTOR_LEN;
            ptr6 = passArrayF64ToWasm0(mate_w1, wasm.__wbindgen_malloc);
            len6 = WASM_VECTOR_LEN;
            ptr7 = passArrayF64ToWasm0(mate_w2, wasm.__wbindgen_malloc);
            len7 = WASM_VECTOR_LEN;
            ptr8 = passArrayF64ToWasm0(mate_body, wasm.__wbindgen_malloc);
            len8 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr8) { wasm.__wbindgen_free(ptr8, len8 * 8, 8); }
            if (ptr7) { wasm.__wbindgen_free(ptr7, len7 * 8, 8); }
            if (ptr6) { wasm.__wbindgen_free(ptr6, len6 * 8, 8); }
            if (ptr5) { wasm.__wbindgen_free(ptr5, len5 * 8, 8); }
            if (ptr4) { wasm.__wbindgen_free(ptr4, len4 * 8, 8); }
            if (ptr3) { wasm.__wbindgen_free(ptr3, len3 * 8, 8); }
            if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 8, 8); }
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 4, 4); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 1, 1); }
            throw e;
        }
        wasm.engine_load(this.__wbg_ptr, val10, val11, val12, val13, val14, ptr0, len0, ptr1, len1, val15, ptr2, len2, ptr3, len3, ptr4, len4, ptr5, len5, ptr6, len6, ptr7, len7, ptr8, len8);
    }
    /**
     * @returns {number}
     */
    mate_count() {
        const ret = wasm.engine_mate_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    constructor() {
        const ret = wasm.engine_new();
        this.__wbg_ptr = ret;
        EngineFinalization.register(this, this.__wbg_ptr, this);
        return this;
    }
    /**
     * @returns {number}
     */
    next_id() {
        const ret = wasm.engine_next_id(this.__wbg_ptr);
        return ret >>> 0;
    }
    /**
     * PCA projection + mean nearest genetic distance for living creatures.
     * Writes ids and xy for the living prefix and returns that living count.
     * `nn_out[0]` is the mean nearest distance, or NaN if fewer than 2 living.
     * @param {Uint32Array} ids
     * @param {Float64Array} xy
     * @param {Float64Array} nn_out
     * @returns {number}
     */
    refresh_genes(ids, xy, nn_out) {
        let ptr0, len0, ptr1, len1, ptr2, len2;
        try {
            ptr0 = passArray32ToWasm0(ids, wasm.__wbindgen_malloc);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArrayF64ToWasm0(xy, wasm.__wbindgen_malloc);
            len1 = WASM_VECTOR_LEN;
            ptr2 = passArrayF64ToWasm0(nn_out, wasm.__wbindgen_malloc);
            len2 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr2) { wasm.__wbindgen_free(ptr2, len2 * 8, 8); }
            if (ptr1) { wasm.__wbindgen_free(ptr1, len1 * 8, 8); }
            if (ptr0) { wasm.__wbindgen_free(ptr0, len0 * 4, 4); }
            throw e;
        }
        const ret = wasm.engine_refresh_genes(this.__wbg_ptr, ptr0, len0, ids, ptr1, len1, xy, ptr2, len2, nn_out);
        return ret >>> 0;
    }
    /**
     * @param {number} land_regen
     * @param {number} water_regen
     * @param {number} water_oxygen_depletion
     * @param {number} land_impedance
     * @param {number} water_impedance
     * @param {number} max_mate_distance
     * @param {number} mate_cost_free_distance
     * @param {number} mate_cost_at_max
     * @param {number} lifespan
     */
    set_params(land_regen, water_regen, water_oxygen_depletion, land_impedance, water_impedance, max_mate_distance, mate_cost_free_distance, mate_cost_at_max, lifespan) {
        wasm.engine_set_params(this.__wbg_ptr, land_regen, water_regen, water_oxygen_depletion, land_impedance, water_impedance, max_mate_distance, mate_cost_free_distance, mate_cost_at_max, lifespan);
    }
    /**
     * Run many ticks inside WASM with no JS round-trips.
     * @param {number} n
     */
    tick_batch(n) {
        wasm.engine_tick_batch(this.__wbg_ptr, n);
    }
    /**
     * @returns {number}
     */
    tick_count() {
        const ret = wasm.engine_tick_count(this.__wbg_ptr);
        return ret >>> 0;
    }
    tick() {
        wasm.engine_tick(this.__wbg_ptr);
    }
    /**
     * @returns {number}
     */
    tile_size() {
        const ret = wasm.engine_tile_size(this.__wbg_ptr);
        return ret;
    }
    /**
     * @returns {number}
     */
    width() {
        const ret = wasm.engine_width(this.__wbg_ptr);
        return ret >>> 0;
    }
}
if (Symbol.dispose) Engine.prototype[Symbol.dispose] = Engine.prototype.free;

/**
 * @returns {number}
 */
export function w1_len() {
    const ret = wasm.w1_len();
    return ret >>> 0;
}

/**
 * @returns {number}
 */
export function w2_len() {
    const ret = wasm.w2_len();
    return ret >>> 0;
}
function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg___wbindgen_copy_to_typed_array_680b191e71920dc1: function(arg0, arg1, arg2) {
            new Uint8Array(arg2.buffer, arg2.byteOffset, arg2.byteLength).set(getArrayU8FromWasm0(arg0, arg1));
        },
        __wbg___wbindgen_throw_4c88d8bf264fd984: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            table.set(0, undefined);
            table.set(1024, undefined);
            table.set(1025, null);
            table.set(1026, true);
            table.set(1027, false);
        },
    };
    return {
        __proto__: null,
        "./evolv_sim_bg.js": import0,
    };
}

const EngineFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_engine_free(ptr, 1));

function getArrayU8FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}

let cachedFloat32ArrayMemory0 = null;
function getFloat32ArrayMemory0() {
    if (cachedFloat32ArrayMemory0 === null || cachedFloat32ArrayMemory0.byteLength === 0) {
        cachedFloat32ArrayMemory0 = new Float32Array(wasm.memory.buffer);
    }
    return cachedFloat32ArrayMemory0;
}

let cachedFloat64ArrayMemory0 = null;
function getFloat64ArrayMemory0() {
    if (cachedFloat64ArrayMemory0 === null || cachedFloat64ArrayMemory0.byteLength === 0) {
        cachedFloat64ArrayMemory0 = new Float64Array(wasm.memory.buffer);
    }
    return cachedFloat64ArrayMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let cachedUint32ArrayMemory0 = null;
function getUint32ArrayMemory0() {
    if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) {
        cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
    }
    return cachedUint32ArrayMemory0;
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function passArray32ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 4, 4) >>> 0;
    getUint32ArrayMemory0().set(arg, ptr / 4);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArray8ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 1, 1) >>> 0;
    getUint8ArrayMemory0().set(arg, ptr / 1);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArrayF32ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 4, 4) >>> 0;
    getFloat32ArrayMemory0().set(arg, ptr / 4);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArrayF64ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 8, 8) >>> 0;
    getFloat64ArrayMemory0().set(arg, ptr / 8);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(bytes) {
    numBytesDecoded += bytes.length;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
        cachedTextDecoder.decode();
        numBytesDecoded = bytes.length;
    }
    return cachedTextDecoder.decode(bytes);
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasmInstance, wasm;
function __wbg_finalize_init(instance, module) {
    wasmInstance = instance;
    wasm = instance.exports;
    wasmModule = module;
    cachedFloat32ArrayMemory0 = null;
    cachedFloat64ArrayMemory0 = null;
    cachedUint32ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (!module.ok) {
            throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
        }

        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

let __wbg_init_promise;
async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;
    if (__wbg_init_promise === undefined) {
        __wbg_init_promise = __wbg_init_once(module_or_path);
        __wbg_init_promise.catch(() => { __wbg_init_promise = undefined; });
    }
    return __wbg_init_promise;
}

async function __wbg_init_once(module_or_path) {

    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('evolv_sim_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
