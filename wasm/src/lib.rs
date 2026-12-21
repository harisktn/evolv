//! WASM port of the evolv tick hot path. State lives in the Engine between ticks.

use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};
use wasm_bindgen::prelude::*;

#[derive(Default)]
struct FastU64Hasher(u64);

impl Hasher for FastU64Hasher {
    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        let mut h = 0xcbf29ce484222325u64;
        for &b in bytes {
            h ^= b as u64;
            h = h.wrapping_mul(0x100000001b3);
        }
        self.0 = h;
    }
    #[inline]
    fn write_u64(&mut self, i: u64) {
        let mut x = i;
        x = (x ^ (x >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        x = (x ^ (x >> 27)).wrapping_mul(0x94d049bb133111eb);
        self.0 = x ^ (x >> 31);
    }
}

type GeneDistCache = HashMap<u64, f64, BuildHasherDefault<FastU64Hasher>>;
const GENE_DIST_CACHE_MAX: usize = 200_000;

const INPUT_COUNT: usize = 40;
const HIDDEN_COUNT: usize = 12;
const OUTPUT_COUNT: usize = 16;
const MEMORY_SLOT_COUNT: usize = 4;
const MEMORY_VALUE_OUT0: usize = 8;
const MEMORY_GATE_OUT0: usize = 12;
const W1_WEIGHTS: usize = HIDDEN_COUNT * INPUT_COUNT; // 480 (16-byte aligned rows of 40)
const W2_WEIGHTS: usize = OUTPUT_COUNT * HIDDEN_COUNT; // 192 (16-byte aligned rows of 12)
const W1_LEN: usize = HIDDEN_COUNT * (INPUT_COUNT + 1); // 492 (JS flat format: row + inline bias)
const W2_LEN: usize = OUTPUT_COUNT * (HIDDEN_COUNT + 1); // 208 (JS flat format: row + inline bias)

const FOOD_MAX: f64 = 1.0;
const CREATURE_RADIUS: f64 = 0.375;
const LOOK_DISTANCE: f64 = 1.0;
const COS_EYE_SIDE: f64 = 0.8660254037844386; // cos(30 deg)
const SIN_EYE_SIDE: f64 = 0.5; // sin(30 deg)
const TURN_MAX: f64 = 20.0 * std::f64::consts::PI / 180.0;
const SPEED_SCALE: f64 = 0.36;
const SPIKE_MAX_LENGTH: f64 = 1.0;
const SPIKE_COST_X: f64 = 0.006;
const SPIKE_DAMAGE: f64 = 0.06;
const WATER_SPEED_FACTOR: f64 = 0.45;
const OXYGEN_DRAIN_WATER: f64 = 0.012;
const OXYGEN_REGEN_LAND: f64 = 0.05;
const GESTATION_DURATION: i32 = 200;
const GESTATION_ENERGY_DRAIN: f64 = 0.0035;
const GESTATION_MIN_ENERGY_TO_START: f64 = 0.55;
const GESTATION_MISCARRIAGE_ENERGY: f64 = 0.12;
const BIRTH_ENERGY_COST: f64 = 0.3;
const BIRTH_ENERGY_TO_CHILD: f64 = 0.7;
const FOOD_REGEN_PER_TICK: f64 = 0.00025;
const IDLE_ENERGY_COST: f64 = 0.0008;
const MOVE_ENERGY_COST: f64 = 0.0075;
const EAT_RATE: f64 = 0.04;
const EAT_EFFICIENCY: f64 = 0.85;
const HEALTH_RECOVER: f64 = 0.003;
const HEALTH_DECAY_LOW: f64 = 0.004;
const HEALTH_DECAY_EMPTY: f64 = 0.012;
const BODY_STAT_BASE: f64 = 50.0;
const HEREDITY_POINTS: f64 = 100.0;
const SPATIAL_CELL_SIZE: f64 = 2.0;
const KIND_LAND: u8 = 0;
const KIND_WATER: u8 = 1;
const KIND_ROCK: u8 = 2;
const FOOD_Q_MAX: f64 = 65535.0;
const FOOD_Q_INV: f64 = FOOD_MAX / FOOD_Q_MAX;
const CHUNK_SHIFT: usize = 4; // 16×16 tiles per chunk = 2 KB (half a 4 KB page)
const CHUNK_MASK: usize = (1 << CHUNK_SHIFT) - 1;
const REGEN_NORMALIZE_THRESHOLD: f64 = 4096.0;

/// Packed 8-byte tile (1 cache line / TLB page instead of 3 separate arrays).
#[derive(Clone, Copy)]
#[repr(C)]
struct Tile {
    regen_base: f32,
    food_q: u16,
    kind: u8,
    _pad: u8,
}

impl Tile {
    #[inline(always)]
    fn from_raw(kind: u8, food: f32) -> Self {
        let fq = if kind == KIND_ROCK {
            0
        } else {
            (((food as f64) / FOOD_MAX).clamp(0.0, 1.0) * FOOD_Q_MAX + 0.5) as u16
        };
        Self {
            regen_base: 0.0,
            food_q: fq,
            kind,
            _pad: 0,
        }
    }
}

#[inline(always)]
fn hash2_f32(x: i32, y: i32, seed: u32) -> f32 {
    let mut h = (x as u32)
        .wrapping_mul(374761393)
        .wrapping_add((y as u32).wrapping_mul(668265263))
        .wrapping_add(seed.wrapping_mul(2246822519));
    h = (h ^ (h >> 13)).wrapping_mul(1274126177);
    h ^= h >> 16;
    (h & 0x00ff_ffff) as f32 * (1.0 / 16777216.0)
}

#[inline(always)]
fn value_noise_f32(x: f32, y: f32, seed: u32) -> f32 {
    let x0 = x.floor() as i32;
    let y0 = y.floor() as i32;
    let fx = x - x0 as f32;
    let fy = y - y0 as f32;
    let sx = fx * fx * (3.0 - 2.0 * fx);
    let sy = fy * fy * (3.0 - 2.0 * fy);
    let a = hash2_f32(x0, y0, seed);
    let b = hash2_f32(x0 + 1, y0, seed);
    let c = hash2_f32(x0, y0 + 1, seed);
    let d = hash2_f32(x0 + 1, y0 + 1, seed);
    let ab = a + (b - a) * sx;
    let cd = c + (d - c) * sx;
    ab + (cd - ab) * sy
}

#[inline(always)]
fn fbm_f32(x: f32, y: f32, seed: u32, octaves: u32) -> f32 {
    let mut value = 0.0f32;
    let mut amp = 0.5f32;
    let mut freq = 1.0f32;
    for i in 0..octaves {
        value += amp * value_noise_f32(x * freq, y * freq, seed.wrapping_add(i * 19));
        amp *= 0.5;
        freq *= 2.0;
    }
    value
}

/// Stored separately from `Creature` (SoA) with 16-byte aligned weight rows for SIMD.
#[derive(Clone)]
#[repr(C, align(16))]
struct Brain {
    w1: [f32; W1_WEIGHTS],
    b1: [f32; HIDDEN_COUNT],
    w2: [f32; W2_WEIGHTS],
    b2: [f32; OUTPUT_COUNT],
}

#[derive(Clone, Copy)]
struct Body {
    land_speed: f64,
    water_speed: f64,
    oxygen: f64,
    max_health: f64,
    spike_damage: f64,
}

#[derive(Clone)]
struct Creature {
    id: u32,
    x: f64,
    y: f64,
    heading: f64,
    energy: f64,
    health: f64,
    oxygen: f64,
    alive: bool,
    age: u32,
    gestation: i32,
    mate_brain: Option<Box<Brain>>,
    mate_body: Option<Body>,
    mate_cost_mult: f64,
    body: Body,
    memory: [f64; MEMORY_SLOT_COUNT],
    last_speed: f64,
    last_turn: f64,
    last_eat: f64,
    last_gestate: f64,
    last_spike: f64,
    color_r: f64,
    color_g: f64,
    color_b: f64,
}

struct WorldParams {
    land_regen: f64,
    water_regen: f64,
    water_oxygen_depletion: f64,
    land_impedance: f64,
    water_impedance: f64,
    max_mate_distance: f64,
    mate_cost_free_distance: f64,
    mate_cost_at_max: f64,
    /// Max ticks a creature may live. 0 = unlimited.
    lifespan: f64,
}

impl Default for WorldParams {
    fn default() -> Self {
        Self {
            land_regen: 1.0,
            water_regen: 1.0,
            water_oxygen_depletion: 1.0,
            land_impedance: 1.0,
            water_impedance: 1.0,
            max_mate_distance: 0.35,
            mate_cost_free_distance: 0.05,
            mate_cost_at_max: 3.0,
            lifespan: 0.0,
        }
    }
}

struct Rng(u32);

impl Rng {
    fn next_f64(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(1 | t);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t));
        ((t ^ (t >> 14)) >> 0) as f64 / 4294967296.0
    }
}

fn stat_multiplier(points: f64) -> f64 {
    (BODY_STAT_BASE + points) / BODY_STAT_BASE
}

fn max_health_capacity(body: &Body) -> f64 {
    stat_multiplier(body.max_health)
}

fn max_oxygen_capacity(body: &Body) -> f64 {
    stat_multiplier(body.oxygen)
}

fn normalize_body(b: Body) -> Body {
    let keys = [
        b.land_speed.max(0.0),
        b.water_speed.max(0.0),
        b.oxygen.max(0.0),
        b.max_health.max(0.0),
        b.spike_damage.max(0.0),
    ];
    let sum: f64 = keys.iter().sum();
    if sum <= 1e-9 {
        let even = HEREDITY_POINTS / 5.0;
        return Body {
            land_speed: even,
            water_speed: even,
            oxygen: even,
            max_health: even,
            spike_damage: even,
        };
    }
    let scale = HEREDITY_POINTS / sum;
    let mut out = [
        keys[0] * scale,
        keys[1] * scale,
        keys[2] * scale,
        keys[3] * scale,
        keys[4] * scale,
    ];
    let mut used = 0.0;
    for i in 0..4 {
        out[i] = (out[i] * 1000.0).round() / 1000.0;
        used += out[i];
    }
    out[4] = (HEREDITY_POINTS - used).max(0.0);
    Body {
        land_speed: out[0],
        water_speed: out[1],
        oxygen: out[2],
        max_health: out[3],
        spike_damage: out[4],
    }
}

fn average_body(a: &Body, b: &Body) -> Body {
    normalize_body(Body {
        land_speed: (a.land_speed + b.land_speed) * 0.5,
        water_speed: (a.water_speed + b.water_speed) * 0.5,
        oxygen: (a.oxygen + b.oxygen) * 0.5,
        max_health: (a.max_health + b.max_health) * 0.5,
        spike_damage: (a.spike_damage + b.spike_damage) * 0.5,
    })
}

