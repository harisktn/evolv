# evolv

Browser artificial-life sim inspired by [evolv.io](https://evolv.io): neural-net creatures on a land/water/rock map, evolving through sexual reproduction with genetic distance barriers.

The sim runs in each visitor’s browser (Rust → WASM). Production is one Node process that serves the built site and a few read-only preset saves.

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

```bash
npm install
npm run build
npm start
```

`npm start` serves `dist/` and read-only presets from `server/presets/`. It listens on `0.0.0.0` and `PORT` (default 4173). Visitors can play the sim and load **island**, **shattered lands**, and **horse**. They cannot write or delete server saves.

The public site opens on the island map with horse creatures, land/water food regen 0.5, and lifespan 10000.

Preset maps are stored as gzipped binary. Rebuild them with `npm run pack-presets` if the local saves change.

## Controls

- **Scroll / drag** — zoom and pan the world
- **Click** — select a creature (Shift+click multi-select)
- **Relatedness** tab — PCA projection of brain genomes; box-select there
- **Play / Step / Reset** — run the discrete tick sim (starts paused)
- **Map display** — uncheck for headless burn (WASM ticks with no per-tick JS sync; much higher TPS)
- **Apply** (Generate world) — rebuild terrain + creatures from seed/sliders
- **Reset** — respawn creatures only; does not re-roll the map
- **Map editor** — paint land/water/rock, brush add/erase life (Space-drag still pans)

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
