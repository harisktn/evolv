import type { GenePoint } from "../sim/genetics";

export type GeneCamera = {
  /** Screen pixels per genetic-distance unit. */
  scale: number;
  offsetX: number;
  offsetY: number;
};

/** Fit so roughly ±extent genetic-distance units fill the view. */
export function fitGeneCamera(
  viewW: number,
  viewH: number,
  extent = 0.4,
): GeneCamera {
  const scale = (Math.min(viewW, viewH) * 0.42) / Math.max(extent, 0.05);
  return {
    scale,
    offsetX: viewW / 2,
    offsetY: viewH / 2,
  };
}

export function genePointsExtent(points: GenePoint[]): number {
  let maxAbs = 0.05;
  for (const p of points) {
    maxAbs = Math.max(maxAbs, Math.abs(p.x), Math.abs(p.y));
  }
  return maxAbs * 1.15;
}

export function geneWorldToScreen(
  camera: GeneCamera,
  x: number,
  y: number,
): { sx: number; sy: number } {
  return {
    sx: camera.offsetX + x * camera.scale,
    sy: camera.offsetY - y * camera.scale,
  };
}

export function geneScreenToWorld(
  camera: GeneCamera,
  sx: number,
  sy: number,
): { x: number; y: number } {
  return {
    x: (sx - camera.offsetX) / camera.scale,
    y: (camera.offsetY - sy) / camera.scale,
  };
}

export function zoomGeneAt(
  camera: GeneCamera,
  sx: number,
  sy: number,
  direction: 1 | -1,
): GeneCamera {
  const factor = direction > 0 ? 1.15 : 1 / 1.15;
  const before = geneScreenToWorld(camera, sx, sy);
  const scale = Math.min(20000, Math.max(80, camera.scale * factor));
  return {
    scale,
    offsetX: sx - before.x * scale,
    offsetY: sy + before.y * scale,
  };
}

export function pickGenePointAt(
  points: GenePoint[],
  camera: GeneCamera,
  sx: number,
  sy: number,
  hitPx = 10,
): GenePoint | null {
  let best: GenePoint | null = null;
  let bestD = hitPx * hitPx;
  for (const p of points) {
    const { sx: px, sy: py } = geneWorldToScreen(camera, p.x, p.y);
    const d = (px - sx) ** 2 + (py - sy) ** 2;
    if (d <= bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 0.1;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const n = raw / pow;
  const nice = n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10;
  return nice * pow;
}

function formatTick(v: number): string {
  const a = Math.abs(v);
  if (a >= 1) return v.toFixed(2);
  if (a >= 0.1) return v.toFixed(2);
  if (a >= 0.01) return v.toFixed(3);
  return v.toPrecision(2);
}

export type GeneSelectBox = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
};

export function idsInGeneScreenBox(
  points: GenePoint[],
  camera: GeneCamera,
  box: GeneSelectBox,
): number[] {
  const minX = Math.min(box.x0, box.x1);
  const maxX = Math.max(box.x0, box.x1);
  const minY = Math.min(box.y0, box.y1);
  const maxY = Math.max(box.y0, box.y1);
  const ids: number[] = [];
  for (const p of points) {
    const { sx, sy } = geneWorldToScreen(camera, p.x, p.y);
    if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) ids.push(p.id);
  }
  return ids;
}

