import {
  FOOD_MAX,
  KIND_LAND,
  KIND_WATER,
  type World,
} from "../state/types";

export const PNG_MAP_MAX_SIDE = 10000;
export const PNG_MAP_MIN_SIDE = 25;
export const PNG_MAP_DEFAULT_SIDE = 1000;
export const PNG_MAP_DEFAULT_DETAIL = 88;
const MAX_ANALYZE_SIDE = 4096;
const LAND_FOOD = 0.28 * FOOD_MAX;
const WATER_FOOD = 0.18 * FOOD_MAX;

type Rgb = { r: number; g: number; b: number };
export type PngMapCrop = { x: number; y: number; w: number; h: number };
export type PngMapConvertOptions = {
  crop?: PngMapCrop;
  longestSide?: number;
  /** 0 = coarse continents only, 100 = keep tiny islands and fine coasts. */
  detail?: number;
};

type DetailParams = {
  analyzeSide: number;
  minLand: number;
  landKeepFrac: number;
};
type Box = PngMapCrop;

function pixelAt(data: Uint8ClampedArray, i: number): Rgb {
  const o = i * 4;
  const a = data[o + 3]! / 255;
  // Transparent pixels are treated as empty ocean, common in exported world maps.
  if (a < 0.08) return { r: 255, g: 255, b: 255 };
  return {
    r: data[o]! * a + 255 * (1 - a),
    g: data[o + 1]! * a + 255 * (1 - a),
    b: data[o + 2]! * a + 255 * (1 - a),
  };
}

function colorDist2(a: Rgb, b: Rgb): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return dr * dr + dg * dg + db * db;
}