fn mutate_body(genes: &Body, rng: &mut Rng, scale: f64) -> Body {
    let mut raw = *genes;
    let mut bump = |v: &mut f64| {
        *v += (rng.next_f64() * 2.0 - 1.0) * scale;
        if rng.next_f64() < 0.05 {
            *v += (rng.next_f64() * 2.0 - 1.0) * scale * 3.0;
        }
    };
    bump(&mut raw.land_speed);
    bump(&mut raw.water_speed);
    bump(&mut raw.oxygen);
    bump(&mut raw.max_health);
    bump(&mut raw.spike_damage);
    normalize_body(raw)
}

fn average_brains(a: &Brain, b: &Brain) -> Brain {
    let mut w1 = [0.0f32; W1_WEIGHTS];
    let mut b1 = [0.0f32; HIDDEN_COUNT];
    let mut w2 = [0.0f32; W2_WEIGHTS];
    let mut b2 = [0.0f32; OUTPUT_COUNT];
    for i in 0..W1_WEIGHTS {
        w1[i] = (a.w1[i] + b.w1[i]) * 0.5;
    }
    for i in 0..HIDDEN_COUNT {
        b1[i] = (a.b1[i] + b.b1[i]) * 0.5;
    }
    for i in 0..W2_WEIGHTS {
        w2[i] = (a.w2[i] + b.w2[i]) * 0.5;
    }
    for i in 0..OUTPUT_COUNT {
        b2[i] = (a.b2[i] + b.b2[i]) * 0.5;
    }
    Brain { w1, b1, w2, b2 }
}

fn mutate_array(src: &[f32], rng: &mut Rng, scale: f64, out: &mut [f32]) {
    let scale = scale as f32;
    for i in 0..src.len() {
        let mut w = src[i];
        if rng.next_f64() < 0.08 {
            w += (rng.next_f64() as f32 * 2.0 - 1.0) * scale * 3.0;
        } else {
            w += (rng.next_f64() as f32 * 2.0 - 1.0) * scale;
        }
        out[i] = w.clamp(-3.0, 3.0);
    }
}

fn mutate_brain(parent: &Brain, rng: &mut Rng, scale: f64) -> Brain {
    let mut w1 = [0.0f32; W1_WEIGHTS];
    let mut b1 = [0.0f32; HIDDEN_COUNT];
    let mut w2 = [0.0f32; W2_WEIGHTS];
    let mut b2 = [0.0f32; OUTPUT_COUNT];
    mutate_array(&parent.w1, rng, scale, &mut w1);
    mutate_array(&parent.b1, rng, scale, &mut b1);
    mutate_array(&parent.w2, rng, scale, &mut w2);
    mutate_array(&parent.b2, rng, scale, &mut b2);
    Brain { w1, b1, w2, b2 }
}

