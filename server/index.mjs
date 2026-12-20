import express from "express";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const DIST_DIR = path.join(ROOT, "dist");
const PRESET_DIR = path.join(__dirname, "presets");
const DATA_DIR = path.join(__dirname, "data");

const PROD = process.env.NODE_ENV === "production" || process.env.EVOLV_PROD === "1";

function envFlag(name) {
  const raw = process.env[name];
  if (raw == null || raw === "") return null;
  return !["0", "false", "no", "off"].includes(String(raw).trim().toLowerCase());
}

const writableEnv = envFlag("EVOLV_WRITABLE");
const readonlyEnv = envFlag("EVOLV_READONLY");
const WRITABLE =
  writableEnv != null ? writableEnv : readonlyEnv != null ? !readonlyEnv : !PROD;

const STORE_DIR = WRITABLE
  ? path.resolve(process.env.EVOLV_DATA_DIR || DATA_DIR)
  : PRESET_DIR;
const INDEX_PATH = path.join(STORE_DIR, "index.json");
const PAYLOAD_DIR = path.join(STORE_DIR, "payloads");

const defaultPort = PROD ? (WRITABLE ? 4174 : 4173) : 3001;
const PORT = Number(process.env.PORT || defaultPort);
const HOST = process.env.HOST || (PROD ? "0.0.0.0" : "127.0.0.1");
const SAVE_TYPES = new Set(["map", "creature", "state"]);

function ensureDirs() {
  if (!WRITABLE) return;
  fs.mkdirSync(PAYLOAD_DIR, { recursive: true });
  if (!fs.existsSync(INDEX_PATH)) {
    fs.writeFileSync(INDEX_PATH, "[]\n", "utf8");
  }
}

function seedWritableFromPresets() {
  if (!WRITABLE) return;
  ensureDirs();
  let entries = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(INDEX_PATH, "utf8"));
    if (Array.isArray(parsed)) entries = parsed;
  } catch {
    entries = [];
  }
  if (entries.length > 0) return;
  const presetIndexPath = path.join(PRESET_DIR, "index.json");
  const presetPayloadDir = path.join(PRESET_DIR, "payloads");
  if (!fs.existsSync(presetIndexPath)) return;
  const presets = JSON.parse(fs.readFileSync(presetIndexPath, "utf8"));
  if (!Array.isArray(presets) || presets.length === 0) return;
  for (const meta of presets) {
    const file = meta.format === "bin" ? `${meta.id}.bin.gz` : `${meta.id}.json`;
    const from = path.join(presetPayloadDir, file);
    const to = path.join(PAYLOAD_DIR, file);
    if (fs.existsSync(from) && !fs.existsSync(to)) fs.copyFileSync(from, to);
  }
  fs.writeFileSync(INDEX_PATH, `${JSON.stringify(presets, null, 2)}\n`, "utf8");
}