function luma(c: Rgb): number {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

function looksLikeWater(c: Rgb): boolean {
  const blueLead = c.b - Math.max(c.r, c.g);
  if (c.b >= 35 && blueLead >= 12 && c.b >= c.g - 4) return true;
  if (c.b >= 25 && c.b >= c.r && c.b >= c.g && c.b - c.r + (c.b - c.g) >= 18) {
    return true;
  }
  return false;
}

function quantKey(c: Rgb): number {
  return ((c.r >> 3) << 10) | ((c.g >> 3) << 5) | (c.b >> 3);
}

function fromQuantKey(key: number): Rgb {
  return {
    r: ((key >> 10) & 31) * 8 + 4,
    g: ((key >> 5) & 31) * 8 + 4,
    b: (key & 31) * 8 + 4,
  };
}

function cropBox(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): Box {
  const corners = [
    pixelAt(data, 0),
    pixelAt(data, width - 1),
    pixelAt(data, (height - 1) * width),
    pixelAt(data, height * width - 1),
  ];
  const frame = corners[0]!;
  const frameUniform = corners.every((c) => colorDist2(c, frame) < 28 * 28);
  if (!frameUniform) return { x: 0, y: 0, w: width, h: height };

  const isFrame = (x: number, y: number) =>
    colorDist2(pixelAt(data, y * width + x), frame) < 32 * 32;
  // Only peel a thin decorative matte. A world map's ocean often reaches the
  // image edge, and that must stay part of the map.
  const maxCrop = Math.max(4, Math.round(Math.min(width, height) * 0.08));

  let top = 0;
  while (top < maxCrop && top < height - PNG_MAP_MIN_SIDE) {
    let frameCount = 0;
    for (let x = 0; x < width; x++) if (isFrame(x, top)) frameCount++;
    if (frameCount < width * 0.92) break;
    top++;
  }
  let bottom = height - 1;
  while (height - 1 - bottom < maxCrop && bottom > top + PNG_MAP_MIN_SIDE) {
    let frameCount = 0;
    for (let x = 0; x < width; x++) if (isFrame(x, bottom)) frameCount++;
    if (frameCount < width * 0.92) break;
    bottom--;
  }
  let left = 0;
  while (left < maxCrop && left < width - PNG_MAP_MIN_SIDE) {
    let frameCount = 0;
    for (let y = top; y <= bottom; y++) if (isFrame(left, y)) frameCount++;
    if (frameCount < (bottom - top + 1) * 0.92) break;
    left++;
  }
  let right = width - 1;
  while (width - 1 - right < maxCrop && right > left + PNG_MAP_MIN_SIDE) {
    let frameCount = 0;
    for (let y = top; y <= bottom; y++) if (isFrame(right, y)) frameCount++;
    if (frameCount < (bottom - top + 1) * 0.92) break;
    right--;
  }

  const w = right - left + 1;
  const h = bottom - top + 1;
  if (w < PNG_MAP_MIN_SIDE || h < PNG_MAP_MIN_SIDE) {
    return { x: 0, y: 0, w: width, h: height };
  }
  if (top === 0 && left === 0 && w === width && h === height) {
    return { x: 0, y: 0, w: width, h: height };
  }

  let innerFrame = 0;
  let innerSamples = 0;
  const visitInner = (x: number, y: number) => {
    innerSamples++;
    if (isFrame(x, y)) innerFrame++;
  };
  for (let x = left; x <= right; x++) {
    visitInner(x, top);
    if (h > 1) visitInner(x, bottom);
  }
  for (let y = top + 1; y < bottom; y++) {
    visitInner(left, y);
    if (w > 1) visitInner(right, y);
  }
  if (innerSamples > 0 && innerFrame / innerSamples >= 0.7) {
    return { x: 0, y: 0, w: width, h: height };
  }
  return { x: left, y: top, w, h };
}

function copyBox(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  box: Box,
): { data: Uint8ClampedArray; width: number; height: number } {
  if (box.x === 0 && box.y === 0 && box.w === width && box.h === height) {
    return { data, width, height };
  }
  const out = new Uint8ClampedArray(box.w * box.h * 4);
  for (let y = 0; y < box.h; y++) {
    const src = ((box.y + y) * width + box.x) * 4;
    out.set(data.subarray(src, src + box.w * 4), y * box.w * 4);
  }
  return { data: out, width: box.w, height: box.h };
}

function downscale(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  maxSide: number,
): { data: Uint8ClampedArray; width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxSide) return { data, width, height };
  const scale = maxSide / longest;
  const dstW = Math.max(2, Math.round(width * scale));
  const dstH = Math.max(2, Math.round(height * scale));
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  for (let y = 0; y < dstH; y++) {
    const y0 = Math.floor((y * height) / dstH);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / dstH));
    for (let x = 0; x < dstW; x++) {
      const x0 = Math.floor((x * width) / dstW);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / dstW));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let sy = y0; sy < y1 && sy < height; sy++) {
        for (let sx = x0; sx < x1 && sx < width; sx++) {
          const si = (sy * width + sx) * 4;
          r += data[si]!;
          g += data[si + 1]!;
          b += data[si + 2]!;
          a += data[si + 3]!;
          n++;
        }
      }
      const di = (y * dstW + x) * 4;
      const inv = n > 0 ? 1 / n : 0;
      out[di] = Math.round(r * inv);
      out[di + 1] = Math.round(g * inv);
      out[di + 2] = Math.round(b * inv);
      out[di + 3] = Math.round(a * inv);
    }
  }
  return { data: out, width: dstW, height: dstH };
}

export function clampPngMapDetail(detail: number | undefined): number {
  if (!Number.isFinite(detail)) return PNG_MAP_DEFAULT_DETAIL;
  return Math.max(0, Math.min(100, Math.round(detail!)));
}

