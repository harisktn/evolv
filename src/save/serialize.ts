import type { SavedCreatureTemplate } from "../sim/paintCreatures";
import type { BodyGenes } from "../sim/bodyGenes";
import type { WorldParams } from "../state/worldParams";
import {
  FOOD_MAX,
  MEMORY_SLOT_COUNT,
  tileKindToU8,
  type Brain,
  type Creature,
  type State,
  type Tile,
  type World,
} from "../state/types";

export type SerializedBrain = {
  w1: number[];
  w2: number[];
};

export type SerializedCreature = {
  id: number;
  x: number;
  y: number;
  heading: number;
  energy: number;
  health: number;
  oxygen: number;
  alive: boolean;
  age?: number;
  gestation: number;
  mateBrain: SerializedBrain | null;
  mateBody: BodyGenes | null;
  mateCostMult: number;
  brain: SerializedBrain;
  body: BodyGenes;
  memory: number[];
  lastSpeed: number;
  lastTurn: number;
  lastEat: number;
  lastGestate: number;
  lastSpike: number;
  colorR: number;
  colorG: number;
  colorB: number;
};

export type LegacySerializedWorld = {
  width: number;
  height: number;
  tileSize: number;
  tiles: Tile[];
};

export type MapSavePayload = {
  version: 1 | 2;
  kind: "map";
  world: World;
};

export type CreatureSavePayload = {
  version: 1;
  kind: "creature";
  sourceId: number;
  brain: SerializedBrain;
  body: BodyGenes;
};

export type StateSavePayload = {
  version: 1 | 2;
  kind: "state";
  state: {
    tick: number;
    nextCreatureId: number;
    world: World;
    creatures: SerializedCreature[];
  };
  worldParams: WorldParams;
  gen: {
    worldSeed: number;
    mapSize: number;
    noiseScale: number;
    waterLevel: number;
    rockLevel: number;
    octaves: number;
    foodRichness: number;
  };
};

export type SavePayload =
  | MapSavePayload
  | CreatureSavePayload
  | StateSavePayload;

function serializeBrain(brain: Brain): SerializedBrain {
  return {
    w1: Array.from(brain.w1),
    w2: Array.from(brain.w2),
  };
}

function deserializeBrain(raw: SerializedBrain): Brain {
  return {
    w1: Float64Array.from(raw.w1),
    w2: Float64Array.from(raw.w2),
  };
}

export function serializeCreature(creature: Creature): SerializedCreature {
  return {
    id: creature.id,
    x: creature.x,
    y: creature.y,
    heading: creature.heading,
    energy: creature.energy,
    health: creature.health,
    oxygen: creature.oxygen,
    alive: creature.alive,
    age: creature.age,
    gestation: creature.gestation,
    mateBrain: creature.mateBrain ? serializeBrain(creature.mateBrain) : null,
    mateBody: creature.mateBody ? { ...creature.mateBody } : null,
    mateCostMult: creature.mateCostMult,
    brain: serializeBrain(creature.brain),
    body: { ...creature.body },
    memory: Array.from(creature.memory),
    lastSpeed: creature.lastSpeed,
    lastTurn: creature.lastTurn,
    lastEat: creature.lastEat,
    lastGestate: creature.lastGestate,
    lastSpike: creature.lastSpike,
    colorR: creature.colorR,
    colorG: creature.colorG,
    colorB: creature.colorB,
  };
}

export function deserializeCreature(raw: SerializedCreature): Creature {
  const memory = new Float64Array(MEMORY_SLOT_COUNT);
  if (Array.isArray(raw.memory)) {
    memory.set(raw.memory.slice(0, MEMORY_SLOT_COUNT));
  }
  return {
    id: raw.id,
    x: raw.x,
    y: raw.y,
    heading: raw.heading,
    energy: raw.energy,
    health: raw.health,
    oxygen: raw.oxygen,
    alive: raw.alive,
    age: raw.age ?? 0,
    gestation: raw.gestation,
    mateBrain: raw.mateBrain ? deserializeBrain(raw.mateBrain) : null,
    mateBody: raw.mateBody ? { ...raw.mateBody } : null,
    mateCostMult: raw.mateCostMult ?? 1,
    brain: deserializeBrain(raw.brain),
    body: { ...raw.body },
    memory,
    lastSpeed: raw.lastSpeed,
    lastTurn: raw.lastTurn,
    lastEat: raw.lastEat,
    lastGestate: raw.lastGestate,
    lastSpike: raw.lastSpike,
    colorR: raw.colorR,
    colorG: raw.colorG,
    colorB: raw.colorB,
  };
}

export function deserializeLegacyWorld(raw: LegacySerializedWorld): World {
  const { width, height, tileSize, tiles } = raw;
  const n = width * height;
  const kinds = new Uint8Array(n);
  const foods = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = tiles[i]!;
    kinds[i] = tileKindToU8(t.kind);
    foods[i] = t.food;
  }
  return { width, height, tileSize, kinds, foods };
}

