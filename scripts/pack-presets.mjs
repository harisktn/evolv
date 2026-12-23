import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const DATA = path.join(ROOT, "server", "data");
const PRESETS = path.join(ROOT, "server", "presets");
const PAYLOADS = path.join(PRESETS, "payloads");
const FOOD_MAX = 1;

const HORSE_ID = "3144bf3d-c187-4fa4-ab3b-4ccb85204762";
const CAMEL_ID = "85bbb466-98db-4fef-8f75-75da7a19924c";
const SHATTERED_ID = "7c0bc14b-7124-47a9-bd7d-6fa3686681e8";
const ISLAND_ID = "9f3c2a10-2000-4b7e-9c11-0a15a11d0200";

function kindToU8(kind) {
  if (kind === "water" || kind === 1) return 1;
  if (kind === "rock" || kind === 2) return 2;
  return 0;
}

function gzipMap(world) {
  const header = Buffer.from(
    JSON.stringify({
      version: 2,
      kind: "map",
      width: world.width,
      height: world.height,
      tileSize: world.tileSize,
    }),
    "utf8",
  );
  const n = world.width * world.height;
  const raw = Buffer.alloc(4 + header.length + n + n * 2);
  raw.writeUInt32LE(header.length, 0);
  header.copy(raw, 4);
  const kindsOff = 4 + header.length;
  raw.set(world.kinds, kindsOff);
  const foodOff = kindsOff + n;
  const scale = 65535 / FOOD_MAX;
  for (let i = 0; i < n; i++) {
    const q = Math.max(0, Math.min(65535, Math.round(world.foods[i] * scale)));
    raw[foodOff + i * 2] = q & 0xff;
    raw[foodOff + i * 2 + 1] = (q >>> 8) & 0xff;
  }
  return zlib.gzipSync(raw);
}

function worldFromLegacy(payload) {
  const { width, height, tileSize, tiles } = payload.world;
  const n = width * height;
  const kinds = new Uint8Array(n);
  const foods = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = tiles[i];
    kinds[i] = kindToU8(t.kind);
    foods[i] = t.food;
  }
  return { width, height, tileSize, kinds, foods };
}

function worldFromPacked(payload) {
  return {
    width: payload.world.width,
    height: payload.world.height,
    tileSize: payload.world.tileSize,
    kinds: Uint8Array.from(payload.world.kinds),
    foods: Float32Array.from(payload.world.foods),
  };
}

function drawIsland() {
  const size = 200;
  const kinds = new Uint8Array(size * size);
  const foods = new Float32Array(size * size);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x - cx, y - cy);
      const i = y * size + x;
      if (r <= 62) {
        kinds[i] = 0;
        foods[i] = 0.28;
      } else if (r <= 68) {
        kinds[i] = 0;
        foods[i] = 0.22;
      } else {
        kinds[i] = 1;
        foods[i] = 0.18;
      }
    }
  }
  return { width: size, height: size, tileSize: 1, kinds, foods };
}

function readLocalSave(id) {
  const jsonPath = path.join(DATA, "payloads", `${id}.json`);
  const binPath = path.join(DATA, "payloads", `${id}.bin.gz`);
  if (fs.existsSync(jsonPath)) {
    return { format: "json", payload: JSON.parse(fs.readFileSync(jsonPath, "utf8")) };
  }
  if (fs.existsSync(binPath)) {
    return { format: "bin", bytes: fs.readFileSync(binPath) };
  }
  return null;
}

fs.rmSync(PRESETS, { recursive: true, force: true });
fs.mkdirSync(PAYLOADS, { recursive: true });

const createdAt = "2026-12-19T09:00:00.000Z";
const index = [];

const islandBytes = gzipMap(drawIsland());
fs.writeFileSync(path.join(PAYLOADS, `${ISLAND_ID}.bin.gz`), islandBytes);
index.push({
  id: ISLAND_ID,
  type: "map",
  name: "island",
  createdAt,
  format: "bin",
});

const shattered = readLocalSave(SHATTERED_ID);
if (!shattered) throw new Error("missing shattered lands save");
const shatteredWorld =
  shattered.format === "bin"
    ? null
    : shattered.payload.world.tiles
      ? worldFromLegacy(shattered.payload)
      : worldFromPacked(shattered.payload);
if (shatteredWorld) {
  fs.writeFileSync(
    path.join(PAYLOADS, `${SHATTERED_ID}.bin.gz`),
    gzipMap(shatteredWorld),
  );
} else {
  fs.writeFileSync(path.join(PAYLOADS, `${SHATTERED_ID}.bin.gz`), shattered.bytes);
}
index.push({
  id: SHATTERED_ID,
  type: "map",
  name: "shattered lands",
  createdAt: "2026-12-17T21:12:20.811Z",
  format: "bin",
});

const horse = readLocalSave(HORSE_ID);
if (!horse || horse.format !== "json") throw new Error("missing horse save");
fs.writeFileSync(
  path.join(PAYLOADS, `${HORSE_ID}.json`),
  `${JSON.stringify(horse.payload)}\n`,
);
index.push({
  id: HORSE_ID,
  type: "creature",
  name: "horse",
  createdAt: "2026-12-19T09:00:03.675Z",
  format: "json",
});

const camel = readLocalSave(CAMEL_ID);
if (!camel || camel.format !== "json") throw new Error("missing camel save");
fs.writeFileSync(
  path.join(PAYLOADS, `${CAMEL_ID}.json`),
  `${JSON.stringify(camel.payload)}\n`,
);
index.push({
  id: CAMEL_ID,
  type: "creature",
  name: "camel",
  createdAt: "2026-12-23T08:00:00.000Z",
  format: "json",
});

fs.writeFileSync(path.join(PRESETS, "index.json"), `${JSON.stringify(index, null, 2)}\n`);

for (const entry of index) {
  const file = path.join(
    PAYLOADS,
    entry.format === "bin" ? `${entry.id}.bin.gz` : `${entry.id}.json`,
  );
  const st = fs.statSync(file);
  console.log(`${entry.name}\t${entry.format}\t${(st.size / 1024).toFixed(1)} KB`);
}
console.log("wrote", PRESETS);