function detailParams(detail: number, pixelCount: number): DetailParams {
  const t = clampPngMapDetail(detail) / 100;
  const analyzeSide = Math.round(1024 + (MAX_ANALYZE_SIDE - 1024) * t);
  const coarseMin = Math.max(18, Math.round(pixelCount * 0.00045));
  const fineMin = t >= 0.92 ? 1 : Math.max(1, Math.round(4 - t * 3));
  const minLand = Math.max(fineMin, Math.round(coarseMin * (1 - t) * (1 - t)));
  const landKeepFrac = 0.5 - 0.38 * t;
  return {
    analyzeSide: Math.max(512, Math.min(MAX_ANALYZE_SIDE, analyzeSide)),
    minLand,
    landKeepFrac,
  };
}

function estimateWaterColor(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): { color: Rgb; tolerance2: number } {
  const counts = new Map<number, number>();
  let waterish = 0;
  let samples = 0;
  const visit = (x: number, y: number) => {
    const c = pixelAt(data, y * width + x);
    const key = quantKey(c);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (looksLikeWater(c)) waterish++;
    samples++;
  };
  for (let x = 0; x < width; x++) {
    visit(x, 0);
    if (height > 1) visit(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    visit(0, y);
    if (width > 1) visit(width - 1, y);
  }

  let bestKey = 0;
  let bestCount = 0;
  for (const [key, count] of counts) {
    if (count > bestCount) {
      bestKey = key;
      bestCount = count;
    }
  }
  const dominant = fromQuantKey(bestKey);
  const dominantShare = samples > 0 ? bestCount / samples : 0;
  if (dominantShare >= 0.38 || looksLikeWater(dominant) || waterish >= samples * 0.3) {
    return { color: dominant, tolerance2: 54 * 54 };
  }
  return { color: dominant, tolerance2: 38 * 38 };
}

function buildEdges(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): Float32Array {
  const lum = new Float32Array(width * height);
  for (let i = 0; i < lum.length; i++) lum[i] = luma(pixelAt(data, i));
  const edges = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const gx =
        -lum[i - width - 1]! +
        lum[i - width + 1]! -
        2 * lum[i - 1]! +
        2 * lum[i + 1]! -
        lum[i + width - 1]! +
        lum[i + width + 1]!;
      const gy =
        -lum[i - width - 1]! -
        2 * lum[i - width]! -
        lum[i - width + 1]! +
        lum[i + width - 1]! +
        2 * lum[i + width]! +
        lum[i + width + 1]!;
      edges[i] = Math.hypot(gx, gy);
    }
  }
  return edges;
}

function classifyWaterMask(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8Array {
  const n = width * height;
  const water = new Uint8Array(n);
  const { color, tolerance2 } = estimateWaterColor(data, width, height);
  const oceanLooksWet = looksLikeWater(color);
  const edges = buildEdges(data, width, height);
  const src = (x: number, y: number) => pixelAt(data, y * width + x);
  const idx = (x: number, y: number) => y * width + x;

  const closeToOcean = (c: Rgb, slack = 1) =>
    colorDist2(c, color) <= tolerance2 * slack;
  const isWaterColor = (c: Rgb) =>
    closeToOcean(c) ||
    (oceanLooksWet && looksLikeWater(c) && colorDist2(c, color) <= 92 * 92);

  const canFlood = (x: number, y: number) => {
    const c = src(x, y);
    if (isWaterColor(c)) return true;
    // Coastlines are usually drawn as dark borders; stop there unless the
    // pixel still reads as ocean.
    if (edges[idx(x, y)]! > 90 && !closeToOcean(c, 0.55)) return false;
    return closeToOcean(c, 1.35);
  };

  const queue = new Int32Array(n);
  let qh = 0;
  let qt = 0;
  const trySeed = (x: number, y: number) => {
    const i = idx(x, y);
    if (water[i] || !canFlood(x, y)) return;
    water[i] = 1;
    queue[qt++] = i;
  };
  for (let x = 0; x < width; x++) {
    trySeed(x, 0);
    if (height > 1) trySeed(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    trySeed(0, y);
    if (width > 1) trySeed(width - 1, y);
  }

  while (qh < qt) {
    const i = queue[qh++]!;
    const x = i % width;
    const y = (i / width) | 0;
    const neigh: Array<[number, number]> = [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ];
    for (const [nx, ny] of neigh) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const ni = idx(nx, ny);
      if (water[ni] || !canFlood(nx, ny)) continue;
      water[ni] = 1;
      queue[qt++] = ni;
    }
  }

  addInlandLakes(water, width, height, (x, y) => isWaterColor(src(x, y)));
  closeLandCracks(water, width, height);

  // Peel dark coastline strokes into neighboring water.
  const peeled = water.slice();
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = idx(x, y);
      if (water[i] || edges[i]! <= 90) continue;
      if (
        water[i - 1] ||
        water[i + 1] ||
        water[i - width] ||
        water[i + width]
      ) {
        peeled[i] = 1;
      }
    }
  }
  return peeled;
}