function readIndex() {
  ensureDirs();
  try {
    const raw = fs.readFileSync(INDEX_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeIndex(entries) {
  if (!WRITABLE) throw new Error("saves are read-only");
  ensureDirs();
  fs.writeFileSync(INDEX_PATH, `${JSON.stringify(entries, null, 2)}\n`, "utf8");
}

function payloadPath(id, format) {
  return path.join(PAYLOAD_DIR, format === "bin" ? `${id}.bin.gz` : `${id}.json`);
}

function listSaves(type) {
  const entries = readIndex();
  const filtered = type ? entries.filter((e) => e.type === type) : entries;
  return filtered
    .slice()
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

function rejectWrites(_req, res) {
  res.status(405).json({ error: "saves are read-only" });
}

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "80mb" }));
app.use("/api/saves/bin", express.raw({ type: "application/octet-stream", limit: "250mb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, writable: WRITABLE, production: PROD });
});

app.get("/api/saves", (req, res) => {
  const type = typeof req.query.type === "string" ? req.query.type : null;
  if (type && !SAVE_TYPES.has(type)) {
    res.status(400).json({ error: "invalid type" });
    return;
  }
  res.json(listSaves(type));
});

app.get("/api/saves/:id", (req, res) => {
  const entries = readIndex();
  const meta = entries.find((e) => e.id === req.params.id);
  if (!meta) {
    res.status(404).json({ error: "not found" });
    return;
  }
  const file = payloadPath(meta.id, meta.format);
  if (!fs.existsSync(file)) {
    res.status(404).json({ error: "payload missing" });
    return;
  }
  if (meta.format === "bin") {
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("X-Save-Meta", encodeURIComponent(JSON.stringify(meta)));
    res.setHeader("Access-Control-Expose-Headers", "X-Save-Meta");
    fs.createReadStream(file).pipe(res);
    return;
  }
  try {
    const payload = JSON.parse(fs.readFileSync(file, "utf8"));
    res.json({ ...meta, payload });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

if (WRITABLE) {
  app.post("/api/saves/bin", (req, res) => {
    const type = typeof req.query.type === "string" ? req.query.type : "";
    const name = typeof req.query.name === "string" ? req.query.name : "";
    if (type !== "map" && type !== "state") {
      res.status(400).json({ error: "invalid binary save type" });
      return;
    }
    if (name.trim().length === 0) {
      res.status(400).json({ error: "name required" });
      return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: "binary payload required" });
      return;
    }

    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const meta = {
      id,
      type,
      name: name.trim().slice(0, 120),
      createdAt,
      format: "bin",
    };

    try {
      ensureDirs();
      fs.writeFileSync(payloadPath(id, "bin"), req.body);
      const entries = readIndex();
      entries.push(meta);
      writeIndex(entries);
      res.status(201).json(meta);
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.post("/api/saves", (req, res) => {
    const { type, name, payload } = req.body ?? {};
    if (!SAVE_TYPES.has(type)) {
      res.status(400).json({ error: "invalid type" });
      return;
    }
    if (typeof name !== "string" || name.trim().length === 0) {
      res.status(400).json({ error: "name required" });
      return;
    }
    if (payload == null || typeof payload !== "object") {
      res.status(400).json({ error: "payload required" });
      return;
    }

    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const meta = {
      id,
      type,
      name: name.trim().slice(0, 120),
      createdAt,
    };

    try {
      ensureDirs();
      fs.writeFileSync(payloadPath(id), `${JSON.stringify(payload)}\n`, "utf8");
      const entries = readIndex();
      entries.push(meta);
      writeIndex(entries);
      res.status(201).json(meta);
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.delete("/api/saves/:id", (req, res) => {
    const entries = readIndex();
    const idx = entries.findIndex((e) => e.id === req.params.id);
    if (idx < 0) {
      res.status(404).json({ error: "not found" });
      return;
    }
    const [meta] = entries.splice(idx, 1);
    writeIndex(entries);
    try {
      fs.unlinkSync(payloadPath(meta.id, meta.format));
    } catch {
      // payload may already be gone
    }
    res.json({ ok: true, id: meta.id });
  });
} else {
  app.post("/api/saves/bin", rejectWrites);
  app.post("/api/saves", rejectWrites);
  app.delete("/api/saves/:id", rejectWrites);
}

if (PROD) {
  if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
    console.error("dist/ missing. Run npm run build first.");
    process.exit(1);
  }
  app.use(
    express.static(DIST_DIR, {
      setHeaders(res, filePath) {
        if (filePath.endsWith(".wasm")) {
          res.setHeader("Content-Type", "application/wasm");
        }
      },
    }),
  );
  app.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api/")) {
      next();
      return;
    }
    res.sendFile(path.join(DIST_DIR, "index.html"));
  });
}

ensureDirs();
seedWritableFromPresets();
app.listen(PORT, HOST, () => {
  const role = PROD ? (WRITABLE ? "workshop site" : "public site") : "save server";
  const mode = WRITABLE ? "writable saves" : "read-only presets";
  console.log(`evolv ${role} on http://${HOST}:${PORT} (${mode})`);
});
