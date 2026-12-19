import { spawnCreatures } from "./spawnCreatures";
import {
  FOOD_MAX,
  KIND_LAND,
  KIND_ROCK,
  KIND_WATER,
  U8_TO_TILE_KIND,
  type State,
  type Tile,
  type World,
} from "./types";

export type WorldGenOptions = {
  size?: number;
  /** Higher = finer / more fragmented terrain; lower = larger continents. */
  noiseScale?: number;
  seed?: number;
  tileSize?: number;
  /** Elevation below this → water. */
  waterLevel?: number;
  /** Elevation above this → rock. */
  rockLevel?: number;
  /** fBm octave count (more = finer wrinkle). */
  octaves?: number;
  /** Multiplier on starting food richness. */
  foodRichness?: number;
};

export const DEFAULT_WORLD_GEN: Required<WorldGenOptions> = {
  size: 100,
  noiseScale: 3.2,
  seed: 1,
  tileSize: 1,
  waterLevel: 0.38,
  rockLevel: 0.72,
  octaves: 4,
  foodRichness: 1,
};

function hash2(x: number, y: number, seed: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2246822519)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return (h & 0x00ffffff) / 16777216;
}

function valueNoise(x: number, y: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const a = hash2(x0, y0, seed);
  const b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed);
  const d = hash2(x0 + 1, y0 + 1, seed);

  const ab = a + (b - a) * sx;
  const cd = c + (d - c) * sx;
  return ab + (cd - ab) * sy;
}

function fbm(
  x: number,
  y: number,
  seed: number,
  octaves: number,
): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  const n = Math.max(1, Math.min(8, Math.round(octaves)));
  for (let i = 0; i < n; i++) {
    value += amp * valueNoise(x * freq, y * freq, seed + i * 19);
    amp *= 0.5;
    freq *= 2;
  }
  return value;
}

function kindFromElevation(
  elevation: number,
  waterLevel: number,
  rockLevel: number,
): number {
  const water = Math.min(waterLevel, rockLevel - 0.02);
  const rock = Math.max(rockLevel, water + 0.02);
  if (elevation < water) return KIND_WATER;
  if (elevation > rock) return KIND_ROCK;
  return KIND_LAND;
}

function initialFood(
  kind: number,
  richness: number,
  foodRichness: number,
): number {
  if (kind === KIND_ROCK) return 0;
  const scale = kind === KIND_WATER ? 0.75 : 1;
  return Math.min(
    FOOD_MAX,
    Math.max(0, richness * scale * foodRichness * FOOD_MAX),
  );
}

export function createWorld(
  width = DEFAULT_WORLD_GEN.size,
  height = DEFAULT_WORLD_GEN.size,
  tileSize = DEFAULT_WORLD_GEN.tileSize,
  seed = DEFAULT_WORLD_GEN.seed,
  noiseScale = DEFAULT_WORLD_GEN.noiseScale,
  waterLevel = DEFAULT_WORLD_GEN.waterLevel,
  rockLevel = DEFAULT_WORLD_GEN.rockLevel,
  octaves = DEFAULT_WORLD_GEN.octaves,
  foodRichness = DEFAULT_WORLD_GEN.foodRichness,
): World {
  const n = width * height;
  const kinds = new Uint8Array(n);
  const foods = new Float32Array(n);
  const richScale = noiseScale * (5.1 / 3.2);
  const invW = width > 0 ? 1 / width : 0;
  const invH = height > 0 ? 1 / height : 0;

  for (let y = 0; y < height; y++) {
    const ny = y * invH;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const nx = x * invW;
      const elevation = fbm(nx * noiseScale, ny * noiseScale, seed, octaves);
      const kind = kindFromElevation(elevation, waterLevel, rockLevel);
      kinds[row + x] = kind;
      if (kind !== KIND_ROCK) {
        const richness = fbm(
          nx * richScale + 20,
          ny * richScale - 8,
          seed + 99,
          octaves,
        );
        foods[row + x] = initialFood(kind, 0.08 + richness * 0.35, foodRichness);
      }
    }
  }

  return { width, height, tileSize, kinds, foods };
}

export function createInitialState(opts: WorldGenOptions | number = {}): State {
  const options: WorldGenOptions =
    typeof opts === "number" ? { seed: opts } : opts;
  const size = options.size ?? DEFAULT_WORLD_GEN.size;
  const seed = options.seed ?? DEFAULT_WORLD_GEN.seed;
  const noiseScale = options.noiseScale ?? DEFAULT_WORLD_GEN.noiseScale;
  const tileSize = options.tileSize ?? DEFAULT_WORLD_GEN.tileSize;
  const waterLevel = options.waterLevel ?? DEFAULT_WORLD_GEN.waterLevel;
  const rockLevel = options.rockLevel ?? DEFAULT_WORLD_GEN.rockLevel;
  const octaves = options.octaves ?? DEFAULT_WORLD_GEN.octaves;
  const foodRichness = options.foodRichness ?? DEFAULT_WORLD_GEN.foodRichness;

  const world = createWorld(
    size,
    size,
    tileSize,
    seed,
    noiseScale,
    waterLevel,
    rockLevel,
    octaves,
    foodRichness,
  );
  const { creatures, nextCreatureId } = spawnCreatures(world, undefined, seed + 1);
  return {
    tick: 0,
    world,
    creatures,
    nextCreatureId,
  };
}

export function tileAt(world: World, tx: number, ty: number): Tile | null {
  if (tx < 0 || ty < 0 || tx >= world.width || ty >= world.height) return null;
  const i = ty * world.width + tx;
  return {
    kind: U8_TO_TILE_KIND[world.kinds[i]!] ?? "land",
    food: world.foods[i]!,
  };
}