function addInlandLakes(
  water: Uint8Array,
  width: number,
  height: number,
  isWaterColor: (x: number, y: number) => boolean,
): void {
  const n = width * height;
  const seen = new Uint8Array(n);
  const stack = new Int32Array(n);
  const minLake = Math.max(16, Math.round(n * 0.00008));
  for (let start = 0; start < n; start++) {
    if (water[start] || seen[start]) continue;
    const sx = start % width;
    const sy = (start / width) | 0;
    if (!isWaterColor(sx, sy)) continue;
    let sp = 0;
    let count = 0;
    let minX = sx;
    let maxX = sx;
    let minY = sy;
    let maxY = sy;
    seen[start] = 1;
    stack[sp++] = start;
    const members: number[] = [];
    while (sp > 0) {
      const i = stack[--sp]!;
      members.push(i);
      count++;
      const x = i % width;
      const y = (i / width) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const neigh = [
        x > 0 ? i - 1 : -1,
        x + 1 < width ? i + 1 : -1,
        y > 0 ? i - width : -1,
        y + 1 < height ? i + width : -1,
      ];
      for (const ni of neigh) {
        if (ni < 0 || seen[ni] || water[ni]) continue;
        const nx = ni % width;
        const ny = (ni / width) | 0;
        if (!isWaterColor(nx, ny)) continue;
        seen[ni] = 1;
        stack[sp++] = ni;
      }
    }
    const boxArea = (maxX - minX + 1) * (maxY - minY + 1);
    const fill = boxArea > 0 ? count / boxArea : 0;
    // Keep filled lake-like regions; skip thin country-border strokes that
    // happen to share the ocean color.
    if (count >= minLake && fill >= 0.28) {
      for (const i of members) water[i] = 1;
    }
  }
}

function closeLandCracks(water: Uint8Array, width: number, height: number): void {
  const n = width * height;
  const land = new Uint8Array(n);
  for (let i = 0; i < n; i++) land[i] = water[i] ? 0 : 1;
  const dilated = land.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!land[y * width + x]) continue;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          dilated[ny * width + nx] = 1;
        }
      }
    }
  }
  const closed = dilated.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!dilated[i]) continue;
      let keep = 1;
      for (let dy = -1; dy <= 1 && keep; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (!dilated[ny * width + nx]) {
            keep = 0;
            break;
          }
        }
      }
      closed[i] = keep;
    }
  }
  for (let i = 0; i < n; i++) water[i] = closed[i] ? 0 : 1;
}

