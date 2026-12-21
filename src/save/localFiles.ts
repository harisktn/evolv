import {
  decodeBinarySave,
  normalizeJsonPayload,
  type SavePayload,
} from "./serialize";

const GZIP_MAGIC_0 = 0x1f;
const GZIP_MAGIC_1 = 0x8b;

export function bytesBlob(bytes: Uint8Array, type: string): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type });
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function localSaveFilename(kind: SavePayload["kind"], name?: string): string {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const base = (name?.trim() || kind)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const ext = kind === "creature" ? "json" : "bin.gz";
  return `evoil-${base || kind}-${stamp}.${ext}`;
}

export async function readLocalSaveFile(file: File): Promise<SavePayload> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length >= 2 && bytes[0] === GZIP_MAGIC_0 && bytes[1] === GZIP_MAGIC_1) {
    return decodeBinarySave(bytes);
  }
  const text = new TextDecoder().decode(bytes);
  return normalizeJsonPayload(JSON.parse(text) as unknown);
}
