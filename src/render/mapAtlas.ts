import {
  FOOD_MAX,
  KIND_ROCK,
  KIND_WATER,
  type World,
} from "../state/types";

export type ViewportRect = {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Sample every N tiles when zoomed out below 1 device pixel per tile. */
  stride: number;
};

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const sat = s / 100;
  const light = l / 100;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const hp = h / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hp >= 0 && hp < 1) {
    r = c;
    g = x;
  } else if (hp < 2) {
    r = x;
    g = c;
  } else if (hp < 3) {
    g = c;
    b = x;
  } else if (hp < 4) {
    g = x;
    b = c;
  } else if (hp < 5) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  const m = light - c / 2;
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

/** Pack RGBA into little-endian Uint32 used by ImageData. */
function packRgba(r: number, g: number, b: number): number {
  return (255 << 24) | (b << 16) | (g << 8) | r;
}

function buildFoodLut(h: number, l: number): Uint32Array {
  const lut = new Uint32Array(256);
  for (let q = 0; q < 256; q++) {
    const t = q / 255;
    const s = 50 + t * 50;
    const [r, g, b] = hslToRgb(h, s, l);
    lut[q] = packRgba(r, g, b);
  }
  return lut;
}

const LAND_LUT = buildFoodLut(118, 34);
const WATER_LUT = buildFoodLut(204, 36);
const ROCK_PIXEL = packRgba(96, 94, 90);

/**
 * Viewport-sized pixel atlas (1 pixel per visible tile).
 * Only allocates/uploads the tiles currently inside the camera viewport,
 * keeping 5000×5000 worlds fast and tiny in GPU/CPU memory.
 */
export class MapAtlas {
  private canvas: OffscreenCanvas | HTMLCanvasElement;
  private ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  private imageData: ImageData | null = null;
  private pixels: Uint32Array | null = null;
  private lastKind: Uint8Array | null = null;
  private lastFoodQ: Uint8Array | null = null;
  private vx = -1;
  private vy = -1;
  private vw = 0;
  private vh = 0;
  private stride = 1;

  constructor() {
    if (typeof OffscreenCanvas !== "undefined") {
      this.canvas = new OffscreenCanvas(1, 1);
    } else {
      this.canvas = document.createElement("canvas");
    }
    const ctx = this.canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("map atlas 2d context missing");
    this.ctx = ctx;
  }

  get source(): CanvasImageSource {
    return this.canvas as CanvasImageSource;
  }

  /** Sync only the visible viewport from flat `world.kinds` / `world.foods`. */
  syncViewport(world: World, vp: ViewportRect): void {
    const { x: vx, y: vy, w: tileW, h: tileH } = vp;
    if (tileW <= 0 || tileH <= 0) return;
    const stride = Math.max(1, vp.stride | 0);
    const vw = Math.max(1, Math.ceil(tileW / stride));
    const vh = Math.max(1, Math.ceil(tileH / stride));
    const n = vw * vh;

    const resized =
      this.vw !== vw ||
      this.vh !== vh ||
      this.stride !== stride ||
      !this.imageData ||
      !this.pixels ||
      !this.lastKind ||
      !this.lastFoodQ;
    const moved = resized || this.vx !== vx || this.vy !== vy;

    if (resized) {
      this.vw = vw;
      this.vh = vh;
      this.stride = stride;
      this.canvas.width = vw;
      this.canvas.height = vh;
      this.imageData = this.ctx.createImageData(vw, vh);
      this.pixels = new Uint32Array(
        this.imageData.data.buffer,
        this.imageData.data.byteOffset,
        n,
      );
      this.lastKind = new Uint8Array(n);
      this.lastFoodQ = new Uint8Array(n);
    }
    this.vx = vx;
    this.vy = vy;

    const pixels = this.pixels!;
    const lastKind = this.lastKind!;
    const lastFoodQ = this.lastFoodQ!;
    const { width: worldW, height: worldH, kinds, foods } = world;
    const foodScale = 255 / FOOD_MAX;

    if (moved) {
      for (let dy = 0; dy < vh; dy++) {
        const ty = Math.min(worldH - 1, vy + dy * stride);
        const srcRow = ty * worldW;
        const dstRow = dy * vw;
        for (let dx = 0; dx < vw; dx++) {
          const tx = Math.min(worldW - 1, vx + dx * stride);
          const si = srcRow + tx;
          const di = dstRow + dx;
          const k = kinds[si]!;
          const fq =
            k === KIND_ROCK
              ? 0
              : Math.min(255, Math.max(0, (foods[si]! * foodScale) | 0));
          lastKind[di] = k;
          lastFoodQ[di] = fq;
          pixels[di] =
            k === KIND_ROCK
              ? ROCK_PIXEL
              : k === KIND_WATER
                ? WATER_LUT[fq]!
                : LAND_LUT[fq]!;
        }
      }
      this.ctx.putImageData(this.imageData!, 0, 0);
      return;
    }

    let minX = vw;
    let minY = vh;
    let maxX = -1;
    let maxY = -1;

    for (let dy = 0; dy < vh; dy++) {
      const ty = Math.min(worldH - 1, vy + dy * stride);
      const srcRow = ty * worldW;
      const dstRow = dy * vw;
      for (let dx = 0; dx < vw; dx++) {
        const tx = Math.min(worldW - 1, vx + dx * stride);
        const si = srcRow + tx;
        const di = dstRow + dx;
        const k = kinds[si]!;
        const fq =
          k === KIND_ROCK
            ? 0
            : Math.min(255, Math.max(0, (foods[si]! * foodScale) | 0));
        if (k === lastKind[di] && fq === lastFoodQ[di]) continue;
        lastKind[di] = k;
        lastFoodQ[di] = fq;
        if (dx < minX) minX = dx;
        if (dx > maxX) maxX = dx;
        if (dy < minY) minY = dy;
        if (dy > maxY) maxY = dy;
        pixels[di] =
          k === KIND_ROCK
            ? ROCK_PIXEL
            : k === KIND_WATER
              ? WATER_LUT[fq]!
              : LAND_LUT[fq]!;
      }
    }

    if (maxX >= minX && this.imageData) {
      this.ctx.putImageData(
        this.imageData,
        0,
        0,
        minX,
        minY,
        maxX - minX + 1,
        maxY - minY + 1,
      );
    }
  }

  /** Force full redraw on next sync (e.g. after load or world regen). */
  invalidate(): void {
    this.vx = -1;
    this.vy = -1;
  }
}

export const mapAtlas = new MapAtlas();
