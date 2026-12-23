# evolv

Browser artificial-life sim inspired by [evolv.io](https://evolv.io): neural-net creatures on a land/water/rock map, evolving through sexual reproduction with genetic distance barriers.

The sim runs in each visitor’s browser (Rust → WASM). Production is the same Node server started twice: a public read-only site, and a private writable workshop.

## Local development

Needs Node.js. Rebuilding WASM also needs Rust + `wasm-pack`.

```bash
npm install
npm run wasm    # after editing wasm/
npm run dev
```

- App: http://127.0.0.1:5173/
- Save API: http://127.0.0.1:3001/ (proxied as `/api` from Vite)

Local saves stay in `server/data/` and are writable.

## Production

Build once, then start the two Node processes:

```bash
npm install
npm run build

# public, read-only: http://127.0.0.1:4173/
npm run start:public

# private workshop, writable: http://127.0.0.1:4174/
npm run start:workshop
```

`NODE_ENV=production` means “serve the built site from `dist/`”. `EVOLV_WRITABLE` chooses the save mode:

| Command | Port | Writes | Save folder |
|---|---|---|---|
| `npm run start:public` | 4173 | rejected | `server/presets/` |
| `npm run start:workshop` | 4174 | allowed | `server/data/` |

The same thing without the npm shortcuts:

```bash
NODE_ENV=production EVOLV_WRITABLE=0 PORT=4173 node server/index.mjs
NODE_ENV=production EVOLV_WRITABLE=1 PORT=4174 node server/index.mjs
```

Optional overrides: `HOST`, `PORT`, and `EVOLV_DATA_DIR` for the writable save folder.

The public site opens on the empty island map, with land/water food regen 0.5 and lifespan 10000. Reset populates the current map with 180 creatures spread across land. Visitors can load **island**, **shattered lands**, **horse**, and **camel**. Camel is a land-only grazer evolved to keep a population on land at food regen 0.05. They cannot write or delete server saves. Anyone can download or upload maps, creatures, and full states as local files, and upload a PNG, JPEG, WebP, or SVG map that is converted to land and water.

Keep the workshop process private. The save API still has no accounts, so anyone who can reach a writable server can create or delete saves. On a real host, put the public process on the public domain and keep the workshop on localhost, a private hostname, or behind a password at the reverse proxy.

Preset maps are stored as gzipped binary. Rebuild them with `npm run pack-presets` if the local saves change.

## Controls

- **Scroll / drag** — zoom and pan the world
- **Click** — select a creature (Shift+click multi-select)
- **Relatedness** tab — PCA projection of brain genomes; box-select there
- **Play / Step / Reset** — run the discrete tick sim (starts paused)
- **Map display** — uncheck for headless burn (WASM ticks with no per-tick JS sync; much higher TPS)
- **Apply** (Generate world) — rebuild terrain + creatures from seed/sliders
- **Reset** — respawn 180 creatures spread across the current map; does not re-roll terrain
- **Map editor** — paint land/water/rock, brush add/erase life (Space-drag still pans)
- **Local files** — download or upload a map, creature, or full state on this computer
- **Upload map image** — crop a PNG, JPEG, WebP, or SVG map, choose a resolution up to 10000 on a side, set discernment for small islands, and turn it into land and water

## Simulation (short)

- Discrete ticks; creatures have a feed-forward net (**40 → 12 → 16**)
- Outputs cover move/turn/eat/gestate/spike plus **4 gated memory slots**
- Body traits (land/water affinity, O₂, HP, spike) share a **100-point gene pool**
- Mating is blocked past a max genetic distance; energy cost ramps inside that band
- Live ecology sliders (food regen, O₂ drain, impedance, lifespan) apply immediately without resetting

## Layout

```
src/               UI + sim client
src/wasm-pkg/      prebuilt WASM bindings
wasm/              Rust sim engine
server/index.mjs   save API; in production also serves dist/
server/presets/    read-only website saves
scripts/           preset packing
```