#[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
#[inline(always)]
fn fast_tanh(x: f32) -> f32 {
    if x >= 5.0 {
        return 1.0;
    }
    if x <= -5.0 {
        return -1.0;
    }
    let x2 = x * x;
    let num = x * (135135.0 + x2 * (17325.0 + x2 * (378.0 + x2)));
    let den = 135135.0 + x2 * (62370.0 + x2 * (3150.0 + x2 * 28.0));
    (num / den).clamp(-1.0, 1.0)
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[inline(always)]
unsafe fn fast_tanh_x4(x: core::arch::wasm32::v128) -> core::arch::wasm32::v128 {
    use core::arch::wasm32::*;
    let x = f32x4_max(f32x4_splat(-5.0), f32x4_min(f32x4_splat(5.0), x));
    let x2 = f32x4_mul(x, x);
    let num = f32x4_mul(
        x,
        f32x4_add(
            f32x4_splat(135135.0),
            f32x4_mul(
                x2,
                f32x4_add(
                    f32x4_splat(17325.0),
                    f32x4_mul(x2, f32x4_add(f32x4_splat(378.0), x2)),
                ),
            ),
        ),
    );
    let den = f32x4_add(
        f32x4_splat(135135.0),
        f32x4_mul(
            x2,
            f32x4_add(
                f32x4_splat(62370.0),
                f32x4_mul(
                    x2,
                    f32x4_add(f32x4_splat(3150.0), f32x4_mul(x2, f32x4_splat(28.0))),
                ),
            ),
        ),
    );
    f32x4_max(
        f32x4_splat(-1.0),
        f32x4_min(f32x4_splat(1.0), f32x4_div(num, den)),
    )
}

#[inline(always)]
fn pair_key(id_a: u32, id_b: u32) -> u64 {
    if id_a < id_b {
        ((id_a as u64) << 32) | (id_b as u64)
    } else {
        ((id_b as u64) << 32) | (id_a as u64)
    }
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[inline(always)]
unsafe fn dense_4rows_tanh(
    w: *const f32,
    b: *const f32,
    inp: *const f32,
    cols: usize,
    out: *mut f32,
) {
    use core::arch::wasm32::*;
    let mut a0 = f32x4_splat(0.0);
    let mut a1 = f32x4_splat(0.0);
    let mut a2 = f32x4_splat(0.0);
    let mut a3 = f32x4_splat(0.0);
    let r0 = w;
    let r1 = w.add(cols);
    let r2 = w.add(cols * 2);
    let r3 = w.add(cols * 3);
    let mut i = 0;
    while i < cols {
        let vx = v128_load(inp.add(i) as *const v128);
        a0 = f32x4_add(a0, f32x4_mul(v128_load(r0.add(i) as *const v128), vx));
        a1 = f32x4_add(a1, f32x4_mul(v128_load(r1.add(i) as *const v128), vx));
        a2 = f32x4_add(a2, f32x4_mul(v128_load(r2.add(i) as *const v128), vx));
        a3 = f32x4_add(a3, f32x4_mul(v128_load(r3.add(i) as *const v128), vx));
        i += 4;
    }
    // Horizontal sum of each of the 4 accumulators via shuffle/add.
    let s01 = f32x4_add(
        i32x4_shuffle::<0, 2, 4, 6>(a0, a1),
        i32x4_shuffle::<1, 3, 5, 7>(a0, a1),
    );
    let s23 = f32x4_add(
        i32x4_shuffle::<0, 2, 4, 6>(a2, a3),
        i32x4_shuffle::<1, 3, 5, 7>(a2, a3),
    );
    let sums = f32x4_add(
        i32x4_shuffle::<0, 2, 4, 6>(s01, s23),
        i32x4_shuffle::<1, 3, 5, 7>(s01, s23),
    );
    let vb = v128_load(b as *const v128);
    let res = fast_tanh_x4(f32x4_add(sums, vb));
    v128_store(out as *mut v128, res);
}

#[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
#[inline(always)]
fn dot_f32(a: &[f32], b: &[f32], len: usize) -> f32 {
    let mut sum = 0.0f32;
    for i in 0..len {
        sum += a[i] * b[i];
    }
    sum
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[inline(always)]
fn l1_slice_bounded(a: &[f32], b: &[f32], mut sum: f32, limit: f32) -> f32 {
    use core::arch::wasm32::*;
    unsafe {
        let mut acc = f32x4_splat(0.0);
        let ap = a.as_ptr();
        let bp = b.as_ptr();
        let len = a.len();
        let mut i = 0;
        while i + 16 <= len {
            let d0 = f32x4_abs(f32x4_sub(
                v128_load(ap.add(i) as *const v128),
                v128_load(bp.add(i) as *const v128),
            ));
            let d1 = f32x4_abs(f32x4_sub(
                v128_load(ap.add(i + 4) as *const v128),
                v128_load(bp.add(i + 4) as *const v128),
            ));
            let d2 = f32x4_abs(f32x4_sub(
                v128_load(ap.add(i + 8) as *const v128),
                v128_load(bp.add(i + 8) as *const v128),
            ));
            let d3 = f32x4_abs(f32x4_sub(
                v128_load(ap.add(i + 12) as *const v128),
                v128_load(bp.add(i + 12) as *const v128),
            ));
            acc = f32x4_add(acc, f32x4_add(f32x4_add(d0, d1), f32x4_add(d2, d3)));
            i += 16;
            if limit.is_finite() {
                let cur = sum
                    + f32x4_extract_lane::<0>(acc)
                    + f32x4_extract_lane::<1>(acc)
                    + f32x4_extract_lane::<2>(acc)
                    + f32x4_extract_lane::<3>(acc);
                if cur > limit {
                    return cur;
                }
            }
        }
        while i + 4 <= len {
            let d = f32x4_abs(f32x4_sub(
                v128_load(ap.add(i) as *const v128),
                v128_load(bp.add(i) as *const v128),
            ));
            acc = f32x4_add(acc, d);
            i += 4;
        }
        sum += f32x4_extract_lane::<0>(acc)
            + f32x4_extract_lane::<1>(acc)
            + f32x4_extract_lane::<2>(acc)
            + f32x4_extract_lane::<3>(acc);
        while i < len {
            sum += (*ap.add(i) - *bp.add(i)).abs();
            i += 1;
        }
        sum
    }
}

#[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
#[inline(always)]
fn l1_slice_bounded(a: &[f32], b: &[f32], mut sum: f32, limit: f32) -> f32 {
    for i in 0..a.len() {
        sum += (a[i] - b[i]).abs();
        if sum > limit {
            return sum;
        }
    }
    sum
}

const TOTAL_WEIGHTS_X2: f32 = ((W1_LEN + W2_LEN) * 2) as f32;

fn genetic_distance(a: &Brain, b: &Brain) -> f64 {
    let s1 = l1_slice_bounded(&a.w1, &b.w1, 0.0, f32::INFINITY);
    let s2 = l1_slice_bounded(&a.b1, &b.b1, s1, f32::INFINITY);
    let s3 = l1_slice_bounded(&a.w2, &b.w2, s2, f32::INFINITY);
    let s4 = l1_slice_bounded(&a.b2, &b.b2, s3, f32::INFINITY);
    ((s4 / TOTAL_WEIGHTS_X2) as f64).min(1.0)
}

const GENE_DIM: usize = W1_LEN + W2_LEN;

fn fill_gene_vector(brain: &Brain, out: &mut [f64]) {
    debug_assert_eq!(out.len(), GENE_DIM);
    for j in 0..HIDDEN_COUNT {
        let src = j * INPUT_COUNT;
        let dst = j * (INPUT_COUNT + 1);
        for i in 0..INPUT_COUNT {
            out[dst + i] = brain.w1[src + i] as f64;
        }
        out[dst + INPUT_COUNT] = brain.b1[j] as f64;
    }
    for k in 0..OUTPUT_COUNT {
        let src = k * HIDDEN_COUNT;
        let dst = W1_LEN + k * (HIDDEN_COUNT + 1);
        for j in 0..HIDDEN_COUNT {
            out[dst + j] = brain.w2[src + j] as f64;
        }
        out[dst + HIDDEN_COUNT] = brain.b2[k] as f64;
    }
}

fn gene_dot(a: &[f64], b: &[f64]) -> f64 {
    let mut s = 0.0;
    for i in 0..a.len() {
        s += a[i] * b[i];
    }
    s
}

fn gene_norm(v: &[f64]) -> f64 {
    let n = gene_dot(v, v).sqrt();
    if n == 0.0 {
        1.0
    } else {
        n
    }
}

fn power_iteration(centered: &[f64], n: usize, dim: usize, orthogonal_to: Option<&[f64]>) -> Vec<f64> {
    let mut v = vec![0.0; dim];
    for i in 0..dim {
        v[i] = ((i as f64) * 12.9898).sin() * 0.5 + 0.5;
    }
    if let Some(axis) = orthogonal_to {
        let proj = gene_dot(&v, axis);
        for i in 0..dim {
            v[i] -= proj * axis[i];
        }
    }
    let mut nrm = gene_norm(&v);
    for x in &mut v {
        *x /= nrm;
    }

    for _ in 0..12 {
        let mut w = vec![0.0; dim];
        for row in 0..n {
            let x = &centered[row * dim..(row + 1) * dim];
            let coeff = gene_dot(x, &v);
            for i in 0..dim {
                w[i] += coeff * x[i];
            }
        }
        if let Some(axis) = orthogonal_to {
            let proj = gene_dot(&w, axis);
            for i in 0..dim {
                w[i] -= proj * axis[i];
            }
        }
        nrm = gene_norm(&w);
        for i in 0..dim {
            v[i] = w[i] / nrm;
        }
    }
    v
}

/// Returns Some(dist) if dist <= max_d, else None (early-outs on uncached pairs).
fn genetic_distance_bounded(a: &Brain, b: &Brain, max_d: f64) -> Option<f64> {
    if max_d >= 1.0 {
        return Some(genetic_distance(a, b));
    }
    let limit = (max_d as f32) * TOTAL_WEIGHTS_X2;
    let s1 = l1_slice_bounded(&a.w1, &b.w1, 0.0, limit);
    if s1 > limit {
        return None;
    }
    let s2 = l1_slice_bounded(&a.b1, &b.b1, s1, limit);
    if s2 > limit {
        return None;
    }
    let s3 = l1_slice_bounded(&a.w2, &b.w2, s2, limit);
    if s3 > limit {
        return None;
    }
    let s4 = l1_slice_bounded(&a.b2, &b.b2, s3, limit);
    if s4 > limit {
        return None;
    }
    Some(((s4 / TOTAL_WEIGHTS_X2) as f64).min(1.0))
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
fn forward(brain: &Brain, inputs: &[f32; INPUT_COUNT], out: &mut [f32; OUTPUT_COUNT]) {
    let mut hidden = [0.0f32; HIDDEN_COUNT];
    unsafe {
        let mut j = 0;
        while j < HIDDEN_COUNT {
            dense_4rows_tanh(
                brain.w1.as_ptr().add(j * INPUT_COUNT),
                brain.b1.as_ptr().add(j),
                inputs.as_ptr(),
                INPUT_COUNT,
                hidden.as_mut_ptr().add(j),
            );
            j += 4;
        }
        let mut k = 0;
        while k < OUTPUT_COUNT {
            dense_4rows_tanh(
                brain.w2.as_ptr().add(k * HIDDEN_COUNT),
                brain.b2.as_ptr().add(k),
                hidden.as_ptr(),
                HIDDEN_COUNT,
                out.as_mut_ptr().add(k),
            );
            k += 4;
        }
    }
}

#[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
fn forward(brain: &Brain, inputs: &[f32; INPUT_COUNT], out: &mut [f32; OUTPUT_COUNT]) {
    let mut hidden = [0.0f32; HIDDEN_COUNT];
    for j in 0..HIDDEN_COUNT {
        let row = j * INPUT_COUNT;
        let sum = brain.b1[j] + dot_f32(&brain.w1[row..], inputs, INPUT_COUNT);
        hidden[j] = fast_tanh(sum);
    }
    for k in 0..OUTPUT_COUNT {
        let row = k * HIDDEN_COUNT;
        let sum = brain.b2[k] + dot_f32(&brain.w2[row..], &hidden, HIDDEN_COUNT);
        out[k] = fast_tanh(sum);
    }
}

fn mate_cost_multiplier(params: &WorldParams, genetic_dist: f64) -> Option<f64> {
    let max_d = params.max_mate_distance.max(1e-6);
    let free_d = params.mate_cost_free_distance.clamp(0.0, max_d);
    let at_max = params.mate_cost_at_max.max(1.0);
    if genetic_dist > max_d {
        return None;
    }
    if genetic_dist <= free_d {
        return Some(1.0);
    }
    if free_d >= max_d {
        return Some(at_max);
    }
    let t = (genetic_dist - free_d) / (max_d - free_d);
    Some(1.0 + t * (at_max - 1.0))
}

fn spike_length_and_cost(length_norm: f64) -> (f64, f64) {
    let length = length_norm.clamp(0.0, 1.0) * SPIKE_MAX_LENGTH;
    if length < 0.02 {
        return (0.0, 0.0);
    }
    let energy_cost = SPIKE_COST_X + SPIKE_COST_X * (length / SPIKE_MAX_LENGTH);
    (length, energy_cost)
}

fn wrap_heading(mut h: f64) -> f64 {
    let tau = std::f64::consts::PI * 2.0;
    h %= tau;
    if h < 0.0 {
        h += tau;
    }
    h
}

fn gestation_progress(c: &Creature) -> f64 {
    if c.gestation < 0 {
        0.0
    } else {
        (c.gestation as f64 / GESTATION_DURATION as f64).min(1.0)
    }
}

const GRID_NONE: u32 = u32::MAX;

const GRID_DEAD: u32 = u32::MAX;

#[derive(Clone, Copy)]
struct GridNode {
    x: f64,
    y: f64,
    id: u32,
    next: u32,
}

/// Power-of-two spatial hash grid with 1-bit occupancy bitset, compact inline positions,
/// and dirty-bucket tracking. Scales with creature count (e.g. 16 KB for 1,000 creatures)
/// instead of map area, keeping lookups in L1/L2 even on 5000×5000 worlds.
struct SpatialGrid {
    cols: usize,
    rows: usize,
    inv_cell: f64,
    mask: usize,
    head: Vec<u32>,
    occ: Vec<u64>,
    nodes: Vec<GridNode>,
    used_buckets: Vec<usize>,
}

impl SpatialGrid {
    fn new() -> Self {
        let buckets = 1024;
        Self {
            cols: 1,
            rows: 1,
            inv_cell: 1.0 / SPATIAL_CELL_SIZE,
            mask: buckets - 1,
            head: vec![GRID_NONE; buckets],
            occ: vec![0; buckets >> 6],
            nodes: Vec::new(),
            used_buckets: Vec::new(),
        }
    }

    #[inline(always)]
    fn bucket(&self, cx: usize, cy: usize) -> usize {
        let mut h = (cx as u64)
            .wrapping_mul(0x9e37_79b9_7f4a_7c15)
            ^ (cy as u64).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        h ^= h >> 30;
        (h as usize) & self.mask
    }

    #[inline(always)]
    fn is_occupied(&self, bucket: usize) -> bool {
        (self.occ[bucket >> 6] & (1u64 << (bucket & 63))) != 0
    }

    #[inline(always)]
    fn mark_dead(&mut self, idx: usize) {
        if idx < self.nodes.len() {
            self.nodes[idx].id = GRID_DEAD;
        }
    }

    fn rebuild(&mut self, creatures: &[Creature], world_w: f64, world_h: f64) {
        let cols = ((world_w / SPATIAL_CELL_SIZE).ceil() as usize).max(1);
        let rows = ((world_h / SPATIAL_CELL_SIZE).ceil() as usize).max(1);
        let target_buckets = (creatures.len().saturating_mul(4))
            .next_power_of_two()
            .max(1024);
        if self.head.len() != target_buckets {
            self.head = vec![GRID_NONE; target_buckets];
            self.occ = vec![0; target_buckets >> 6];
            self.mask = target_buckets - 1;
            self.used_buckets.clear();
        } else {
            for b in self.used_buckets.drain(..) {
                self.head[b] = GRID_NONE;
                self.occ[b >> 6] = 0;
            }
        }
        let dead_node = GridNode {
            x: 0.0,
            y: 0.0,
            id: GRID_DEAD,
            next: GRID_NONE,
        };
        if self.nodes.len() < creatures.len() {
            self.nodes.resize(creatures.len(), dead_node);
        }
        self.cols = cols;
        self.rows = rows;
        let inv = 1.0 / SPATIAL_CELL_SIZE;
        self.inv_cell = inv;
        for (i, c) in creatures.iter().enumerate() {
            if !c.alive {
                self.nodes[i].id = GRID_DEAD;
                continue;
            }
            let cx = (c.x * inv).floor() as isize;
            let cy = (c.y * inv).floor() as isize;
            if cx < 0 || cy < 0 || cx as usize >= cols || cy as usize >= rows {
                self.nodes[i].id = GRID_DEAD;
                continue;
            }
            let b = self.bucket(cx as usize, cy as usize);
            let prev = self.head[b];
            if prev == GRID_NONE {
                self.used_buckets.push(b);
                self.occ[b >> 6] |= 1u64 << (b & 63);
            }
            self.nodes[i] = GridNode {
                x: c.x,
                y: c.y,
                id: c.id,
                next: prev,
            };
            self.head[b] = i as u32;
        }
    }

    #[inline(always)]
    fn cell_bounds(
        &self,
        min_x: f64,
        max_x: f64,
        min_y: f64,
        max_y: f64,
    ) -> Option<(usize, usize, usize, usize)> {
        let inv = self.inv_cell;
        let x0 = (min_x * inv).floor() as isize;
        let x1 = (max_x * inv).floor() as isize;
        let y0 = (min_y * inv).floor() as isize;
        let y1 = (max_y * inv).floor() as isize;
        if x1 < 0 || y1 < 0 || x0 >= self.cols as isize || y0 >= self.rows as isize {
            return None;
        }
        Some((
            x0.max(0) as usize,
            (x1 as usize).min(self.cols - 1),
            y0.max(0) as usize,
            (y1 as usize).min(self.rows - 1),
        ))
    }

    /// Exact AABB cell query (at most 2×2 cells since CREATURE_RADIUS < SPATIAL_CELL_SIZE / 2).
    fn find_at(&self, x: f64, y: f64, self_id: u32) -> Option<usize> {
        let r = CREATURE_RADIUS;
        let (x0, x1, y0, y1) = self.cell_bounds(x - r, x + r, y - r, y + r)?;
        let r2 = r * r;
        let mut best: Option<usize> = None;
        let mut best_d = f64::INFINITY;
        for cy in y0..=y1 {
            for cx in x0..=x1 {
                let b = self.bucket(cx, cy);
                if !self.is_occupied(b) {
                    continue;
                }
                let mut cur = self.head[b];
                while cur != GRID_NONE {
                    let idx = cur as usize;
                    let node = self.nodes[idx];
                    cur = node.next;
                    if node.id == GRID_DEAD || node.id == self_id {
                        continue;
                    }
                    let dx = node.x - x;
                    let dy = node.y - y;
                    let d = dx * dx + dy * dy;
                    if d <= r2 && d < best_d {
                        best_d = d;
                        best = Some(idx);
                    }
                }
            }
        }
        best
    }

    /// Gather all alive neighbors within `radius` of `(x, y)` once for multi-eye testing.
    fn gather_radius(
        &self,
        x: f64,
        y: f64,
        radius: f64,
        self_id: u32,
        out: &mut Vec<(usize, f64, f64)>,
    ) {
        out.clear();
        let Some((x0, x1, y0, y1)) =
            self.cell_bounds(x - radius, x + radius, y - radius, y + radius)
        else {
            return;
        };
        let r2 = radius * radius;
        for cy in y0..=y1 {
            for cx in x0..=x1 {
                let b = self.bucket(cx, cy);
                if !self.is_occupied(b) {
                    continue;
                }
                let mut cur = self.head[b];
                while cur != GRID_NONE {
                    let idx = cur as usize;
                    let node = self.nodes[idx];
                    cur = node.next;
                    if node.id == GRID_DEAD || node.id == self_id {
                        continue;
                    }
                    let dx = node.x - x;
                    let dy = node.y - y;
                    if dx * dx + dy * dy <= r2 {
                        out.push((idx, node.x, node.y));
                    }
                }
            }
        }
    }
}

#[wasm_bindgen]
pub struct Engine {
    width: u32,
    height: u32,
    chunks_x: usize,
    tile_size: f64,
    inv_tile_size: f64,
    /// 16×16 chunked array of packed 8-byte tiles.
    tiles: Vec<Tile>,
    cum_land_regen: f64,
    cum_water_regen: f64,
    creatures: Vec<Creature>,
    /// Index-matched with `creatures`; kept separate so `Creature` stays small and cache-hot.
    brains: Vec<Brain>,
    next_creature_id: u32,
    tick: u32,
    params: WorldParams,
    rng: Rng,
    grid: SpatialGrid,
    spike_intents: Vec<f64>,
    gene_dist_cache: GeneDistCache,
    paired: Vec<bool>,
    hit_ids: Vec<u32>,
    victims: Vec<usize>,
    eye_candidates: Vec<(usize, f64, f64)>,
    newborn_creatures: Vec<Creature>,
    newborn_brains: Vec<Brain>,
}

/// Read JS flat layout (each row followed by its inline bias) into 16-byte aligned `Brain`.
fn read_brain(w1: &[f64], w2: &[f64], off1: usize, off2: usize) -> Brain {
    let mut brain = Brain {
        w1: [0.0f32; W1_WEIGHTS],
        b1: [0.0f32; HIDDEN_COUNT],
        w2: [0.0f32; W2_WEIGHTS],
        b2: [0.0f32; OUTPUT_COUNT],
    };
    for j in 0..HIDDEN_COUNT {
        let src = off1 + j * (INPUT_COUNT + 1);
        let dst = j * INPUT_COUNT;
        for i in 0..INPUT_COUNT {
            brain.w1[dst + i] = w1[src + i] as f32;
        }
        brain.b1[j] = w1[src + INPUT_COUNT] as f32;
    }
    for k in 0..OUTPUT_COUNT {
        let src = off2 + k * (HIDDEN_COUNT + 1);
        let dst = k * HIDDEN_COUNT;
        for j in 0..HIDDEN_COUNT {
            brain.w2[dst + j] = w2[src + j] as f32;
        }
        brain.b2[k] = w2[src + HIDDEN_COUNT] as f32;
    }
    brain
}

/// Write aligned `Brain` back into JS flat layout (each row followed by its inline bias).
fn write_brain(brain: &Brain, dst1: &mut [f64], dst2: &mut [f64]) {
    for j in 0..HIDDEN_COUNT {
        let src = j * INPUT_COUNT;
        let dst = j * (INPUT_COUNT + 1);
        for i in 0..INPUT_COUNT {
            dst1[dst + i] = brain.w1[src + i] as f64;
        }
        dst1[dst + INPUT_COUNT] = brain.b1[j] as f64;
    }
    for k in 0..OUTPUT_COUNT {
        let src = k * HIDDEN_COUNT;
        let dst = k * (HIDDEN_COUNT + 1);
        for j in 0..HIDDEN_COUNT {
            dst2[dst + j] = brain.w2[src + j] as f64;
        }
        dst2[dst + HIDDEN_COUNT] = brain.b2[k] as f64;
    }
}

#[wasm_bindgen]
impl Engine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Engine {
        Engine {
            width: 0,
            height: 0,
            chunks_x: 0,
            tile_size: 1.0,
            inv_tile_size: 1.0,
            tiles: Vec::new(),
            cum_land_regen: 0.0,
            cum_water_regen: 0.0,
            creatures: Vec::new(),
            brains: Vec::new(),
            next_creature_id: 1,
            tick: 0,
            params: WorldParams::default(),
            rng: Rng(1),
            grid: SpatialGrid::new(),
            spike_intents: Vec::new(),
            gene_dist_cache: GeneDistCache::default(),
            paired: Vec::new(),
            hit_ids: Vec::new(),
            victims: Vec::new(),
            eye_candidates: Vec::new(),
            newborn_creatures: Vec::new(),
            newborn_brains: Vec::new(),
        }
    }

    pub fn set_params(
        &mut self,
        land_regen: f64,
        water_regen: f64,
        water_oxygen_depletion: f64,
        land_impedance: f64,
        water_impedance: f64,
        max_mate_distance: f64,
        mate_cost_free_distance: f64,
        mate_cost_at_max: f64,
        lifespan: f64,
    ) {
        self.params = WorldParams {
            land_regen,
            water_regen,
            water_oxygen_depletion,
            land_impedance,
            water_impedance,
            max_mate_distance,
            mate_cost_free_distance,
            mate_cost_at_max,
            lifespan: lifespan.max(0.0),
        };
    }

    /// Generate terrain directly inside WASM (16×16 chunked 8-byte tiles).
    #[allow(clippy::too_many_arguments)]
    pub fn generate_world(
        &mut self,
        width: u32,
        height: u32,
        tile_size: f64,
        seed: u32,
        noise_scale: f64,
        water_level: f64,
        rock_level: f64,
        octaves: u32,
        food_richness: f64,
    ) {
        let w = width as usize;
        let h = height as usize;
        let cx_count = (w + CHUNK_MASK) >> CHUNK_SHIFT;
        let cy_count = (h + CHUNK_MASK) >> CHUNK_SHIFT;
        let total = cx_count * cy_count * 256;
        let empty = Tile {
            regen_base: 0.0,
            food_q: 0,
            kind: KIND_ROCK,
            _pad: 0,
        };
        if self.tiles.len() != total {
            self.tiles = vec![empty; total];
        } else {
            self.tiles.fill(empty);
        }
        self.width = width;
        self.height = height;
        self.chunks_x = cx_count;
        self.tile_size = tile_size;
        self.inv_tile_size = 1.0 / tile_size.max(1e-9);
        self.cum_land_regen = 0.0;
        self.cum_water_regen = 0.0;

        let water = (water_level as f32).min(rock_level as f32 - 0.02);
        let rock = (rock_level as f32).max(water + 0.02);
        let oct = octaves.clamp(1, 8);
        let inv_w = if w > 0 { 1.0f32 / w as f32 } else { 0.0 };
        let inv_h = if h > 0 { 1.0f32 / h as f32 } else { 0.0 };
        let ns = noise_scale as f32;
        let rich_scale = ns * (5.1f32 / 3.2f32);
        let fr = food_richness as f32;
        let rich_seed = seed.wrapping_add(99);

        for ty in 0..h {
            let ny = ty as f32 * inv_h;
            let cy_base = (ty >> CHUNK_SHIFT) * cx_count;
            let ly = (ty & CHUNK_MASK) << CHUNK_SHIFT;
            for tx in 0..w {
                let nx = tx as f32 * inv_w;
                let elev = fbm_f32(nx * ns, ny * ns, seed, oct);
                let kind = if elev < water {
                    KIND_WATER
                } else if elev > rock {
                    KIND_ROCK
                } else {
                    KIND_LAND
                };
                let food = if kind == KIND_ROCK {
                    0.0
                } else {
                    let r = fbm_f32(nx * rich_scale + 20.0, ny * rich_scale - 8.0, rich_seed, oct);
                    let scale = if kind == KIND_WATER { 0.75f32 } else { 1.0f32 };
                    ((0.08 + r * 0.35) * scale * fr).clamp(0.0, 1.0)
                };
                let idx = ((cy_base + (tx >> CHUNK_SHIFT)) << 8) | ly | (tx & CHUNK_MASK);
                self.tiles[idx] = Tile::from_raw(kind, food);
            }
        }
        self.tick = 0;
        self.next_creature_id = 1;
        self.creatures.clear();
        self.brains.clear();
        self.gene_dist_cache.clear();
        self.rng = Rng(1);
    }

    /// Replace only creatures/tick/next_id (keeping the already-loaded/generated world tiles).
    #[allow(clippy::too_many_arguments)]
    pub fn load_creatures(
        &mut self,
        tick: u32,
        next_id: u32,
        count: u32,
        scalars: &[f64],
        body: &[f64],
        w1: &[f64],
        w2: &[f64],
        mate_w1: &[f64],
        mate_w2: &[f64],
        mate_body: &[f64],
    ) {
        self.tick = tick;
        self.next_creature_id = next_id;
        self.gene_dist_cache.clear();
        self.rng = Rng(tick.wrapping_mul(2654435761).wrapping_add(1).max(1));

        let n = count as usize;
        let stride = 24usize;
        assert_eq!(scalars.len(), n * stride);
        assert_eq!(body.len(), n * 5);
        assert_eq!(w1.len(), n * W1_LEN);
        assert_eq!(w2.len(), n * W2_LEN);

        let mut mate_i = 0usize;
        let mut pairs: Vec<(Creature, Brain)> = Vec::with_capacity(n);
        for i in 0..n {
            let s = &scalars[i * stride..];
            let has_mate = s[22] > 0.5;
            let mut mate_brain = None;
            let mut mate_body_v = None;
            if has_mate {
                mate_brain = Some(Box::new(read_brain(
                    mate_w1,
                    mate_w2,
                    mate_i * W1_LEN,
                    mate_i * W2_LEN,
                )));
                let mb = &mate_body[mate_i * 5..];
                mate_body_v = Some(Body {
                    land_speed: mb[0],
                    water_speed: mb[1],
                    oxygen: mb[2],
                    max_health: mb[3],
                    spike_damage: mb[4],
                });
                mate_i += 1;
            }
            let b = &body[i * 5..];
            pairs.push((
                Creature {
                    id: s[0] as u32,
                    x: s[1],
                    y: s[2],
                    heading: s[3],
                    energy: s[4],
                    health: s[5],
                    oxygen: s[6],
                    alive: s[7] > 0.5,
                    age: s[23].max(0.0) as u32,
                    gestation: s[8] as i32,
                    mate_cost_mult: s[9],
                    last_speed: s[10],
                    last_turn: s[11],
                    last_eat: s[12],
                    last_gestate: s[13],
                    last_spike: s[14],
                    color_r: s[15],
                    color_g: s[16],
                    color_b: s[17],
                    memory: [s[18], s[19], s[20], s[21]],
                    mate_brain,
                    mate_body: mate_body_v,
                    body: Body {
                        land_speed: b[0],
                        water_speed: b[1],
                        oxygen: b[2],
                        max_health: b[3],
                        spike_damage: b[4],
                    },
                },
                read_brain(w1, w2, i * W1_LEN, i * W2_LEN),
            ));
        }
        pairs.sort_by_key(|(c, _)| c.id);
        let mut creatures = Vec::with_capacity(n);
        let mut brains = Vec::with_capacity(n);
        for (c, br) in pairs {
            creatures.push(c);
            brains.push(br);
        }
        self.creatures = creatures;
        self.brains = brains;
    }

    /// Load full sim state from flat row-major buffers (`foods` is `Float32Array`).
    #[allow(clippy::too_many_arguments)]
    pub fn load(
        &mut self,
        width: u32,
        height: u32,
        tile_size: f64,
        tick: u32,
        next_id: u32,
        kinds: &[u8],
        foods: &[f32],
        count: u32,
        scalars: &[f64],
        body: &[f64],
        w1: &[f64],
        w2: &[f64],
        mate_w1: &[f64],
        mate_w2: &[f64],
        mate_body: &[f64],
    ) {
        let w = width as usize;
        let h = height as usize;
        let n_tiles = w * h;
        assert_eq!(kinds.len(), n_tiles);
        assert_eq!(foods.len(), n_tiles);
        let cx_count = (w + CHUNK_MASK) >> CHUNK_SHIFT;
        let cy_count = (h + CHUNK_MASK) >> CHUNK_SHIFT;
        let total = cx_count * cy_count * 256;
        let empty = Tile {
            regen_base: 0.0,
            food_q: 0,
            kind: KIND_ROCK,
            _pad: 0,
        };
        if self.tiles.len() != total {
            self.tiles = vec![empty; total];
        } else {
            self.tiles.fill(empty);
        }
        self.width = width;
        self.height = height;
        self.chunks_x = cx_count;
        self.tile_size = tile_size;
        self.inv_tile_size = 1.0 / tile_size.max(1e-9);
        self.cum_land_regen = 0.0;
        self.cum_water_regen = 0.0;

        for ty in 0..h {
            let row = ty * w;
            let cy_base = (ty >> CHUNK_SHIFT) * cx_count;
            let ly = (ty & CHUNK_MASK) << CHUNK_SHIFT;
            for tx in 0..w {
                let i = row + tx;
                let idx = ((cy_base + (tx >> CHUNK_SHIFT)) << 8) | ly | (tx & CHUNK_MASK);
                self.tiles[idx] = Tile::from_raw(kinds[i], foods[i]);
            }
        }

        self.load_creatures(
            tick, next_id, count, scalars, body, w1, w2, mate_w1, mate_w2, mate_body,
        );
    }

    pub fn tick_count(&self) -> u32 {
        self.tick
    }

    pub fn next_id(&self) -> u32 {
        self.next_creature_id
    }

    pub fn creature_count(&self) -> u32 {
        self.creatures.len() as u32
    }

    pub fn width(&self) -> u32 {
        self.width
    }

    pub fn height(&self) -> u32 {
        self.height
    }

    pub fn tile_size(&self) -> f64 {
        self.tile_size
    }

    pub fn fill_tiles(&self, kinds: &mut [u8], foods: &mut [f32]) {
        let w = self.width as usize;
        let h = self.height as usize;
        assert_eq!(kinds.len(), w * h);
        assert_eq!(foods.len(), w * h);
        for ty in 0..h {
            let row = ty * w;
            let cy_base = (ty >> CHUNK_SHIFT) * self.chunks_x;
            let ly = (ty & CHUNK_MASK) << CHUNK_SHIFT;
            for tx in 0..w {
                let idx = ((cy_base + (tx >> CHUNK_SHIFT)) << 8) | ly | (tx & CHUNK_MASK);
                let t = self.tiles[idx];
                kinds[row + tx] = t.kind;
                foods[row + tx] = self.tile_food_val(t) as f32;
            }
        }
    }

    pub fn fill_foods(&self, foods: &mut [f32]) {
        let w = self.width as usize;
        let h = self.height as usize;
        assert_eq!(foods.len(), w * h);
        for ty in 0..h {
            let row = ty * w;
            let cy_base = (ty >> CHUNK_SHIFT) * self.chunks_x;
            let ly = (ty & CHUNK_MASK) << CHUNK_SHIFT;
            for tx in 0..w {
                let idx = ((cy_base + (tx >> CHUNK_SHIFT)) << 8) | ly | (tx & CHUNK_MASK);
                foods[row + tx] = self.tile_food_val(self.tiles[idx]) as f32;
            }
        }
    }

    /// Fill only the visible viewport rectangle `[x0, x0+rw) × [y0, y0+rh)` into row-major `out`.
    pub fn fill_foods_rect(&self, x0: u32, y0: u32, rw: u32, rh: u32, out: &mut [f32]) {
        let w = self.width as usize;
        let h = self.height as usize;
        let sx = (x0 as usize).min(w);
        let sy = (y0 as usize).min(h);
        let cw = (rw as usize).min(w - sx);
        let ch = (rh as usize).min(h - sy);
        assert!(out.len() >= cw * ch);
        for dy in 0..ch {
            let ty = sy + dy;
            let out_row = dy * cw;
            let cy_base = (ty >> CHUNK_SHIFT) * self.chunks_x;
            let ly = (ty & CHUNK_MASK) << CHUNK_SHIFT;
            for dx in 0..cw {
                let tx = sx + dx;
                let idx = ((cy_base + (tx >> CHUNK_SHIFT)) << 8) | ly | (tx & CHUNK_MASK);
                out[out_row + dx] = self.tile_food_val(self.tiles[idx]) as f32;
            }
        }
    }

    /// Sample foods from `[x0, x0+rw) × [y0, y0+rh)` every `stride` tiles.
    /// Output is row-major `ceil(rw/stride) × ceil(rh/stride)`.
    pub fn fill_foods_strided(
        &self,
        x0: u32,
        y0: u32,
        rw: u32,
        rh: u32,
        stride: u32,
        out: &mut [f32],
    ) {
        let w = self.width as usize;
        let h = self.height as usize;
        let sx = (x0 as usize).min(w);
        let sy = (y0 as usize).min(h);
        let cw = (rw as usize).min(w - sx);
        let ch = (rh as usize).min(h - sy);
        let step = (stride as usize).max(1);
        let ow = if cw == 0 { 0 } else { (cw + step - 1) / step };
        let oh = if ch == 0 { 0 } else { (ch + step - 1) / step };
        assert!(out.len() >= ow * oh);
        for dy in 0..oh {
            let ty = (sy + dy * step).min(h.saturating_sub(1));
            let out_row = dy * ow;
            let cy_base = (ty >> CHUNK_SHIFT) * self.chunks_x;
            let ly = (ty & CHUNK_MASK) << CHUNK_SHIFT;
            for dx in 0..ow {
                let tx = (sx + dx * step).min(w.saturating_sub(1));
                let idx = ((cy_base + (tx >> CHUNK_SHIFT)) << 8) | ly | (tx & CHUNK_MASK);
                out[out_row + dx] = self.tile_food_val(self.tiles[idx]) as f32;
            }
        }
    }

    /// Lightweight per-creature snapshot for render/UI (no brains).
    /// Stride 23: id,x,y,heading,energy,health,oxygen,alive,gestation,mateCost,
    /// lastSpeed,lastTurn,lastEat,lastGestate,lastSpike,r,g,b,mem0..3,age
    pub fn fill_render(&self, out: &mut [f64]) {
        const STRIDE: usize = 23;
        assert_eq!(out.len(), self.creatures.len() * STRIDE);
        for (i, c) in self.creatures.iter().enumerate() {
            let s = i * STRIDE;
            out[s] = c.id as f64;
            out[s + 1] = c.x;
            out[s + 2] = c.y;
            out[s + 3] = c.heading;
            out[s + 4] = c.energy;
            out[s + 5] = c.health;
            out[s + 6] = c.oxygen;
            out[s + 7] = if c.alive { 1.0 } else { 0.0 };
            out[s + 8] = c.gestation as f64;
            out[s + 9] = c.mate_cost_mult;
            out[s + 10] = c.last_speed;
            out[s + 11] = c.last_turn;
            out[s + 12] = c.last_eat;
            out[s + 13] = c.last_gestate;
            out[s + 14] = c.last_spike;
            out[s + 15] = c.color_r;
            out[s + 16] = c.color_g;
            out[s + 17] = c.color_b;
            out[s + 18] = c.memory[0];
            out[s + 19] = c.memory[1];
            out[s + 20] = c.memory[2];
            out[s + 21] = c.memory[3];
            out[s + 22] = c.age as f64;
        }
    }

    /// Copy one creature's brain + body genes (for newborns during light sync).
    pub fn fill_brain_at(&self, index: u32, w1: &mut [f64], w2: &mut [f64], body: &mut [f64]) {
        let i = index as usize;
        assert!(i < self.creatures.len());
        assert_eq!(w1.len(), W1_LEN);
        assert_eq!(w2.len(), W2_LEN);
        assert_eq!(body.len(), 5);
        let c = &self.creatures[i];
        write_brain(&self.brains[i], w1, w2);
        body[0] = c.body.land_speed;
        body[1] = c.body.water_speed;
        body[2] = c.body.oxygen;
        body[3] = c.body.max_health;
        body[4] = c.body.spike_damage;
    }

    pub fn fill_creatures(
        &self,
        scalars: &mut [f64],
        body: &mut [f64],
        w1: &mut [f64],
        w2: &mut [f64],
        mate_w1: &mut [f64],
        mate_w2: &mut [f64],
        mate_body: &mut [f64],
    ) -> u32 {
        let stride = 24usize;
        let mut mate_i = 0usize;
        for (i, c) in self.creatures.iter().enumerate() {
            let s = &mut scalars[i * stride..];
            s[0] = c.id as f64;
            s[1] = c.x;
            s[2] = c.y;
            s[3] = c.heading;
            s[4] = c.energy;
            s[5] = c.health;
            s[6] = c.oxygen;
            s[7] = if c.alive { 1.0 } else { 0.0 };
            s[8] = c.gestation as f64;
            s[9] = c.mate_cost_mult;
            s[10] = c.last_speed;
            s[11] = c.last_turn;
            s[12] = c.last_eat;
            s[13] = c.last_gestate;
            s[14] = c.last_spike;
            s[15] = c.color_r;
            s[16] = c.color_g;
            s[17] = c.color_b;
            s[18] = c.memory[0];
            s[19] = c.memory[1];
            s[20] = c.memory[2];
            s[21] = c.memory[3];
            s[22] = if c.mate_brain.is_some() { 1.0 } else { 0.0 };
            s[23] = c.age as f64;

            let b = &mut body[i * 5..];
            b[0] = c.body.land_speed;
            b[1] = c.body.water_speed;
            b[2] = c.body.oxygen;
            b[3] = c.body.max_health;
            b[4] = c.body.spike_damage;

            let dst1 = &mut w1[i * W1_LEN..(i + 1) * W1_LEN];
            let dst2 = &mut w2[i * W2_LEN..(i + 1) * W2_LEN];
            write_brain(&self.brains[i], dst1, dst2);

            if let (Some(mb), Some(mbody)) = (&c.mate_brain, c.mate_body) {
                let mdst1 = &mut mate_w1[mate_i * W1_LEN..(mate_i + 1) * W1_LEN];
                let mdst2 = &mut mate_w2[mate_i * W2_LEN..(mate_i + 1) * W2_LEN];
                write_brain(mb, mdst1, mdst2);
                let mbod = &mut mate_body[mate_i * 5..];
                mbod[0] = mbody.land_speed;
                mbod[1] = mbody.water_speed;
                mbod[2] = mbody.oxygen;
                mbod[3] = mbody.max_health;
                mbod[4] = mbody.spike_damage;
                mate_i += 1;
            }
        }
        mate_i as u32
    }

    pub fn mate_count(&self) -> u32 {
        self.creatures
            .iter()
            .filter(|c| c.mate_brain.is_some())
            .count() as u32
    }

    pub fn tick(&mut self) {
        // Lazy food regen: O(1) update per tick; materialized per tile on read/write.
        self.cum_land_regen += FOOD_REGEN_PER_TICK * self.params.land_regen.max(0.0);
        self.cum_water_regen += FOOD_REGEN_PER_TICK * self.params.water_regen.max(0.0);
        if self.cum_land_regen >= REGEN_NORMALIZE_THRESHOLD
            || self.cum_water_regen >= REGEN_NORMALIZE_THRESHOLD
        {
            self.normalize_regen();
        }

        let world_w = self.width as f64 * self.tile_size;
        let world_h = self.height as f64 * self.tile_size;
        self.grid.rebuild(&self.creatures, world_w, world_h);
        if self.gene_dist_cache.len() >= GENE_DIST_CACHE_MAX {
            self.gene_dist_cache.clear();
        }

        let n = self.creatures.len();
        if self.spike_intents.len() < n {
            self.spike_intents.resize(n, 0.0);
        }
        for v in &mut self.spike_intents[..n] {
            *v = 0.0;
        }

        self.newborn_creatures.clear();
        self.newborn_brains.clear();
        for i in 0..n {
            if !self.creatures[i].alive {
                continue;
            }
            self.creatures[i].age = self.creatures[i].age.saturating_add(1);
            let lifespan = self.params.lifespan;
            if lifespan > 0.0 && (self.creatures[i].age as f64) >= lifespan {
                self.kill_creature(i, true);
                continue;
            }
            let mut inputs = [0.0f32; INPUT_COUNT];
            let mut outputs = [0.0f32; OUTPUT_COUNT];
            self.sense(i, &mut inputs);
            forward(&self.brains[i], &inputs, &mut outputs);
            let mut spike_intent = 0.0;
            self.step_creature(i, &outputs, &mut spike_intent);
            self.spike_intents[i] = spike_intent;
        }

        for i in 0..n {
            if self.creatures[i].alive {
                let (len, _) = spike_length_and_cost(self.spike_intents[i]);
                self.creatures[i].last_spike = len;
            }
        }

        // Positions changed — rebuild once for mate + combat.
        self.grid.rebuild(&self.creatures, world_w, world_h);
        self.resolve_mating();

        for i in 0..self.creatures.len() {
            let len = self.creatures[i].last_spike;
            if !self.creatures[i].alive || len < 0.02 {
                continue;
            }
            self.apply_spike(i, len);
        }

        // Compact `creatures` and `brains` in lockstep, preserving ascending `id` order.
        let mut write = 0usize;
        let len = self.creatures.len();
        for read in 0..len {
            if self.creatures[read].alive {
                if write != read {
                    self.creatures.swap(write, read);
                    self.brains.swap(write, read);
                }
                write += 1;
            }
        }
        self.creatures.truncate(write);
        self.brains.truncate(write);
        self.creatures.append(&mut self.newborn_creatures);
        self.brains.append(&mut self.newborn_brains);
        self.tick = self.tick.wrapping_add(1);
    }

    /// Run many ticks inside WASM with no JS round-trips.
    pub fn tick_batch(&mut self, n: u32) {
        for _ in 0..n {
            self.tick();
        }
    }

    /// Living creature count, used to size gene-refresh output buffers.
    pub fn living_count(&self) -> u32 {
        self.creatures.iter().filter(|c| c.alive).count() as u32
    }

    /// PCA projection + mean nearest genetic distance for living creatures.
    /// Writes ids and xy for the living prefix and returns that living count.
    /// `nn_out[0]` is the mean nearest distance, or NaN if fewer than 2 living.
    pub fn refresh_genes(&self, ids: &mut [u32], xy: &mut [f64], nn_out: &mut [f64]) -> u32 {
        assert!(!nn_out.is_empty());
        let mut living_idx: Vec<usize> = Vec::new();
        for (i, c) in self.creatures.iter().enumerate() {
            if c.alive {
                living_idx.push(i);
            }
        }
        let n = living_idx.len();
        assert!(ids.len() >= n);
        assert!(xy.len() >= n * 2);

        if n == 0 {
            nn_out[0] = f64::NAN;
            return 0;
        }

        for (k, &idx) in living_idx.iter().enumerate() {
            ids[k] = self.creatures[idx].id;
        }

        if n == 1 {
            xy[0] = 0.0;
            xy[1] = 0.0;
            nn_out[0] = f64::NAN;
            return 1;
        }

        let dim = GENE_DIM;
        let mut vectors = vec![0.0; n * dim];
        for (k, &idx) in living_idx.iter().enumerate() {
            fill_gene_vector(&self.brains[idx], &mut vectors[k * dim..(k + 1) * dim]);
        }

        let mut mean = vec![0.0; dim];
        for k in 0..n {
            let v = &vectors[k * dim..(k + 1) * dim];
            for i in 0..dim {
                mean[i] += v[i];
            }
        }
        let inv_n = 1.0 / n as f64;
        for x in &mut mean {
            *x *= inv_n;
        }

        let mut centered = vec![0.0; n * dim];
        for k in 0..n {
            for i in 0..dim {
                centered[k * dim + i] = vectors[k * dim + i] - mean[i];
            }
        }

        let pc1 = power_iteration(&centered, n, dim, None);
        let pc2 = power_iteration(&centered, n, dim, Some(&pc1));

        for k in 0..n {
            let v = &centered[k * dim..(k + 1) * dim];
            xy[k * 2] = gene_dot(v, &pc1);
            xy[k * 2 + 1] = gene_dot(v, &pc2);
        }

        let total_pairs = n * (n - 1) / 2;
        let n_pairs_target = total_pairs.min(2500);
        let stride = (total_pairs / n_pairs_target.max(1)).max(1);
        let mut sum_euclid = 0.0;
        let mut sum_gene = 0.0;
        let mut pairs = 0usize;
        let mut seen = 0usize;
        for i in 0..n {
            for j in (i + 1)..n {
                if seen % stride != 0 {
                    seen += 1;
                    continue;
                }
                seen += 1;
                let dx = xy[i * 2] - xy[j * 2];
                let dy = xy[i * 2 + 1] - xy[j * 2 + 1];
                sum_euclid += (dx * dx + dy * dy).sqrt();
                sum_gene += genetic_distance(
                    &self.brains[living_idx[i]],
                    &self.brains[living_idx[j]],
                );
                pairs += 1;
            }
        }
        let calib = if pairs > 0 && sum_euclid > 1e-12 {
            sum_gene / sum_euclid
        } else {
            1.0
        };
        for k in 0..n {
            xy[k * 2] *= calib;
            xy[k * 2 + 1] *= calib;
        }

        let mut best = vec![f64::INFINITY; n];
        for i in 0..n {
            for j in (i + 1)..n {
                let d = genetic_distance(
                    &self.brains[living_idx[i]],
                    &self.brains[living_idx[j]],
                );
                if d < best[i] {
                    best[i] = d;
                }
                if d < best[j] {
                    best[j] = d;
                }
            }
        }
        let mut total = 0.0;
        for d in best {
            total += d;
        }
        nn_out[0] = total / n as f64;
        n as u32
    }
}

impl Engine {
    #[inline(always)]
    fn tile_index(&self, x: f64, y: f64) -> Option<usize> {
        if x < 0.0 || y < 0.0 {
            return None;
        }
        let tx = (x * self.inv_tile_size).floor() as usize;
        let ty = (y * self.inv_tile_size).floor() as usize;
        if tx >= self.width as usize || ty >= self.height as usize {
            return None;
        }
        Some((((ty >> CHUNK_SHIFT) * self.chunks_x + (tx >> CHUNK_SHIFT)) << 8) | ((ty & CHUNK_MASK) << CHUNK_SHIFT) | (tx & CHUNK_MASK))
    }

    #[inline(always)]
    fn tile_food_val(&self, t: Tile) -> f64 {
        if t.kind == KIND_ROCK {
            return 0.0;
        }
        let cum = if t.kind == KIND_WATER {
            self.cum_water_regen
        } else {
            self.cum_land_regen
        };
        ((t.food_q as f64) * FOOD_Q_INV + (cum - t.regen_base as f64)).clamp(0.0, FOOD_MAX)
    }

    fn normalize_regen(&mut self) {
        let cl = self.cum_land_regen;
        let cw = self.cum_water_regen;
        for t in &mut self.tiles {
            if t.kind == KIND_ROCK {
                t.regen_base = 0.0;
                continue;
            }
            let cum = if t.kind == KIND_WATER { cw } else { cl };
            let f = ((t.food_q as f64) * FOOD_Q_INV + (cum - t.regen_base as f64)).clamp(0.0, FOOD_MAX);
            t.food_q = ((f / FOOD_MAX) * FOOD_Q_MAX + 0.5) as u16;
            t.regen_base = 0.0;
        }
        self.cum_land_regen = 0.0;
        self.cum_water_regen = 0.0;
    }

    #[inline(always)]
    fn walkable(&self, x: f64, y: f64) -> bool {
        match self.tile_index(x, y) {
            Some(i) => self.tiles[i].kind != KIND_ROCK,
            None => false,
        }
    }

    fn sense(&mut self, idx: usize, inputs: &mut [f32; INPUT_COUNT]) {
        let (self_id, cx, cy, heading, memory) = {
            let c = &self.creatures[idx];
            let max_hp = max_health_capacity(&c.body);
            let max_o2 = max_oxygen_capacity(&c.body);
            inputs[0] = c.energy as f32;
            inputs[1] = if max_hp > 0.0 {
                (c.health / max_hp) as f32
            } else {
                0.0
            };
            inputs[2] = if max_o2 > 0.0 {
                (c.oxygen / max_o2) as f32
            } else {
                0.0
            };
            inputs[3] = gestation_progress(c) as f32;
            (c.id, c.x, c.y, c.heading, c.memory)
        };

        let eyes = Self::eye_points_from(cx, cy, heading);
        // Gather all neighbors reachable by any of the 4 eyes once.
        self.grid.gather_radius(
            cx,
            cy,
            LOOK_DISTANCE + CREATURE_RADIUS,
            self_id,
            &mut self.eye_candidates,
        );

        let r2 = CREATURE_RADIUS * CREATURE_RADIUS;
        let mut last_ti: Option<usize> = None;
        let mut last_sample = (0.0f32, 0.0f32, 0.0f32);
        let mut i = 4usize;
        for &(ex, ey) in &eyes {
            let ti_opt = self.tile_index(ex, ey);
            let (food, water, rock) = if ti_opt.is_some() && ti_opt == last_ti {
                last_sample
            } else {
                let sample = match ti_opt {
                    None => (0.0f32, 0.0f32, 1.0f32),
                    Some(ti) => {
                        let t = self.tiles[ti];
                        match t.kind {
                            KIND_ROCK => (0.0, 0.0, 1.0),
                            KIND_WATER => (self.tile_food_val(t) as f32, 1.0, 0.0),
                            _ => (self.tile_food_val(t) as f32, 0.0, 0.0),
                        }
                    }
                };
                last_ti = ti_opt;
                last_sample = sample;
                sample
            };
            let mut hit: Option<usize> = None;
            let mut best_d = f64::INFINITY;
            for &(cand_idx, nx, ny) in &self.eye_candidates {
                let dx = nx - ex;
                let dy = ny - ey;
                let d = dx * dx + dy * dy;
                if d <= r2 && d < best_d {
                    best_d = d;
                    hit = Some(cand_idx);
                }
            }
            inputs[i] = food;
            if let Some(oi) = hit {
                let gene_d = self.pair_gene_dist(idx, oi) as f32;
                let other = &self.creatures[oi];
                inputs[i + 1] = 1.0;
                inputs[i + 2] = gene_d;
                inputs[i + 3] = other.color_r as f32;
                inputs[i + 4] = other.color_g as f32;
                inputs[i + 5] = other.color_b as f32;
            } else {
                inputs[i + 1] = 0.0;
                inputs[i + 2] = 0.0;
                inputs[i + 3] = 0.0;
                inputs[i + 4] = 0.0;
                inputs[i + 5] = 0.0;
            }
            inputs[i + 6] = water;
            inputs[i + 7] = rock;
            i += 8;
        }
        for m in 0..MEMORY_SLOT_COUNT {
            inputs[i + m] = memory[m] as f32;
        }
    }

    #[inline(always)]
    fn current_food(&self, ti: usize) -> f64 {
        self.tile_food_val(self.tiles[ti])
    }

    #[inline(always)]
    fn set_food(&mut self, ti: usize, val: f64) {
        let t = &mut self.tiles[ti];
        t.food_q = ((val / FOOD_MAX).clamp(0.0, 1.0) * FOOD_Q_MAX + 0.5) as u16;
        t.regen_base = (if t.kind == KIND_WATER {
            self.cum_water_regen
        } else {
            self.cum_land_regen
        }) as f32;
    }

    fn kill_creature(&mut self, idx: usize, deposit: bool) {
        if !self.creatures[idx].alive {
            return;
        }
        self.grid.mark_dead(idx);
        if deposit {
            if let Some(ti) = self.tile_index(self.creatures[idx].x, self.creatures[idx].y) {
                if self.tiles[ti].kind != KIND_ROCK {
                    let add = self.creatures[idx].energy * 0.5;
                    let updated = (self.current_food(ti) + add).min(FOOD_MAX);
                    self.set_food(ti, updated);
                }
            }
        }
        let c = &mut self.creatures[idx];
        c.alive = false;
        c.health = 0.0;
        c.gestation = -1;
        c.mate_brain = None;
        c.mate_body = None;
        c.mate_cost_mult = 1.0;
        c.last_spike = 0.0;
    }

    fn step_creature(
        &mut self,
        idx: usize,
        outputs: &[f32; OUTPUT_COUNT],
        spike_intent: &mut f64,
    ) {
        let speed = outputs[0] as f64;
        let turn = outputs[1] as f64 * TURN_MAX;
        let eat = (outputs[2] as f64).max(0.0);
        let gestate = outputs[3] as f64;
        *spike_intent = (outputs[4] as f64).max(0.0);

        {
            let c = &mut self.creatures[idx];
            c.color_r = (outputs[5] as f64 + 1.0) * 0.5;
            c.color_g = (outputs[6] as f64 + 1.0) * 0.5;
            c.color_b = (outputs[7] as f64 + 1.0) * 0.5;
            for i in 0..MEMORY_SLOT_COUNT {
                if outputs[MEMORY_GATE_OUT0 + i] > 0.0 {
                    c.memory[i] = outputs[MEMORY_VALUE_OUT0 + i] as f64;
                }
            }
            c.last_speed = speed;
            c.last_turn = turn;
            c.last_eat = eat;
            c.last_gestate = gestate;
        }

        let (sx, sy) = (self.creatures[idx].x, self.creatures[idx].y);
        let start_ti = self.tile_index(sx, sy);
        let start_kind = start_ti.map_or(KIND_ROCK, |ti| self.tiles[ti].kind);
        let start_water = start_kind == KIND_WATER;

        self.creatures[idx].heading += turn;
        let move_gene = if start_water {
            self.creatures[idx].body.water_speed
        } else {
            self.creatures[idx].body.land_speed
        };
        let terrain_factor = if start_water {
            WATER_SPEED_FACTOR / self.params.water_impedance.max(1e-6)
        } else {
            1.0 / self.params.land_impedance.max(1e-6)
        };
        let move_scale = SPEED_SCALE * stat_multiplier(move_gene) * terrain_factor;
        let heading = self.creatures[idx].heading;
        let (sh, ch) = heading.sin_cos();
        let nx = sx + ch * speed * move_scale;
        let ny = sy + sh * speed * move_scale;
        let mut foot_ti = start_ti;
        let mut foot_kind = start_kind;
        if let Some(nti) = self.tile_index(nx, ny) {
            let nkind = self.tiles[nti].kind;
            if nkind != KIND_ROCK {
                self.creatures[idx].x = nx;
                self.creatures[idx].y = ny;
                foot_ti = Some(nti);
                foot_kind = nkind;
            }
        }

        let max_o2 = max_oxygen_capacity(&self.creatures[idx].body);
        if foot_kind == KIND_WATER {
            let drain = OXYGEN_DRAIN_WATER * self.params.water_oxygen_depletion.max(0.0);
            self.creatures[idx].oxygen = (self.creatures[idx].oxygen - drain).max(0.0);
        } else {
            self.creatures[idx].oxygen = (self.creatures[idx].oxygen + OXYGEN_REGEN_LAND).min(max_o2);
        }
        if self.creatures[idx].oxygen <= 0.0 {
            self.kill_creature(idx, true);
            self.creatures[idx].oxygen = 0.0;
            return;
        }

        let (spike_len, spike_cost) = spike_length_and_cost(*spike_intent);
        self.creatures[idx].last_spike = spike_len;

        let mut energy = self.creatures[idx].energy;
        energy -= IDLE_ENERGY_COST;
        energy -= MOVE_ENERGY_COST * speed.abs();
        energy -= spike_cost;

        if eat > 0.0 {
            if let Some(ti) = foot_ti {
                if foot_kind != KIND_ROCK {
                    let cur = self.current_food(ti);
                    if cur > 0.0 {
                        let taken = cur.min(EAT_RATE * eat);
                        self.set_food(ti, cur - taken);
                        energy += taken * EAT_EFFICIENCY;
                    }
                }
            }
        }

        if self.creatures[idx].gestation >= 0 {
            energy -= GESTATION_ENERGY_DRAIN;
            if energy < GESTATION_MISCARRIAGE_ENERGY {
                self.creatures[idx].gestation = -1;
                self.creatures[idx].mate_brain = None;
                self.creatures[idx].mate_body = None;
                self.creatures[idx].mate_cost_mult = 1.0;
            } else {
                self.creatures[idx].gestation += 1;
                if self.creatures[idx].gestation >= GESTATION_DURATION {
                    self.creatures[idx].energy = energy.clamp(0.0, 1.0);
                    energy = self.creatures[idx].energy;
                    let birth_cost =
                        BIRTH_ENERGY_COST * self.creatures[idx].mate_cost_mult.max(1.0);
                    let can_birth = energy >= birth_cost
                        && self.creatures[idx].mate_brain.is_some()
                        && self.creatures[idx].mate_body.is_some();
                    if can_birth {
                        if let Some((child, child_brain)) = self.birth_child(idx) {
                            self.newborn_creatures.push(child);
                            self.newborn_brains.push(child_brain);
                        }
                    } else {
                        self.creatures[idx].gestation = -1;
                        self.creatures[idx].mate_brain = None;
                        self.creatures[idx].mate_body = None;
                        self.creatures[idx].mate_cost_mult = 1.0;
                    }
                    energy = self.creatures[idx].energy;
                }
            }
        }

        energy = energy.clamp(0.0, 1.0);
        self.creatures[idx].energy = energy;

        let max_hp = max_health_capacity(&self.creatures[idx].body);
        let mut health = self.creatures[idx].health;
        if energy >= 0.45 {
            health += HEALTH_RECOVER * ((energy - 0.45) / 0.55);
        } else if energy <= 0.0 {
            health -= HEALTH_DECAY_EMPTY;
        } else if energy < 0.2 {
            health -= HEALTH_DECAY_LOW * ((0.2 - energy) / 0.2);
        }
        self.creatures[idx].health = health.clamp(0.0, max_hp);
        if self.creatures[idx].health <= 0.0 {
            self.kill_creature(idx, true);
        }
    }

    fn birth_child(&mut self, parent_idx: usize) -> Option<(Creature, Brain)> {
        let birth_cost =
            BIRTH_ENERGY_COST * self.creatures[parent_idx].mate_cost_mult.max(1.0);
        if self.creatures[parent_idx].energy < birth_cost {
            return None;
        }
        let mate_brain = self.creatures[parent_idx].mate_brain.take()?;
        let mate_body = self.creatures[parent_idx].mate_body.take()?;

        let px = self.creatures[parent_idx].x;
        let py = self.creatures[parent_idx].y;
        let parent_heading = self.creatures[parent_idx].heading;
        let parent_body = self.creatures[parent_idx].body;

        let dist = CREATURE_RADIUS * 2.4;
        let mut spot = (px, py);
        for _ in 0..12 {
            let angle = parent_heading + std::f64::consts::PI
                + (self.rng.next_f64() - 0.5) * std::f64::consts::PI;
            let (sa, ca) = angle.sin_cos();
            let x = px + ca * dist;
            let y = py + sa * dist;
            if self.walkable(x, y) {
                spot = (x, y);
                break;
            }
        }

        let given = birth_cost * BIRTH_ENERGY_TO_CHILD;
        let heading = parent_heading + (self.rng.next_f64() - 0.5) * 0.8;
        self.creatures[parent_idx].energy =
            (self.creatures[parent_idx].energy - birth_cost).max(0.0);
        self.creatures[parent_idx].gestation = -1;
        self.creatures[parent_idx].mate_cost_mult = 1.0;

        let blended = average_brains(&self.brains[parent_idx], &mate_brain);
        let blended_body = average_body(&parent_body, &mate_body);
        let body = mutate_body(&blended_body, &mut self.rng, 4.0);
        let brain = mutate_brain(&blended, &mut self.rng, 0.1);
        let max_hp = max_health_capacity(&body);
        let max_o2 = max_oxygen_capacity(&body);
        let health = max_hp * (0.85 + self.rng.next_f64() * 0.15);
        let id = self.next_creature_id;
        self.next_creature_id += 1;

        Some((
            Creature {
                id,
                x: spot.0,
                y: spot.1,
                heading,
                energy: given.min(1.0),
                health,
                oxygen: max_o2,
                alive: true,
                age: 0,
                gestation: -1,
                mate_brain: None,
                mate_body: None,
                mate_cost_mult: 1.0,
                body,
                memory: [0.0; MEMORY_SLOT_COUNT],
                last_speed: 0.0,
                last_turn: 0.0,
                last_eat: 0.0,
                last_gestate: 0.0,
                last_spike: 0.0,
                color_r: 0.5,
                color_g: 0.5,
                color_b: 0.5,
            },
            brain,
        ))
    }

    #[inline(always)]
    fn eye_points_from(x: f64, y: f64, heading: f64) -> [(f64, f64); 4] {
        let (sh, ch) = wrap_heading(heading).sin_cos();
        let cl = ch * COS_EYE_SIDE + sh * SIN_EYE_SIDE;
        let sl = sh * COS_EYE_SIDE - ch * SIN_EYE_SIDE;
        let cr = ch * COS_EYE_SIDE - sh * SIN_EYE_SIDE;
        let sr = sh * COS_EYE_SIDE + ch * SIN_EYE_SIDE;
        [
            (x, y),
            (x + ch * LOOK_DISTANCE, y + sh * LOOK_DISTANCE),
            (x + cl * LOOK_DISTANCE, y + sl * LOOK_DISTANCE),
            (x + cr * LOOK_DISTANCE, y + sr * LOOK_DISTANCE),
        ]
    }

    fn can_see(&self, viewer: usize, target_id: u32) -> bool {
        let v = &self.creatures[viewer];
        if !v.alive {
            return false;
        }
        for (ex, ey) in Self::eye_points_from(v.x, v.y, v.heading) {
            if let Some(hit) = self.grid.find_at(ex, ey, v.id) {
                if self.creatures[hit].id == target_id {
                    return true;
                }
            }
        }
        false
    }

    fn pair_gene_dist(&mut self, ia: usize, ib: usize) -> f64 {
        let key = pair_key(self.creatures[ia].id, self.creatures[ib].id);
        if let Some(&d) = self.gene_dist_cache.get(&key) {
            return d;
        }
        let d = genetic_distance(&self.brains[ia], &self.brains[ib]);
        self.gene_dist_cache.insert(key, d);
        d
    }

    fn pair_gene_dist_bounded(&mut self, ia: usize, ib: usize, max_d: f64) -> Option<f64> {
        let key = pair_key(self.creatures[ia].id, self.creatures[ib].id);
        if let Some(&d) = self.gene_dist_cache.get(&key) {
            return if d <= max_d { Some(d) } else { None };
        }
        let d = genetic_distance_bounded(&self.brains[ia], &self.brains[ib], max_d)?;
        self.gene_dist_cache.insert(key, d);
        Some(d)
    }

    fn resolve_mating(&mut self) {
        let n = self.creatures.len();
        if self.paired.len() < n {
            self.paired.resize(n, false);
        }
        self.paired[..n].fill(false);
        let max_mate_d = self.params.max_mate_distance.max(1e-6);

        // `self.creatures` is sorted by ascending id on load, and `retain` + `append` preserves order.
        for ia in 0..n {
            if self.paired[ia] || !self.creatures[ia].alive || self.creatures[ia].gestation >= 0 {
                continue;
            }
            if self.creatures[ia].last_gestate <= 0.0 {
                continue;
            }

            let mut best: Option<(usize, f64)> = None;
            let mut best_d = f64::INFINITY;
            let (ax, ay, a_heading, id_a) = {
                let ca = &self.creatures[ia];
                (ca.x, ca.y, ca.heading, ca.id)
            };
            let eyes = Self::eye_points_from(ax, ay, a_heading);
            for (ex, ey) in eyes {
                if let Some(ib) = self.grid.find_at(ex, ey, id_a) {
                    if self.paired[ib]
                        || !self.creatures[ib].alive
                        || self.creatures[ib].gestation >= 0
                        || self.creatures[ib].last_gestate <= 0.0
                    {
                        continue;
                    }
                    let dx = self.creatures[ib].x - ax;
                    let dy = self.creatures[ib].y - ay;
                    let d = dx * dx + dy * dy;
                    if d >= best_d {
                        continue;
                    }
                    if !self.can_see(ib, id_a) {
                        continue;
                    }
                    let Some(gene_d) = self.pair_gene_dist_bounded(ia, ib, max_mate_d) else {
                        continue;
                    };
                    best_d = d;
                    best = Some((ib, gene_d));
                }
            }
            let Some((ib, gene_d)) = best else { continue };

            let ga = self.creatures[ia].last_gestate;
            let gb = self.creatures[ib].last_gestate;
            if (ga - gb).abs() < f64::EPSILON {
                continue;
            }
            let (carrier, donor) = if ga < gb { (ia, ib) } else { (ib, ia) };
            if self.creatures[carrier].gestation >= 0 || self.creatures[donor].gestation >= 0 {
                continue;
            }
            let Some(cost_mult) = mate_cost_multiplier(&self.params, gene_d) else {
                continue;
            };
            let birth_commitment = BIRTH_ENERGY_COST * cost_mult;
            let min_energy = GESTATION_MIN_ENERGY_TO_START.max(birth_commitment);
            if self.creatures[carrier].energy < min_energy {
                continue;
            }

            self.creatures[carrier].gestation = 0;
            self.creatures[carrier].mate_brain = Some(Box::new(self.brains[donor].clone()));
            self.creatures[carrier].mate_body = Some(self.creatures[donor].body);
            self.creatures[carrier].mate_cost_mult = cost_mult;
            self.creatures[carrier].energy = (self.creatures[carrier].energy
                - GESTATION_ENERGY_DRAIN * cost_mult)
                .max(0.0);
            self.paired[ia] = true;
            self.paired[ib] = true;
        }
    }

    fn apply_spike(&mut self, attacker: usize, length: f64) {
        let ax = self.creatures[attacker].x;
        let ay = self.creatures[attacker].y;
        let (sh, ch) = self.creatures[attacker].heading.sin_cos();
        let tip_x = ax + ch * length;
        let tip_y = ay + sh * length;
        let pad = CREATURE_RADIUS;
        let Some((x0, x1, y0, y1)) = self.grid.cell_bounds(
            ax.min(tip_x) - pad,
            ax.max(tip_x) + pad,
            ay.min(tip_y) - pad,
            ay.max(tip_y) + pad,
        ) else {
            return;
        };

        let damage =
            SPIKE_DAMAGE * stat_multiplier(self.creatures[attacker].body.spike_damage);
        let attacker_id = self.creatures[attacker].id;
        self.hit_ids.clear();
        self.victims.clear();

        for cy in y0..=y1 {
            for cx in x0..=x1 {
                let b = self.grid.bucket(cx, cy);
                if !self.grid.is_occupied(b) {
                    continue;
                }
                let mut cur = self.grid.head[b];
                while cur != GRID_NONE {
                    let idx = cur as usize;
                    let node = self.grid.nodes[idx];
                    cur = node.next;
                    if node.id == GRID_DEAD
                        || node.id == attacker_id
                        || self.hit_ids.contains(&node.id)
                    {
                        continue;
                    }
                    if !segment_hits_circle(ax, ay, tip_x, tip_y, node.x, node.y, CREATURE_RADIUS) {
                        continue;
                    }
                    self.hit_ids.push(node.id);
                    self.victims.push(idx);
                }
            }
        }

        let num_victims = self.victims.len();
        for vi in 0..num_victims {
            let idx = self.victims[vi];
            if !self.creatures[idx].alive {
                continue;
            }
            self.creatures[idx].health = (self.creatures[idx].health - damage).max(0.0);
            if self.creatures[idx].health <= 0.0 {
                let stolen = self.creatures[idx].energy;
                if self.creatures[attacker].alive {
                    self.creatures[attacker].energy =
                        (self.creatures[attacker].energy + stolen).min(1.0);
                }
                self.creatures[idx].energy = 0.0;
                self.kill_creature(idx, false);
            }
        }
    }
}

fn segment_hits_circle(
    ax: f64,
    ay: f64,
    bx: f64,
    by: f64,
    cx: f64,
    cy: f64,
    radius: f64,
) -> bool {
    let abx = bx - ax;
    let aby = by - ay;
    let acx = cx - ax;
    let acy = cy - ay;
    let ab_len2 = abx * abx + aby * aby;
    let mut t = if ab_len2 > 1e-12 {
        (acx * abx + acy * aby) / ab_len2
    } else {
        0.0
    };
    t = t.clamp(0.0, 1.0);
    let px = ax + abx * t;
    let py = ay + aby * t;
    let dx = cx - px;
    let dy = cy - py;
    dx * dx + dy * dy <= radius * radius
}

#[wasm_bindgen]
pub fn w1_len() -> u32 {
    W1_LEN as u32
}

#[wasm_bindgen]
pub fn w2_len() -> u32 {
    W2_LEN as u32
}
