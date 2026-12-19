import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const src = path.join(ROOT, "server", "presets");
const dest = path.join(ROOT, "dist", "presets");

if (!fs.existsSync(src)) {
  throw new Error("server/presets missing; run node scripts/pack-presets.mjs");
}
fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(src, dest, { recursive: true });
console.log("copied presets to dist/presets");
