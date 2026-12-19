export type Camera = {
  /** Screen pixels per tile. Always an integer ≥ 1. */
  scale: number;
  /** Screen-space top-left offset of world tile (0,0). Integer pixels. */
  offsetX: number;
  offsetY: number;
};

function fitScale(viewW: number, viewH: number, worldW: number, worldH: number): number {
  return Math.max(1, Math.floor(Math.min(viewW / worldW, viewH / worldH)));
}

export function fitCamera(
  viewW: number,
  viewH: number,
  worldW: number,
  worldH: number,
): Camera {
  const scale = fitScale(viewW, viewH, worldW, worldH);
  return clampCamera({ scale, offsetX: 0, offsetY: 0 }, viewW, viewH, worldW, worldH);
}

export function clampCamera(
  camera: Camera,
  viewW: number,
  viewH: number,
  worldW: number,
  worldH: number,
): Camera {
  const min = fitScale(viewW, viewH, worldW, worldH);
  const max = 48;
  const scale = Math.min(max, Math.max(min, Math.round(camera.scale)));
  const mapW = worldW * scale;
  const mapH = worldH * scale;

  let offsetX = Math.round(camera.offsetX);
  let offsetY = Math.round(camera.offsetY);

  if (mapW <= viewW) {
    offsetX = Math.floor((viewW - mapW) / 2);
  } else {
    offsetX = Math.min(0, Math.max(viewW - mapW, offsetX));
  }

  if (mapH <= viewH) {
    offsetY = Math.floor((viewH - mapH) / 2);
  } else {
    offsetY = Math.min(0, Math.max(viewH - mapH, offsetY));
  }

  return { scale, offsetX, offsetY };
}

/** Zoom by whole pixels-per-tile, keeping the world point under (mx, my) stable. */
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
  const worldX = (mx - camera.offsetX) / camera.scale;
  const worldY = (my - camera.offsetY) / camera.scale;
  const nextScale = camera.scale + direction;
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