function removeLandSpeckles(
  water: Uint8Array,
  width: number,
  height: number,
  minLand: number,
): void {
  if (minLand <= 1) return;
  const n = width * height;
  const seen = new Uint8Array(n);
  const stack = new Int32Array(n);
  for (let start = 0; start < n; start++) {
    if (water[start] || seen[start]) continue;
    let sp = 0;
    let count = 0;
    seen[start] = 1;
    stack[sp++] = start;
    const members: number[] = [];
    while (sp > 0) {
      const i = stack[--sp]!;
      members.push(i);
      count++;
      const x = i % width;
      const y = (i / width) | 0;
      const neigh = [
        x > 0 ? i - 1 : -1,
        x + 1 < width ? i + 1 : -1,
        y > 0 ? i - width : -1,
        y + 1 < height ? i + width : -1,
      ];
      for (const ni of neigh) {
        if (ni < 0 || seen[ni] || water[ni]) continue;
        seen[ni] = 1;
        stack[sp++] = ni;
      }
    }
    if (count < minLand) {
      for (const i of members) water[i] = 1;
    }
  }
}

export function clampPngMapCrop(
  crop: PngMapCrop,
  imageW: number,
  imageH: number,
): PngMapCrop {
  const x = Math.max(0, Math.min(imageW - 2, Math.round(crop.x)));
  const y = Math.max(0, Math.min(imageH - 2, Math.round(crop.y)));
  const w = Math.max(2, Math.min(imageW - x, Math.round(crop.w)));
  const h = Math.max(2, Math.min(imageH - y, Math.round(crop.h)));
  return { x, y, w, h };
}

export function pngMapOutputSize(
  cropW: number,
  cropH: number,
  longestSide = PNG_MAP_DEFAULT_SIDE,
): { width: number; height: number } {
  const cropLongest = Math.max(1, cropW, cropH);
  const target = Math.max(
    PNG_MAP_MIN_SIDE,
    Math.min(PNG_MAP_MAX_SIDE, Math.round(longestSide) || PNG_MAP_DEFAULT_SIDE),
  );
  let width = Math.max(1, Math.round((cropW * target) / cropLongest));
  let height = Math.max(1, Math.round((cropH * target) / cropLongest));
  if (width > PNG_MAP_MAX_SIDE || height > PNG_MAP_MAX_SIDE) {
    const scale = PNG_MAP_MAX_SIDE / Math.max(width, height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }
  return { width, height };
}

export function defaultPngMapLongestSide(cropW: number, cropH: number): number {
  return Math.max(
    PNG_MAP_MIN_SIDE,
    Math.min(PNG_MAP_DEFAULT_SIDE, Math.max(cropW, cropH)),
  );
}

function downsampleMask(
  water: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  landKeepFrac: number,
): Uint8Array {
  const kinds = new Uint8Array(dstW * dstH);
  for (let ty = 0; ty < dstH; ty++) {
    const y0 = Math.floor((ty * srcH) / dstH);
    const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * srcH) / dstH));
    for (let tx = 0; tx < dstW; tx++) {
      const x0 = Math.floor((tx * srcW) / dstW);
      const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * srcW) / dstW));
      let waterCount = 0;
      let total = 0;
      for (let y = y0; y < y1 && y < srcH; y++) {
        for (let x = x0; x < x1 && x < srcW; x++) {
          waterCount += water[y * srcW + x]!;
          total++;
        }
      }
      const landFrac = total > 0 ? 1 - waterCount / total : 0;
      kinds[ty * dstW + tx] = landFrac >= landKeepFrac ? KIND_LAND : KIND_WATER;
    }
  }
  return kinds;
}

