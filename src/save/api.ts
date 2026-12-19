import {
  decodeBinarySave,
  normalizeJsonPayload,
  type SavePayload,
} from "./serialize";

export type SaveType = "map" | "creature" | "state";

export type SaveMeta = {
  id: string;
  type: SaveType;
  name: string;
  createdAt: string;
  format?: "json" | "bin";
};

export type SaveRecord = SaveMeta & {
  payload: SavePayload;
};

export type SaveHealth = {
  ok: boolean;
  writable: boolean;
};

function siteUrl(rel: string): string {
  return new URL(rel.replace(/^\//, ""), document.baseURI).toString();
}

async function readError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    return data.error ?? res.statusText;
  } catch {
    return res.statusText;
  }
}

async function readStaticIndex(): Promise<SaveMeta[]> {
  const res = await fetch(siteUrl("presets/index.json"));
  if (!res.ok) throw new Error("preset index missing");
  return (await res.json()) as SaveMeta[];
}

async function readStaticSave(id: string): Promise<SaveRecord> {
  const index = await readStaticIndex();
  const meta = index.find((entry) => entry.id === id);
  if (!meta) throw new Error("not found");
  if (meta.format === "bin") {
    const res = await fetch(siteUrl(`presets/payloads/${encodeURIComponent(id)}.bin.gz`));
    if (!res.ok) throw new Error("payload missing");
    const payload = await decodeBinarySave(new Uint8Array(await res.arrayBuffer()));
    return { ...meta, payload };
  }
  const res = await fetch(siteUrl(`presets/payloads/${encodeURIComponent(id)}.json`));
  if (!res.ok) throw new Error("payload missing");
  const payload = normalizeJsonPayload(await res.json());
  return { ...meta, payload };
}

export async function getSaveHealth(): Promise<SaveHealth> {
  try {
    const res = await fetch(siteUrl("api/health"));
    if (!res.ok) throw new Error("health failed");
    const data = (await res.json()) as { ok?: boolean; writable?: boolean };
    return { ok: data.ok !== false, writable: data.writable !== false };
  } catch {
    try {
      await readStaticIndex();
      return { ok: true, writable: false };
    } catch {
      return { ok: false, writable: true };
    }
  }
}

export async function listSaves(type?: SaveType): Promise<SaveMeta[]> {
  const q = type ? `?type=${encodeURIComponent(type)}` : "";
  try {
    const res = await fetch(siteUrl(`api/saves${q}`));
    if (res.ok) {
      const items = (await res.json()) as SaveMeta[];
      return items;
    }
  } catch {
    // Static hosts have no save API.
  }
  const items = await readStaticIndex();
  return type ? items.filter((item) => item.type === type) : items;
}

export async function getSave(id: string): Promise<SaveRecord> {
  try {
    const res = await fetch(siteUrl(`api/saves/${encodeURIComponent(id)}`));
    if (res.ok) {
      const ct = res.headers.get("content-type") ?? "";
      if (ct.includes("application/octet-stream")) {
        const metaHeader = res.headers.get("x-save-meta");
        if (!metaHeader) throw new Error("missing save metadata header");
        const meta = JSON.parse(decodeURIComponent(metaHeader)) as SaveMeta;
        const buf = new Uint8Array(await res.arrayBuffer());
        const payload = await decodeBinarySave(buf);
        return { ...meta, payload };
      }
      const raw = (await res.json()) as SaveMeta & { payload: unknown };
      return { ...raw, payload: normalizeJsonPayload(raw.payload) };
    }
  } catch {
    // Fall through to static presets.
  }
  return readStaticSave(id);
}

export async function createSave(
  type: SaveType,
  name: string,
  payload: SavePayload,
): Promise<SaveMeta> {
  const res = await fetch(siteUrl("api/saves"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type, name, payload }),
  });
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as SaveMeta;
}

export async function createBinarySave(
  type: "map" | "state",
  name: string,
  gzBytes: Uint8Array,
): Promise<SaveMeta> {
  const q = `?type=${encodeURIComponent(type)}&name=${encodeURIComponent(name)}`;
  const res = await fetch(siteUrl(`api/saves/bin${q}`), {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: gzBytes as unknown as BodyInit,
  });
  if (!res.ok) throw new Error(await readError(res));
  return (await res.json()) as SaveMeta;
}

export async function deleteSave(id: string): Promise<void> {
  const res = await fetch(siteUrl(`api/saves/${encodeURIComponent(id)}`), {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(await readError(res));
}
