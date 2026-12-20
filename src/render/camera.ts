export type Camera = {
  /** CSS pixels per tile. May be fractional and below 1 so large worlds can fit. */
  scale: number;
  /** Screen-space top-left offset of world tile (0,0). */
  offsetX: number;
  offsetY: number;
};

const MAX_ZOOM = 48;
const ZOOM_OUT_FACTOR = 1.25;

export function minScale(
  viewW: number,
  viewH: number,
  worldW: number,
  worldH: number,
): number {
  if (worldW <= 0 || worldH <= 0) return 1;
  return Math.min(viewW / worldW, viewH / worldH);
}

function maxScale(min: number): number {
  return Math.max(MAX_ZOOM, min);
}

function nextZoomScale(
  scale: number,
  direction: 1 | -1,
  min: number,
  max: number,
): number {
  let next: number;
  if (direction > 0) {
    if (scale < 1) {
      next = Math.min(1, scale * ZOOM_OUT_FACTOR);
    } else {
      next = Math.floor(scale + 1e-6) + 1;
    }
  } else if (scale <= 1 + 1e-6) {
    next = scale / ZOOM_OUT_FACTOR;
  } else {
    next = Math.ceil(scale - 1e-6) - 1;
    if (next < 1) next = 1;
  }
  return Math.min(max, Math.max(min, next));
}

export function fitCamera(
  viewW: number,
  viewH: number,
  worldW: number,
  worldH: number,
): Camera {
  const scale = minScale(viewW, viewH, worldW, worldH);
  return clampCamera({ scale, offsetX: 0, offsetY: 0 }, viewW, viewH, worldW, worldH);
}

export function clampCamera(
  camera: Camera,
  viewW: number,
  viewH: number,
  worldW: number,
  worldH: number,
): Camera {
  const min = minScale(viewW, viewH, worldW, worldH);
  const max = maxScale(min);
  const scale = Math.min(max, Math.max(min, camera.scale));
  const mapW = worldW * scale;
  const mapH = worldH * scale;

  let offsetX = camera.offsetX;
  let offsetY = camera.offsetY;
  if (scale >= 1) {
    offsetX = Math.round(offsetX);
    offsetY = Math.round(offsetY);
  }

  if (mapW <= viewW) {
    offsetX = (viewW - mapW) / 2;
    if (scale >= 1) offsetX = Math.floor(offsetX);
  } else {
    offsetX = Math.min(0, Math.max(viewW - mapW, offsetX));
  }

  if (mapH <= viewH) {
    offsetY = (viewH - mapH) / 2;
    if (scale >= 1) offsetY = Math.floor(offsetY);
  } else {
    offsetY = Math.min(0, Math.max(viewH - mapH, offsetY));
  }

  return { scale, offsetX, offsetY };
}

/** Zoom toward (mx, my), keeping that world point stable. */
export function zoomAt(
  camera: Camera,
  mx: number,
  my: number,
  direction: 1 | -1,
  viewW: number,
  viewH: number,
  worldW: number,
  worldH: number,
): Camera {
  const min = minScale(viewW, viewH, worldW, worldH);
  const max = maxScale(min);
  const nextScale = nextZoomScale(camera.scale, direction, min, max);
  if (nextScale === camera.scale) {
    return clampCamera(camera, viewW, viewH, worldW, worldH);
  }

  const worldX = (mx - camera.offsetX) / camera.scale;
  const worldY = (my - camera.offsetY) / camera.scale;
  const next: Camera = {
    scale: nextScale,
    offsetX: mx - worldX * nextScale,
    offsetY: my - worldY * nextScale,
  };
  return clampCamera(next, viewW, viewH, worldW, worldH);
}

export function screenToWorld(
  camera: Camera,
  sx: number,
  sy: number,
): { x: number; y: number } {
  return {
    x: (sx - camera.offsetX) / camera.scale,
    y: (sy - camera.offsetY) / camera.scale,
  };
}

export function screenToTile(
  camera: Camera,
  sx: number,
  sy: number,
  worldW: number,
  worldH: number,
): { tx: number; ty: number } | null {
  const { x, y } = screenToWorld(camera, sx, sy);
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= worldW || ty >= worldH) return null;
  return { tx, ty };
}