export function drawRelatednessPlot(
  ctx: CanvasRenderingContext2D,
  points: GenePoint[],
  camera: GeneCamera,
  selectedIds: ReadonlySet<number>,
  hoverId: number | null,
  width: number,
  height: number,
  dpr: number,
  selectBox: GeneSelectBox | null = null,
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width * dpr, height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  ctx.fillStyle = "#12150f";
  ctx.fillRect(0, 0, width, height);

  const origin = geneWorldToScreen(camera, 0, 0);

  // Axes through PCA origin (population mean genome).
  ctx.strokeStyle = "rgba(80, 90, 70, 0.55)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, origin.sy);
  ctx.lineTo(width, origin.sy);
  ctx.moveTo(origin.sx, 0);
  ctx.lineTo(origin.sx, height);
  ctx.stroke();

  // Tick marks in genetic-distance units (≈ plot Euclidean distance).
  const targetPx = 70;
  const step = niceStep(targetPx / camera.scale);
  const tickLen = 5;
  ctx.fillStyle = "#9a9586";
  ctx.font = "11px IBM Plex Mono, monospace";
  ctx.strokeStyle = "rgba(80, 90, 70, 0.45)";
  ctx.lineWidth = 1;

  const x0 = geneScreenToWorld(camera, 0, origin.sy).x;
  const x1 = geneScreenToWorld(camera, width, origin.sy).x;
  const yTop = geneScreenToWorld(camera, origin.sx, 0).y;
  const yBot = geneScreenToWorld(camera, origin.sx, height).y;
  const minX = Math.min(x0, x1);
  const maxX = Math.max(x0, x1);
  const minY = Math.min(yBot, yTop);
  const maxY = Math.max(yBot, yTop);

  const startX = Math.ceil(minX / step) * step;
  for (let x = startX; x <= maxX + step * 0.5; x += step) {
    if (Math.abs(x) < step * 1e-6) continue;
    const { sx } = geneWorldToScreen(camera, x, 0);
    ctx.beginPath();
    ctx.moveTo(sx, origin.sy - tickLen);
    ctx.lineTo(sx, origin.sy + tickLen);
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(formatTick(x), sx, origin.sy + tickLen + 2);
  }

  const startY = Math.ceil(minY / step) * step;
  for (let y = startY; y <= maxY + step * 0.5; y += step) {
    if (Math.abs(y) < step * 1e-6) continue;
    const { sy } = geneWorldToScreen(camera, 0, y);
    ctx.beginPath();
    ctx.moveTo(origin.sx - tickLen, sy);
    ctx.lineTo(origin.sx + tickLen, sy);
    ctx.stroke();
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(formatTick(y), origin.sx - tickLen - 4, sy);
  }

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#9a9586";
  ctx.font = "12px IBM Plex Sans, sans-serif";
  ctx.fillText("genetic distance (approx.)", 12, 20);
  ctx.font = "11px IBM Plex Mono, monospace";
  ctx.fillText("0", origin.sx + 6, origin.sy - 6);
  if (selectedIds.size > 0) {
    ctx.fillStyle = "#c4a35a";
    ctx.font = "12px IBM Plex Sans, sans-serif";
    ctx.fillText(`${selectedIds.size} selected`, 12, 38);
  }

  if (points.length === 0) {
    ctx.fillStyle = "#9a9586";
    ctx.font = "14px IBM Plex Sans, sans-serif";
    ctx.fillText("No living creatures — Refresh genes after a run", 16, 44);
    return;
  }

  const ordered = [...points].sort((a, b) => {
    const score = (p: GenePoint) =>
      selectedIds.has(p.id) ? 2 : p.id === hoverId ? 1 : 0;
    return score(a) - score(b);
  });

  for (const p of ordered) {
    const { sx, sy } = geneWorldToScreen(camera, p.x, p.y);
    const selected = selectedIds.has(p.id);
    const hovered = p.id === hoverId;
    const r = selected ? 7 : hovered ? 6 : 4.5;

    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    if (selected) {
      ctx.fillStyle = "#f0d878";
    } else if (hovered) {
      ctx.fillStyle = "#e7e2d3";
    } else {
      const hue = (p.id * 47) % 360;
      ctx.fillStyle = `hsl(${hue} 45% 55%)`;
    }
    ctx.fill();

    if (selected || hovered) {
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Labels only for hover or a single selection to avoid clutter.
    if (hovered || (selected && selectedIds.size === 1)) {
      ctx.fillStyle = "#e7e2d3";
      ctx.font = "11px IBM Plex Mono, monospace";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const dOrigin = Math.hypot(p.x, p.y);
      ctx.fillText(`#${p.id}  d₀=${dOrigin.toFixed(3)}`, sx + r + 4, sy);
    }
  }

  if (selectBox) {
    const x = Math.min(selectBox.x0, selectBox.x1);
    const y = Math.min(selectBox.y0, selectBox.y1);
    const w = Math.abs(selectBox.x1 - selectBox.x0);
    const h = Math.abs(selectBox.y1 - selectBox.y0);
    ctx.fillStyle = "rgba(196, 163, 90, 0.15)";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "rgba(240, 216, 120, 0.95)";
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
  }
}