export function worldFromRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options: PngMapConvertOptions = {},
): World {
  if (width < 2 || height < 2) throw new Error("image is too small");
  const box = options.crop
    ? clampPngMapCrop(options.crop, width, height)
    : cropBox(data, width, height);
  const cropped = copyBox(data, width, height, box);
  const size = pngMapOutputSize(
    cropped.width,
    cropped.height,
    options.longestSide ?? defaultPngMapLongestSide(cropped.width, cropped.height),
  );
  const detail = detailParams(
    options.detail ?? PNG_MAP_DEFAULT_DETAIL,
    cropped.width * cropped.height,
  );
  const analyzeSide = Math.min(
    Math.max(cropped.width, cropped.height),
    Math.max(detail.analyzeSide, Math.max(size.width, size.height)),
    MAX_ANALYZE_SIDE,
  );
  const analyzed = downscale(
    cropped.data,
    cropped.width,
    cropped.height,
    analyzeSide,
  );
  const water = classifyWaterMask(analyzed.data, analyzed.width, analyzed.height);
  removeLandSpeckles(water, analyzed.width, analyzed.height, detail.minLand);
  const kinds = downsampleMask(
    water,
    analyzed.width,
    analyzed.height,
    size.width,
    size.height,
    detail.landKeepFrac,
  );
  const foods = new Float32Array(kinds.length);
  for (let i = 0; i < kinds.length; i++) {
    foods[i] = kinds[i] === KIND_WATER ? WATER_FOOD : LAND_FOOD;
  }
  return {
    width: size.width,
    height: size.height,
    tileSize: 1,
    kinds,
    foods,
  };
}

function isSvgMapFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return file.type === "image/svg+xml" || name.endsWith(".svg");
}

function parseSvgLength(value: string | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.endsWith("%")) return null;
  const n = Number.parseFloat(trimmed);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function svgSourceSize(svgText: string): { width: number; height: number } | null {
  const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
  const svg = doc.documentElement;
  if (!svg || svg.nodeName.toLowerCase() !== "svg") return null;
  let width = parseSvgLength(svg.getAttribute("width"));
  let height = parseSvgLength(svg.getAttribute("height"));
  const viewBox = svg.getAttribute("viewBox");
  if ((!width || !height) && viewBox) {
    const parts = viewBox
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length === 4 && parts[2]! > 0 && parts[3]! > 0) {
      width = width ?? parts[2]!;
      height = height ?? parts[3]!;
    }
  }
  if (!width || !height) return null;
  return { width, height };
}

function svgRasterSize(
  source: { width: number; height: number } | null,
  naturalW: number,
  naturalH: number,
): { width: number; height: number } {
  const srcW = naturalW > 0 ? naturalW : (source?.width ?? 2048);
  const srcH = naturalH > 0 ? naturalH : (source?.height ?? 1024);
  const longest = Math.max(srcW, srcH);
  const target = Math.max(2048, Math.min(MAX_ANALYZE_SIDE, longest));
  const scale = target / longest;
  return {
    width: Math.max(2, Math.round(srcW * scale)),
    height: Math.max(2, Math.round(srcH * scale)),
  };
}

function loadHtmlImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("could not decode SVG map"));
    img.src = url;
  });
}

async function decodeSvgMapFile(file: File): Promise<ImageData> {
  const svgText = await file.text();
  const sourceSize = svgSourceSize(svgText);
  const blob = new Blob([svgText], { type: "image/svg+xml" });
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadHtmlImage(url);
    const size = svgRasterSize(sourceSize, img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("canvas unavailable");
    ctx.drawImage(img, 0, 0, size.width, size.height);
    return ctx.getImageData(0, 0, size.width, size.height);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function decodePngMapFile(file: File): Promise<ImageData> {
  if (isSvgMapFile(file)) return decodeSvgMapFile(file);
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("canvas unavailable");
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

export function isImageMapFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return (
    file.type === "image/png" ||
    file.type === "image/jpeg" ||
    file.type === "image/webp" ||
    file.type === "image/svg+xml" ||
    name.endsWith(".png") ||
    name.endsWith(".jpg") ||
    name.endsWith(".jpeg") ||
    name.endsWith(".webp") ||
    name.endsWith(".svg")
  );
}

export async function worldFromPngFile(
  file: File,
  options: PngMapConvertOptions = {},
): Promise<World> {
  if (!isImageMapFile(file)) {
    throw new Error("upload a PNG, JPEG, WebP, or SVG map image");
  }
  const image = await decodePngMapFile(file);
  return worldFromRgba(image.data, image.width, image.height, options);
}
