import type { Creature, State } from "../state/types";
import { CREATURE_RADIUS } from "../state/types";
import type { Camera } from "./camera";
import { mapAtlas, type ViewportRect } from "./mapAtlas";

export type { ViewportRect };
export type HoverTile = { tx: number; ty: number };

export function displayStride(scale: number, dpr: number): number {
  const px = scale * dpr;
  if (!(px > 0) || px >= 1) return 1;
  return Math.max(1, Math.floor(1 / px));
}

export function computeViewportRect(
  camera: Camera,
  viewW: number,
  viewH: number,
  worldW: number,
  worldH: number,
  dpr = 1,
): ViewportRect {
  const x0 = Math.max(0, Math.floor(-camera.offsetX / camera.scale));
  const y0 = Math.max(0, Math.floor(-camera.offsetY / camera.scale));
  const x1 = Math.min(worldW, Math.ceil((viewW - camera.offsetX) / camera.scale));
  const y1 = Math.min(worldH, Math.ceil((viewH - camera.offsetY) / camera.scale));
  return {
    x: x0,
    y: y0,
    w: Math.max(0, x1 - x0),
    h: Math.max(0, y1 - y0),
    stride: displayStride(camera.scale, dpr),
  };
}

function drawCreature(
  ctx: CanvasRenderingContext2D,
  creature: Creature,
  scale: number,
  hovered: boolean,
  selected: boolean,
): void {
  const r = CREATURE_RADIUS;
  ctx.beginPath();
  ctx.arc(creature.x, creature.y, r, 0, Math.PI * 2);
  const R = Math.round(creature.colorR * 255);
  const G = Math.round(creature.colorG * 255);
  const B = Math.round(creature.colorB * 255);
  ctx.fillStyle = `rgb(${R}, ${G}, ${B})`;
  ctx.fill();

  if (selected || hovered) {
    ctx.strokeStyle = selected
      ? "rgba(250, 230, 140, 0.95)"
      : "rgba(240, 240, 240, 0.85)";
    ctx.lineWidth = (selected ? 2.5 : 1.5) / scale;
    ctx.beginPath();
    ctx.arc(creature.x, creature.y, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Heading mark: black by default, white while gestating (replaces old purple ring).
  const nose = r * 0.85;
  ctx.beginPath();
  ctx.moveTo(creature.x, creature.y);
  ctx.lineTo(
    creature.x + Math.cos(creature.heading) * nose,
    creature.y + Math.sin(creature.heading) * nose,
  );
  ctx.strokeStyle =
    creature.gestation >= 0
      ? "rgba(255, 255, 255, 0.95)"
      : "rgba(20, 18, 12, 0.75)";
  ctx.lineWidth = (creature.gestation >= 0 ? 2.1 : 1.25) / scale;
  ctx.stroke();

  if (creature.lastSpike > 0.02) {
    ctx.beginPath();
    ctx.moveTo(creature.x, creature.y);
    ctx.lineTo(
      creature.x + Math.cos(creature.heading) * creature.lastSpike,
      creature.y + Math.sin(creature.heading) * creature.lastSpike,
    );
    ctx.strokeStyle = "rgba(190, 50, 45, 0.9)";
    ctx.lineWidth = 2 / scale;
    ctx.stroke();
  }
}

export type BrushPreview = {
  x: number;
  y: number;
  radius: number;
};

export function invalidateMapAtlas(): void {
  mapAtlas.invalidate();
}

export function drawWorld(
  ctx: CanvasRenderingContext2D,
  state: State,
  camera: Camera,
  viewW: number,
  viewH: number,
  dpr: number,
  hoverTile: HoverTile | null,
  hoverCreatureId: number | null,
  selectedIds: ReadonlySet<number>,
  brushPreview: BrushPreview | null = null,
): void {
  const { world } = state;
  const vp = computeViewportRect(
    camera,
    viewW,
    viewH,
    world.width,
    world.height,
    dpr,
  );
  mapAtlas.syncViewport(world, vp);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, viewW * dpr, viewH * dpr);
  const integerZoom =
    camera.scale >= 1 && Math.abs(camera.scale - Math.round(camera.scale)) < 1e-6;
  ctx.imageSmoothingEnabled = camera.scale < 1;

  // Snap integer zoom to device pixels; keep exact scale for fit and overview.
  const scale = integerZoom
    ? Math.max(1, Math.round(camera.scale * dpr))
    : Math.max(1e-6, camera.scale * dpr);
  const ox = integerZoom
    ? Math.round(camera.offsetX * dpr)
    : camera.offsetX * dpr;
  const oy = integerZoom
    ? Math.round(camera.offsetY * dpr)
    : camera.offsetY * dpr;
  ctx.setTransform(scale, 0, 0, scale, ox, oy);

  if (vp.w > 0 && vp.h > 0) {
    const stride = Math.max(1, vp.stride | 0);
    if (stride === 1) {
      ctx.drawImage(mapAtlas.source, vp.x, vp.y, vp.w, vp.h);
    } else {
      const aw = Math.max(1, Math.ceil(vp.w / stride));
      const ah = Math.max(1, Math.ceil(vp.h / stride));
      ctx.drawImage(mapAtlas.source, 0, 0, aw, ah, vp.x, vp.y, vp.w, vp.h);
    }
  }

  if (hoverTile && hoverCreatureId == null) {
    ctx.strokeStyle = "rgba(250, 248, 240, 0.95)";
    ctx.lineWidth = Math.max(1, Math.round(dpr)) / scale;
    ctx.strokeRect(
      hoverTile.tx + 0.5 / scale,
      hoverTile.ty + 0.5 / scale,
      1 - 1 / scale,
      1 - 1 / scale,
    );
  }

  const pad = CREATURE_RADIUS + 1.0;
  const minCx = vp.x - pad;
  const maxCx = vp.x + vp.w + pad;
  const minCy = vp.y - pad;
  const maxCy = vp.y + vp.h + pad;

  for (const creature of state.creatures) {
    if (!creature.alive) continue;
    if (
      creature.x < minCx ||
      creature.x > maxCx ||
      creature.y < minCy ||
      creature.y > maxCy
    ) {
      continue;
    }
    drawCreature(
      ctx,
      creature,
      scale,
      creature.id === hoverCreatureId,
      selectedIds.has(creature.id),
    );
  }

  if (brushPreview && brushPreview.radius > 0) {
    ctx.beginPath();
    ctx.arc(brushPreview.x, brushPreview.y, brushPreview.radius, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(250, 230, 140, 0.95)";
    ctx.lineWidth = Math.max(1.5, 2 * dpr) / scale;
    ctx.setLineDash([4 / scale, 3 / scale]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}
