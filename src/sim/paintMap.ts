import {
  FOOD_MAX,
  KIND_ROCK,
  tileKindToU8,
  type TileKind,
  type World,
} from "../state/types";

/** Modest food when converting rock into a fertile tile. */
const PAINT_FOOD_FROM_ROCK = 0.15;

export function paintTerrain(
  world: World,
  worldX: number,
  worldY: number,
  radiusTiles: number,
  kind: TileKind,
): void {
  const target = tileKindToU8(kind);
  const r = Math.max(0.05, radiusTiles);
  const r2 = r * r;
  const minTx = Math.max(0, Math.floor(worldX - r));
  const maxTx = Math.min(world.width - 1, Math.ceil(worldX + r));
  const minTy = Math.max(0, Math.floor(worldY - r));
  const maxTy = Math.min(world.height - 1, Math.ceil(worldY + r));
  const { kinds, foods, width } = world;

  for (let ty = minTy; ty <= maxTy; ty++) {
    const row = ty * width;
    for (let tx = minTx; tx <= maxTx; tx++) {
      const cx = tx + 0.5;
      const cy = ty + 0.5;
      const dx = cx - worldX;
      const dy = cy - worldY;
      if (dx * dx + dy * dy > r2) continue;

      const i = row + tx;
      const prev = kinds[i]!;
      if (prev === target) continue;

      kinds[i] = target;
      if (target === KIND_ROCK) {
        foods[i] = 0;
      } else if (prev === KIND_ROCK) {
        foods[i] = Math.min(FOOD_MAX, PAINT_FOOD_FROM_ROCK);
      }
      // land ↔ water: keep existing food
    }
  }
}