export function normalizeJsonPayload(raw: unknown): SavePayload {
  const p = raw as Record<string, unknown>;
  if (p.kind === "map") {
    const w = p.world as World & { tiles?: Tile[] };
    const world = Array.isArray(w.tiles) ? deserializeLegacyWorld(w as LegacySerializedWorld) : w;
    return { version: 1, kind: "map", world };
  }
  if (p.kind === "state") {
    const st = p.state as StateSavePayload["state"] & { world: World & { tiles?: Tile[] } };
    const world = Array.isArray(st.world.tiles)
      ? deserializeLegacyWorld(st.world as LegacySerializedWorld)
      : st.world;
    return {
      version: 1,
      kind: "state",
      state: { ...st, world },
      worldParams: p.worldParams as WorldParams,
      gen: p.gen as StateSavePayload["gen"],
    };
  }
  return p as CreatureSavePayload;
}

type BinaryHeader =
  | { version: 2; kind: "map"; width: number; height: number; tileSize: number }
  | {
      version: 2;
      kind: "state";
      width: number;
      height: number;
      tileSize: number;
      tick: number;
      nextCreatureId: number;
      creatures: SerializedCreature[];
      worldParams: WorldParams;
      gen: StateSavePayload["gen"];
    };

async function gzipBytes(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  void writer.write(data as unknown as BufferSource);
  void writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function gunzipBytes(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  void writer.write(data as unknown as BufferSource);
  void writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function encodeBinaryEnvelope(header: BinaryHeader, world: World): Promise<Uint8Array> {
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  const n = world.width * world.height;
  // [u32 headerLen LE][header UTF-8][u8 kinds (n)][u16 foodQ LE (n)]
  const total = 4 + headerBytes.byteLength + n + n * 2;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, headerBytes.byteLength, true);
  out.set(headerBytes, 4);
  const kindsOff = 4 + headerBytes.byteLength;
  out.set(world.kinds, kindsOff);
  const foodOff = kindsOff + n;
  const foods = world.foods;
  const scale = 65535 / FOOD_MAX;
  for (let i = 0; i < n; i++) {
    const q = Math.max(0, Math.min(65535, Math.round(foods[i]! * scale)));
    out[foodOff + i * 2] = q & 0xff;
    out[foodOff + i * 2 + 1] = (q >>> 8) & 0xff;
  }
  return gzipBytes(out);
}

export async function encodeBinaryMap(world: World): Promise<Uint8Array> {
  return encodeBinaryEnvelope(
    {
      version: 2,
      kind: "map",
      width: world.width,
      height: world.height,
      tileSize: world.tileSize,
    },
    world,
  );
}

export async function encodeBinaryState(args: {
  state: State;
  worldParams: WorldParams;
  gen: StateSavePayload["gen"];
}): Promise<Uint8Array> {
  return encodeBinaryEnvelope(
    {
      version: 2,
      kind: "state",
      width: args.state.world.width,
      height: args.state.world.height,
      tileSize: args.state.world.tileSize,
      tick: args.state.tick,
      nextCreatureId: args.state.nextCreatureId,
      creatures: args.state.creatures.map(serializeCreature),
      worldParams: { ...args.worldParams },
      gen: { ...args.gen },
    },
    args.state.world,
  );
}

export async function decodeBinarySave(gzBytes: Uint8Array): Promise<MapSavePayload | StateSavePayload> {
  const raw = await gunzipBytes(gzBytes);
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const headerLen = view.getUint32(0, true);
  const headerJson = new TextDecoder().decode(raw.subarray(4, 4 + headerLen));
  const header = JSON.parse(headerJson) as BinaryHeader;
  const n = header.width * header.height;
  const kindsOff = 4 + headerLen;
  const kinds = raw.slice(kindsOff, kindsOff + n);
  const foodOff = kindsOff + n;
  const foods = new Float32Array(n);
  const inv = FOOD_MAX / 65535;
  for (let i = 0; i < n; i++) {
    const q = raw[foodOff + i * 2]! | (raw[foodOff + i * 2 + 1]! << 8);
    foods[i] = q * inv;
  }
  const world: World = {
    width: header.width,
    height: header.height,
    tileSize: header.tileSize,
    kinds,
    foods,
  };
  if (header.kind === "map") {
    return { version: 2, kind: "map", world };
  }
  return {
    version: 2,
    kind: "state",
    state: {
      tick: header.tick,
      nextCreatureId: header.nextCreatureId,
      world,
      creatures: header.creatures,
    },
    worldParams: header.worldParams,
    gen: header.gen,
  };
}

export function serializeCreatureSave(
  template: SavedCreatureTemplate,
): CreatureSavePayload {
  return {
    version: 1,
    kind: "creature",
    sourceId: template.sourceId,
    brain: serializeBrain(template.brain),
    body: { ...template.body },
  };
}

export function deserializeCreatureSave(
  payload: CreatureSavePayload,
): SavedCreatureTemplate {
  return {
    sourceId: payload.sourceId,
    brain: deserializeBrain(payload.brain),
    body: { ...payload.body },
  };
}

export function deserializeState(payload: StateSavePayload): State {
  return {
    tick: payload.state.tick,
    nextCreatureId: payload.state.nextCreatureId,
    world: {
      width: payload.state.world.width,
      height: payload.state.world.height,
      tileSize: payload.state.world.tileSize,
      kinds: new Uint8Array(payload.state.world.kinds),
      foods: new Float32Array(payload.state.world.foods),
    },
    creatures: payload.state.creatures.map(deserializeCreature),
  };
}
