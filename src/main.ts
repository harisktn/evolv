import "./style.css";
import { createInitialState, tileAt } from "./state/createWorld";
import { spawnCreatures } from "./state/spawnCreatures";
import { setWorldParam, worldParams } from "./state/worldParams";
import { GESTATION_DURATION, KIND_LAND, type State } from "./state/types";
import {
  createBinarySave,
  createSave,
  deleteSave,
  getSave,
  getSaveHealth,
  listSaves,
  type SaveMeta,
  type SaveType,
} from "./save/api";
import {
  deserializeCreatureSave,
  deserializeState,
  encodeBinaryMap,
  encodeBinaryState,
  serializeCreatureSave,
  type SavePayload,
} from "./save/serialize";
import {
  bytesBlob,
  downloadBlob,
  localSaveFilename,
  readLocalSaveFile,
} from "./save/localFiles";
import {
  decodePngMapFile,
  isImageMapFile,
  worldFromRgba,
} from "./save/pngMap";
import { openPngMapCropDialog } from "./save/pngMapCrop";
import {
  effectiveStat,
  maxHealthCapacity,
  maxOxygenCapacity,
} from "./sim/bodyGenes";
import { gestationProgress } from "./sim/reproduce";
import {
  clampCamera,
  fitCamera,
  minScale,
  screenToTile,
  screenToWorld,
  zoomAt,
  type Camera,
} from "./render/camera";
import {
  computeViewportRect,
  drawWorld,
  invalidateMapAtlas,
  type HoverTile,
  type ViewportRect,
} from "./render/drawWorld";
import { foodPercent, tick } from "./sim/tick";
import {
  burnWasmTicks,
  ensureWasm,
  flushWasmToState,
  invalidateWasmSim,
  isWasmMirrorStale,
  peekWasm,
  refreshGenesWasm,
  syncWasmToState,
  tickWasmBatch,
  type PackedGeneRefresh,
} from "./sim/wasmBridge";
import { simWorker } from "./sim/simWorkerClient";
import { paintTerrain } from "./sim/paintMap";
import {
  paintAddCreatures,
  paintEraseCreatures,
  saveCreatureTemplate,
  type SavedCreatureTemplate,
} from "./sim/paintCreatures";
import { pickCreatureAt } from "./sim/pickCreature";
import {
  meanNearestGeneticDistance,
  projectCreaturesByGenetics,
  type GenePoint,
} from "./sim/genetics";
import {
  drawRelatednessPlot,
  fitGeneCamera,
  genePointsExtent,
  idsInGeneScreenBox,
  pickGenePointAt,
  zoomGeneAt,
  type GeneCamera,
  type GeneSelectBox,
} from "./render/drawRelatedness";

const TPS_MIN = 1;
const TPS_MAX = 2000;
const TPS_DEFAULT = 12;
const RESET_CREATURE_COUNT = 180;
const SPEED_SLIDER_MAX = 1000;
/** Soft cap when map display is on (sync + draw each tick). */
const MAX_TICKS_PER_FRAME_DISPLAY = 250;
/** Time budget for headless WASM burn per animation frame. */
const BURN_BUDGET_MS = 12;
const CLICK_DRAG_THRESHOLD_PX = 5;

type ViewTab = "world" | "genes";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("#app missing");

app.innerHTML = `
  <section class="stage">
    <header>
      <div class="title-row">
        <h1>evoil</h1>
        <div class="tabs" role="tablist">
          <button type="button" class="tab active" data-tab="world" role="tab">World</button>
          <button type="button" class="tab" data-tab="genes" role="tab">Relatedness</button>
  </div>
  </div>
      <p id="view-hint">Scroll zoom, drag pan. Click a creature to inspect. Sim starts paused.</p>
    </header>
    <div class="canvas-wrap" id="world-wrap">
      <canvas id="world"></canvas>
  </div>
    <div class="canvas-wrap hidden" id="gene-wrap">
      <canvas id="gene-plot"></canvas>
  </div>
</section>
  <aside class="panel">
    <details class="panel-section" open>
      <summary>Run</summary>
      <div class="section-body">
        <div class="controls">
          <button type="button" class="primary" id="toggle-run">Play</button>
          <button type="button" id="step">Step</button>
          <button type="button" id="reset">Reset</button>
          <button type="button" id="refresh-genes">Refresh genes</button>
        </div>
        <label class="field">
          <span class="field-label">Target TPS <strong id="speed-value">12</strong></span>
          <input id="sim-speed" type="range" min="0" max="1000" step="1" value="360" />
        </label>
        <label class="field checkbox-field">
          <span class="field-label">Map display <span class="hint-inline">(off = max burn TPS)</span></span>
          <input id="map-display" type="checkbox" checked />
        </label>
        <dl class="stat-grid compact">
          <dt>tick</dt><dd id="stat-tick">0</dd>
          <dt>alive</dt><dd id="stat-alive">0</dd>
          <dt>running</dt><dd id="stat-running">no</dd>
          <dt>target</dt><dd id="stat-speed">12</dd>
          <dt>actual</dt><dd id="stat-actual-tps">0</dd>
          <dt>zoom</dt><dd id="stat-zoom">—</dd>
          <dt>NN dist</dt><dd id="gene-nn">—</dd>
        </dl>
      </div>
    </details>

    <details class="panel-section" open>
      <summary>Inspect</summary>
      <div class="section-body">
        <div class="inspect-block" id="creature-stats">
          <h3>Identity</h3>
          <dl class="stat-grid">
            <dt>id</dt><dd id="cre-id">—</dd>
            <dt>status</dt><dd id="cre-status">—</dd>
            <dt>pos</dt><dd id="cre-pos">—</dd>
            <dt>heading</dt><dd id="cre-heading">—</dd>
            <dt>color</dt><dd id="cre-color">—</dd>
          </dl>
          <h3>Vitals</h3>
          <dl class="stat-grid">
            <dt>energy</dt><dd id="cre-energy">—</dd>
            <dt>health</dt><dd id="cre-health">—</dd>
            <dt>oxygen</dt><dd id="cre-oxygen">—</dd>
            <dt>age</dt><dd id="cre-age">—</dd>
            <dt>pregnancy</dt><dd id="cre-pregnancy">—</dd>
            <dt>memory</dt><dd id="cre-memory">—</dd>
          </dl>
          <h3>Body genes</h3>
          <dl class="stat-grid">
            <dt>land</dt><dd id="cre-land">—</dd>
            <dt>water</dt><dd id="cre-water">—</dd>
            <dt>O₂</dt><dd id="cre-o2gene">—</dd>
            <dt>HP</dt><dd id="cre-hpgene">—</dd>
            <dt>spike</dt><dd id="cre-spikegene">—</dd>
          </dl>
          <h3>Outputs</h3>
          <dl class="stat-grid">
            <dt>speed</dt><dd id="cre-speed">—</dd>
            <dt>turn</dt><dd id="cre-turn">—</dd>
            <dt>eat</dt><dd id="cre-eat">—</dd>
            <dt>gestate</dt><dd id="cre-gestate">—</dd>
            <dt>spike</dt><dd id="cre-spike">—</dd>
          </dl>
        </div>
        <div class="inspect-block" id="hover-stats">
          <h3>Tile under cursor</h3>
          <dl class="stat-grid">
            <dt>pos</dt><dd id="hover-pos">—</dd>
            <dt>kind</dt><dd id="hover-kind">—</dd>
            <dt>food</dt><dd id="hover-food">—</dd>
          </dl>
        </div>
        <p class="hint">Shift+click multi-select. Box-select on Relatedness.</p>
      </div>
    </details>

    <details class="panel-section">
      <summary>Generate world</summary>
      <div class="section-body">
        <p class="hint">Apply rebuilds terrain + creatures. Reset only respawns creatures.</p>
        <h3>Terrain</h3>
        <label class="field">
          <span class="field-label">Map size <strong id="map-size-value">100</strong></span>
          <input id="map-size" type="range" min="25" max="10000" step="25" value="100" />
        </label>
        <label class="field">
          <span class="field-label">Noise size <strong id="noise-size-value">3.2</strong></span>
          <input id="noise-size" type="range" min="1" max="12" step="0.1" value="3.2" />
        </label>
        <label class="field">
          <span class="field-label">Water level <strong id="water-level-value">0.38</strong></span>
          <input id="water-level" type="range" min="0.1" max="0.6" step="0.01" value="0.38" />
        </label>
        <label class="field">
          <span class="field-label">Rock level <strong id="rock-level-value">0.72</strong></span>
          <input id="rock-level" type="range" min="0.45" max="0.95" step="0.01" value="0.72" />
        </label>
        <label class="field">
          <span class="field-label">Octaves <strong id="octaves-value">4</strong></span>
          <input id="octaves" type="range" min="1" max="6" step="1" value="4" />
        </label>
        <label class="field">
          <span class="field-label">Start food <strong id="food-rich-value">1</strong></span>
          <input id="food-rich" type="range" min="0" max="2" step="0.05" value="1" />
        </label>
        <h3>Seed</h3>
        <div class="seed-row">
          <input id="world-seed" type="number" min="0" step="1" value="" placeholder="—" />
          <button type="button" id="random-seed">Random</button>
          <button type="button" id="apply-seed" class="primary">Apply</button>
  </div>
        <h3>Applied</h3>
        <dl class="stat-grid compact">
          <dt>map</dt><dd id="stat-map">—</dd>
          <dt>noise</dt><dd id="stat-noise">—</dd>
          <dt>water/rock</dt><dd id="stat-levels">—</dd>
          <dt>octaves</dt><dd id="stat-octaves">—</dd>
          <dt>seed</dt><dd id="stat-seed">—</dd>
        </dl>
  </div>
    </details>

    <details class="panel-section">
      <summary>Live ecology</summary>
      <div class="section-body">
        <p class="hint">1 = baseline. Changes apply immediately; does not reset the run.</p>
        <label class="field">
          <span class="field-label">Land food regen <strong id="land-regen-value">1</strong></span>
          <input id="land-regen" type="range" min="0" max="4" step="0.05" value="1" />
        </label>
        <label class="field">
          <span class="field-label">Water food regen <strong id="water-regen-value">1</strong></span>
          <input id="water-regen" type="range" min="0" max="4" step="0.05" value="1" />
        </label>
        <label class="field">
          <span class="field-label">Water O₂ drain <strong id="water-o2-value">1</strong></span>
          <input id="water-o2" type="range" min="0" max="4" step="0.05" value="1" />
        </label>
        <label class="field">
          <span class="field-label">Land impedance <strong id="land-imped-value">1</strong></span>
          <input id="land-imped" type="range" min="0.1" max="4" step="0.05" value="1" />
        </label>
        <label class="field">
          <span class="field-label">Water impedance <strong id="water-imped-value">1</strong></span>
          <input id="water-imped" type="range" min="0.1" max="4" step="0.05" value="1" />
        </label>
        <label class="field">
          <span class="field-label">Lifespan <strong id="lifespan-value">off</strong></span>
          <input id="lifespan" type="range" min="0" max="1000" step="1" value="0" />
        </label>
      </div>
    </details>

    <details class="panel-section">
      <summary>Mating</summary>
      <div class="section-body">
        <p class="hint">Past max distance: no mate. Cost ramps from free band → max multiplier.</p>
        <label class="field">
          <span class="field-label">Max mate distance <strong id="mate-dist-value">0.35</strong></span>
          <input id="mate-dist" type="range" min="0.05" max="1" step="0.01" value="0.35" />
        </label>
        <label class="field">
          <span class="field-label">Cost free band <strong id="mate-free-value">0.05</strong></span>
          <input id="mate-free" type="range" min="0" max="0.35" step="0.01" value="0.05" />
        </label>
        <label class="field">
          <span class="field-label">Cost at max <strong id="mate-cost-value">3</strong>×</span>
          <input id="mate-cost" type="range" min="1" max="5" step="0.1" value="3" />
        </label>
      </div>
    </details>

    <details class="panel-section">
      <summary>Map editor</summary>
      <div class="section-body">
        <p class="hint">Space-drag pans while editing.</p>
        <div class="controls">
          <button type="button" id="toggle-edit">Edit map</button>
        </div>
        <h3>Paint</h3>
        <div class="tool-row" id="paint-tools">
          <button type="button" class="active" data-tool="land" disabled>Land</button>
          <button type="button" data-tool="water" disabled>Water</button>
          <button type="button" data-tool="rock" disabled>Rock</button>
          <button type="button" data-tool="add" disabled>Add life</button>
          <button type="button" data-tool="erase" disabled>Erase life</button>
        </div>
        <label class="field">
          <span class="field-label">Brush size <strong id="brush-size-value">2</strong></span>
          <input id="brush-size" type="range" min="0.5" max="12" step="0.5" value="2" disabled />
        </label>
        <h3>Add-life source</h3>
        <div class="tool-row" id="add-source-tools">
          <button type="button" class="active" data-source="random" disabled>Random</button>
          <button type="button" data-source="saved" disabled>Saved</button>
        </div>
        <div class="controls">
          <button type="button" id="save-creature" disabled>Save selected</button>
          <button type="button" id="clear-saved" disabled>Clear saved</button>
        </div>
        <p class="hint" id="saved-creature-label">Saved: none</p>
      </div>
    </details>

    <details class="panel-section">
      <summary>Saves</summary>
      <div class="section-body">
        <p class="hint" id="save-hint">Shared JSON files on the server. No accounts yet.</p>
        <div id="save-create">
        <h3>Create</h3>
        <label class="field">
          <span class="field-label">Name</span>
          <input id="save-name" type="text" maxlength="120" placeholder="my save" />
        </label>
        <div class="controls">
          <button type="button" id="save-map-btn">Map</button>
          <button type="button" id="save-creature-btn">Creature</button>
          <button type="button" id="save-state-btn">Full state</button>
        </div>
        </div>
        <h3>Browse</h3>
        <div class="seed-row">
          <select id="save-type-filter">
            <option value="all">All</option>
            <option value="map">Maps</option>
            <option value="creature">Creatures</option>
            <option value="state">States</option>
          </select>
          <button type="button" id="refresh-saves-btn">Refresh</button>
        </div>
        <ul class="save-list" id="save-list"></ul>
        <h3>Local files</h3>
        <p class="hint">Download or upload maps, creatures, and full states on this computer. Nothing is sent to the server.</p>
        <div class="controls">
          <button type="button" id="download-map-btn">Download map</button>
          <button type="button" id="download-creature-btn">Download creature</button>
          <button type="button" id="download-state-btn">Download state</button>
        </div>
        <div class="controls">
          <button type="button" id="upload-save-btn">Upload file</button>
          <button type="button" id="upload-png-map-btn">Upload map image</button>
          <input id="upload-save-input" type="file" accept=".json,.gz,.bin.gz,application/json,application/gzip,.png,image/png,.jpg,.jpeg,.webp,image/jpeg,image/webp,.svg,image/svg+xml" hidden />
          <input id="upload-png-map-input" type="file" accept=".png,image/png,.jpg,.jpeg,image/jpeg,.webp,image/webp,.svg,image/svg+xml" hidden />
        </div>
        <p class="hint">A PNG, JPEG, WebP, or SVG world map becomes land and water from its coastlines and colors. You can crop it, choose the resolution, and set discernment for small islands.</p>
        <p class="hint" id="save-status">—</p>
      </div>
    </details>
  </aside>
`;

const worldWrap = document.querySelector<HTMLDivElement>("#world-wrap")!;
const geneWrap = document.querySelector<HTMLDivElement>("#gene-wrap")!;
const canvas = document.querySelector<HTMLCanvasElement>("#world")!;
const ctx = canvas.getContext("2d")!;
const genePlot = document.querySelector<HTMLCanvasElement>("#gene-plot")!;
const geneCtx = genePlot.getContext("2d")!;
const viewHint = document.querySelector<HTMLElement>("#view-hint")!;
const tabButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>(".tab"),
);

const statTick = document.querySelector<HTMLElement>("#stat-tick")!;
const statAlive = document.querySelector<HTMLElement>("#stat-alive")!;
const statSeed = document.querySelector<HTMLElement>("#stat-seed")!;
const statRunning = document.querySelector<HTMLElement>("#stat-running")!;
const statSpeed = document.querySelector<HTMLElement>("#stat-speed")!;
const statActualTps = document.querySelector<HTMLElement>("#stat-actual-tps")!;
const statZoom = document.querySelector<HTMLElement>("#stat-zoom")!;
const speedSlider = document.querySelector<HTMLInputElement>("#sim-speed")!;
const speedValue = document.querySelector<HTMLElement>("#speed-value")!;
const mapDisplayToggle = document.querySelector<HTMLInputElement>("#map-display")!;
const worldSeedInput = document.querySelector<HTMLInputElement>("#world-seed")!;
const randomSeedBtn = document.querySelector<HTMLButtonElement>("#random-seed")!;
const applySeedBtn = document.querySelector<HTMLButtonElement>("#apply-seed")!;
const mapSizeSlider = document.querySelector<HTMLInputElement>("#map-size")!;
const mapSizeValue = document.querySelector<HTMLElement>("#map-size-value")!;
const noiseSizeSlider = document.querySelector<HTMLInputElement>("#noise-size")!;
const noiseSizeValue = document.querySelector<HTMLElement>("#noise-size-value")!;
const waterLevelSlider = document.querySelector<HTMLInputElement>("#water-level")!;
const waterLevelValue = document.querySelector<HTMLElement>("#water-level-value")!;
const rockLevelSlider = document.querySelector<HTMLInputElement>("#rock-level")!;
const rockLevelValue = document.querySelector<HTMLElement>("#rock-level-value")!;
const octavesSlider = document.querySelector<HTMLInputElement>("#octaves")!;
const octavesValue = document.querySelector<HTMLElement>("#octaves-value")!;
const foodRichSlider = document.querySelector<HTMLInputElement>("#food-rich")!;
const foodRichValue = document.querySelector<HTMLElement>("#food-rich-value")!;
const landRegenSlider = document.querySelector<HTMLInputElement>("#land-regen")!;
const landRegenValue = document.querySelector<HTMLElement>("#land-regen-value")!;
const waterRegenSlider = document.querySelector<HTMLInputElement>("#water-regen")!;
const waterRegenValue = document.querySelector<HTMLElement>("#water-regen-value")!;
const waterO2Slider = document.querySelector<HTMLInputElement>("#water-o2")!;
const waterO2Value = document.querySelector<HTMLElement>("#water-o2-value")!;
const landImpedSlider = document.querySelector<HTMLInputElement>("#land-imped")!;
const landImpedValue = document.querySelector<HTMLElement>("#land-imped-value")!;
const waterImpedSlider = document.querySelector<HTMLInputElement>("#water-imped")!;
const waterImpedValue = document.querySelector<HTMLElement>("#water-imped-value")!;
const lifespanSlider = document.querySelector<HTMLInputElement>("#lifespan")!;
const lifespanValue = document.querySelector<HTMLElement>("#lifespan-value")!;
const mateDistSlider = document.querySelector<HTMLInputElement>("#mate-dist")!;
const mateDistValue = document.querySelector<HTMLElement>("#mate-dist-value")!;
const mateFreeSlider = document.querySelector<HTMLInputElement>("#mate-free")!;
const mateFreeValue = document.querySelector<HTMLElement>("#mate-free-value")!;
const mateCostSlider = document.querySelector<HTMLInputElement>("#mate-cost")!;
const mateCostValue = document.querySelector<HTMLElement>("#mate-cost-value")!;
const statMap = document.querySelector<HTMLElement>("#stat-map")!;
const statNoise = document.querySelector<HTMLElement>("#stat-noise")!;
const statLevels = document.querySelector<HTMLElement>("#stat-levels")!;
const statOctaves = document.querySelector<HTMLElement>("#stat-octaves")!;
const hoverPos = document.querySelector<HTMLElement>("#hover-pos")!;
const hoverKind = document.querySelector<HTMLElement>("#hover-kind")!;
const hoverFood = document.querySelector<HTMLElement>("#hover-food")!;
const creId = document.querySelector<HTMLElement>("#cre-id")!;
const creStatus = document.querySelector<HTMLElement>("#cre-status")!;
const crePos = document.querySelector<HTMLElement>("#cre-pos")!;
const creHeading = document.querySelector<HTMLElement>("#cre-heading")!;
const creEnergy = document.querySelector<HTMLElement>("#cre-energy")!;
const creHealth = document.querySelector<HTMLElement>("#cre-health")!;
const creOxygen = document.querySelector<HTMLElement>("#cre-oxygen")!;
const creAge = document.querySelector<HTMLElement>("#cre-age")!;
const creLand = document.querySelector<HTMLElement>("#cre-land")!;
const creWater = document.querySelector<HTMLElement>("#cre-water")!;
const creO2Gene = document.querySelector<HTMLElement>("#cre-o2gene")!;
const creHpGene = document.querySelector<HTMLElement>("#cre-hpgene")!;
const creSpikeGene = document.querySelector<HTMLElement>("#cre-spikegene")!;
const creSpeed = document.querySelector<HTMLElement>("#cre-speed")!;
const creTurn = document.querySelector<HTMLElement>("#cre-turn")!;
const creEat = document.querySelector<HTMLElement>("#cre-eat")!;
const creGestate = document.querySelector<HTMLElement>("#cre-gestate")!;
const creSpike = document.querySelector<HTMLElement>("#cre-spike")!;
const creColor = document.querySelector<HTMLElement>("#cre-color")!;
const crePregnancy = document.querySelector<HTMLElement>("#cre-pregnancy")!;
const creMemory = document.querySelector<HTMLElement>("#cre-memory")!;
const geneNn = document.querySelector<HTMLElement>("#gene-nn")!;
const toggleRunBtn = document.querySelector<HTMLButtonElement>("#toggle-run")!;
const stepBtn = document.querySelector<HTMLButtonElement>("#step")!;
const resetBtn = document.querySelector<HTMLButtonElement>("#reset")!;
const refreshGenesBtn = document.querySelector<HTMLButtonElement>("#refresh-genes")!;
const toggleEditBtn = document.querySelector<HTMLButtonElement>("#toggle-edit")!;
const paintToolButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>("#paint-tools button"),
);
const addSourceButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>("#add-source-tools button"),
);
const saveCreatureBtn = document.querySelector<HTMLButtonElement>("#save-creature")!;
const clearSavedBtn = document.querySelector<HTMLButtonElement>("#clear-saved")!;
const savedCreatureLabel = document.querySelector<HTMLElement>("#saved-creature-label")!;
const brushSizeSlider = document.querySelector<HTMLInputElement>("#brush-size")!;
const brushSizeValue = document.querySelector<HTMLElement>("#brush-size-value")!;
const saveNameInput = document.querySelector<HTMLInputElement>("#save-name")!;
const saveMapBtn = document.querySelector<HTMLButtonElement>("#save-map-btn")!;
const saveCreatureServerBtn =
  document.querySelector<HTMLButtonElement>("#save-creature-btn")!;
const saveStateBtn = document.querySelector<HTMLButtonElement>("#save-state-btn")!;
const saveTypeFilter = document.querySelector<HTMLSelectElement>("#save-type-filter")!;
const refreshSavesBtn =
  document.querySelector<HTMLButtonElement>("#refresh-saves-btn")!;
const saveListEl = document.querySelector<HTMLUListElement>("#save-list")!;
const saveStatusEl = document.querySelector<HTMLElement>("#save-status")!;
const saveHintEl = document.querySelector<HTMLElement>("#save-hint")!;
const saveCreateEl = document.querySelector<HTMLElement>("#save-create")!;
const downloadMapBtn = document.querySelector<HTMLButtonElement>("#download-map-btn")!;
const downloadCreatureBtn =
  document.querySelector<HTMLButtonElement>("#download-creature-btn")!;
const downloadStateBtn =
  document.querySelector<HTMLButtonElement>("#download-state-btn")!;
const uploadSaveBtn = document.querySelector<HTMLButtonElement>("#upload-save-btn")!;
const uploadSaveInput = document.querySelector<HTMLInputElement>("#upload-save-input")!;
const uploadPngMapBtn =
  document.querySelector<HTMLButtonElement>("#upload-png-map-btn")!;
const uploadPngMapInput =
  document.querySelector<HTMLInputElement>("#upload-png-map-input")!;
let savesWritable = true;

type EditTool = "land" | "water" | "rock" | "add" | "erase";
type AddSource = "random" | "saved";

let worldSeed = 1;
let mapSize = 100;
let noiseScale = 3.2;
let waterLevel = 0.38;
let rockLevel = 0.72;
let octaves = 4;
let foodRichness = 1;
function emptyBootState(): State {
  return {
    tick: 0,
    world: {
      width: 1,
      height: 1,
      tileSize: 1,
      kinds: new Uint8Array([1]),
      foods: new Float32Array([0]),
    },
    creatures: [],
    nextCreatureId: 1,
  };
}

let state: State = emptyBootState();
let bootReady = false;
let worldSeedKnown = false;
let activeTab: ViewTab = "world";
let hoverTile: HoverTile | null = null;
let hoverCreatureId: number | null = null;
let selectedCreatureIds = new Set<number>();
let running = false;
let targetTps = TPS_DEFAULT;
let mapDisplayEnabled = true;
let accMs = 0;
let measuredTps = 0;
let measureTickCount = 0;
let measureWindowStartMs = performance.now();
const MEASURE_WINDOW_MS = 500;
let lastFrameMs = performance.now();

let viewW = 1;
let viewH = 1;
let dpr = 1;
let camera: Camera = fitCamera(1, 1, state.world.width, state.world.height);

let geneViewW = 1;
let geneViewH = 1;
let geneDpr = 1;
let geneCamera: GeneCamera = fitGeneCamera(1, 1);

let dragging = false;
let dragDistance = 0;
let lastPointerX = 0;
let lastPointerY = 0;
let geneDragging = false;
let geneBoxSelecting = false;
let geneSelectBox: GeneSelectBox | null = null;
let geneDragDistance = 0;
let geneLastX = 0;
let geneLastY = 0;
let geneShiftOnDown = false;

let mapEditing = false;
let editTool: EditTool = "land";
let addSource: AddSource = "random";
let savedCreature: SavedCreatureTemplate | null = null;
let brushRadius = 2;
const paintRng = () => Math.random();
let painting = false;
let spaceHeld = false;
let brushWorld: { x: number; y: number } | null = null;

let genePoints: GenePoint[] = [];
let geneSnapshotTick: number | null = null;

const LIFESPAN_SLIDER_MAX = 1000;
const LIFESPAN_MIN = 50;
const LIFESPAN_MAX = 1_000_000;

/** Slider 0 = unlimited; 1–1000 maps exponentially onto [LIFESPAN_MIN, LIFESPAN_MAX] ticks. */
function sliderToLifespan(sliderValue: number): number {
  const t = Math.min(LIFESPAN_SLIDER_MAX, Math.max(0, sliderValue));
  if (t <= 0) return 0;
  const u = (t - 1) / (LIFESPAN_SLIDER_MAX - 1);
  return Math.round(LIFESPAN_MIN * (LIFESPAN_MAX / LIFESPAN_MIN) ** u);
}

function lifespanToSlider(lifespan: number): number {
  if (!Number.isFinite(lifespan) || lifespan <= 0) return 0;
  const clamped = Math.min(LIFESPAN_MAX, Math.max(LIFESPAN_MIN, lifespan));
  const u = Math.log(clamped / LIFESPAN_MIN) / Math.log(LIFESPAN_MAX / LIFESPAN_MIN);
  return 1 + Math.round(u * (LIFESPAN_SLIDER_MAX - 1));
}

function formatLifespan(lifespan: number): string {
  if (!Number.isFinite(lifespan) || lifespan <= 0) return "off";
  return `${Math.round(lifespan).toLocaleString()} ticks`;
}

function formatAge(age: number): string {
  const n = Number.isFinite(age) ? Math.max(0, Math.round(age)) : 0;
  return `${n.toLocaleString()} ticks`;
}

/** Log-scale slider → target ticks/sec in [TPS_MIN, TPS_MAX]. */
function sliderToTps(sliderValue: number): number {
  const t = Math.min(1, Math.max(0, sliderValue / SPEED_SLIDER_MAX));
  const tps = TPS_MIN * (TPS_MAX / TPS_MIN) ** t;
  return Math.max(TPS_MIN, Math.min(TPS_MAX, Math.round(tps)));
}

function tpsToSlider(tps: number): number {
  const clamped = Math.min(TPS_MAX, Math.max(TPS_MIN, tps));
  const t = Math.log(clamped / TPS_MIN) / Math.log(TPS_MAX / TPS_MIN);
  return Math.round(t * SPEED_SLIDER_MAX);
}

function formatTps(tps: number): string {
  return String(tps);
}

function syncSpeedFromSlider(): void {
  targetTps = sliderToTps(Number(speedSlider.value));
  const label = formatTps(targetTps);
  speedValue.textContent = label;
  statSpeed.textContent = label;
  pushWorkerConfig();
}

function readSeedInput(): number {
  const raw = worldSeedInput.value.trim();
  if (raw === "") return worldSeed;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return worldSeed;
  return Math.floor(n);
}

function syncGenSliders(): void {
  mapSize = Number(mapSizeSlider.value);
  noiseScale = Number(noiseSizeSlider.value);
  waterLevel = Number(waterLevelSlider.value);
  rockLevel = Number(rockLevelSlider.value);
  octaves = Number(octavesSlider.value);
  foodRichness = Number(foodRichSlider.value);
  mapSizeValue.textContent = String(mapSize);
  noiseSizeValue.textContent = noiseScale.toFixed(1);
  waterLevelValue.textContent = waterLevel.toFixed(2);
  rockLevelValue.textContent = rockLevel.toFixed(2);
  octavesValue.textContent = String(octaves);
  foodRichValue.textContent = formatParam(foodRichness);
}

function updateGenStats(): void {
  statMap.textContent = `${state.world.width}×${state.world.height}`;
  statNoise.textContent = noiseScale.toFixed(1);
  statLevels.textContent = `${waterLevel.toFixed(2)} / ${rockLevel.toFixed(2)}`;
  statOctaves.textContent = String(octaves);
}

let genRequestSeq = 0;

/** Regenerate terrain from seed / map / noise, then spawn creatures. */
async function applyWorldGen(seed = readSeedInput()): Promise<void> {
  syncGenSliders();
  worldSeed = seed >>> 0;
  worldSeedInput.value = String(worldSeed);
  const seq = ++genRequestSeq;

  running = false;
  accMs = 0;
  pushWorkerConfig();

  if (simWorker.available) {
    applySeedBtn.disabled = true;
    applySeedBtn.textContent = "Generating…";
    try {
      const world = await simWorker.generateWorld({
        width: mapSize,
        height: mapSize,
        tileSize: 1,
        seed: worldSeed,
        noiseScale,
        waterLevel,
        rockLevel,
        octaves,
        foodRichness,
        params: worldParams,
      });
      if (!world || seq !== genRequestSeq) return;
      const { creatures, nextCreatureId } = spawnCreatures(
        world,
        undefined,
        (worldSeed + 1) >>> 0,
      );
      state = { tick: 0, world, creatures, nextCreatureId };
      invalidateWasmSim();
      simWorker.loadCreaturesOnly(state);
      pushWorkerConfig();
      if (isDisplaySyncActive()) simWorker.requestFrame(currentViewport());
    } finally {
      if (seq === genRequestSeq) {
        applySeedBtn.disabled = false;
        applySeedBtn.textContent = "Apply";
      }
    }
  } else {
    state = createInitialState({
      seed: worldSeed,
      size: mapSize,
      noiseScale,
      waterLevel,
      rockLevel,
      octaves,
      foodRichness,
    });
    invalidateSim();
    pushWorkerConfig();
  }

  invalidateMapAtlas();
  selectedCreatureIds = new Set();
  hoverCreatureId = null;
  hoverTile = null;
  resetCameraFit();
  resetGeneCameraFit();
  clearGenePoints();
  worldSeedKnown = true;
  statSeed.textContent = String(worldSeed);
  updateGenStats();
}

function worldHasLand(world: State["world"]): boolean {
  for (let i = 0; i < world.kinds.length; i++) {
    if (world.kinds[i] === KIND_LAND) return true;
  }
  return false;
}

/** Keep the current map; respawn 180 spread-out creatures and reset tick. */
function resetCreatures(): void {
  if (!bootReady) return;
  const { creatures, nextCreatureId } = spawnCreatures(
    state.world,
    RESET_CREATURE_COUNT,
    (worldSeed + 1) >>> 0,
    1,
    null,
    worldHasLand(state.world),
    true,
  );
  state = {
    ...state,
    tick: 0,
    creatures,
    nextCreatureId,
  };
  running = false;
  accMs = 0;
  invalidateWasmSim();
  if (!simWorker.loadCreaturesOnly(state)) {
    simWorker.invalidate();
  }
  pushWorkerConfig();
  selectedCreatureIds = new Set();
  hoverCreatureId = null;
  clearGenePoints();
}

function pruneSelection(): void {
  if (selectedCreatureIds.size === 0) return;
  const living = new Set(
    state.creatures.filter((c) => c.alive).map((c) => c.id),
  );
  for (const id of [...selectedCreatureIds]) {
    if (!living.has(id)) selectedCreatureIds.delete(id);
  }
}

function setSelection(ids: Iterable<number>, additive: boolean): void {
  if (!additive) selectedCreatureIds = new Set();
  for (const id of ids) selectedCreatureIds.add(id);
}

function toggleSelection(id: number): void {
  if (selectedCreatureIds.has(id)) selectedCreatureIds.delete(id);
  else selectedCreatureIds.add(id);
}

function syncCameraToView(): void {
  camera = clampCamera(
    camera,
    viewW,
    viewH,
    state.world.width,
    state.world.height,
  );
}

function resetCameraFit(): void {
  camera = fitCamera(viewW, viewH, state.world.width, state.world.height);
}

function resetGeneCameraFit(): void {
  geneCamera = fitGeneCamera(geneViewW, geneViewH);
}

function squareViewSize(wrap: HTMLElement): number {
  return Math.max(1, Math.floor(Math.min(wrap.clientWidth, wrap.clientHeight)));
}

function formatWorldZoom(scale: number): string {
  if (scale >= 1 && Math.abs(scale - Math.round(scale)) < 1e-6) {
    return `${Math.round(scale)} px/tile`;
  }
  if (scale >= 1) return `${scale.toFixed(2)} px/tile`;
  return `${scale.toFixed(3)} px/tile`;
}

function resizeWorldCanvas(): void {
  const size = squareViewSize(worldWrap);
  viewW = size;
  viewH = size;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(viewW * dpr);
  canvas.height = Math.floor(viewH * dpr);
  canvas.style.width = `${viewW}px`;
  canvas.style.height = `${viewH}px`;
  syncCameraToView();
}

function resizeGeneCanvas(): void {
  const size = squareViewSize(geneWrap);
  geneViewW = size;
  geneViewH = size;
  geneDpr = Math.min(window.devicePixelRatio || 1, 2);
  genePlot.width = Math.floor(geneViewW * geneDpr);
  genePlot.height = Math.floor(geneViewH * geneDpr);
  genePlot.style.width = `${geneViewW}px`;
  genePlot.style.height = `${geneViewH}px`;
}

function worldHintText(): string {
  if (mapEditing) {
    if (editTool === "add") {
      return addSource === "saved"
        ? "Add life (saved template). Space-drag pans."
        : "Add life (random genomes). Space-drag pans.";
    }
    if (editTool === "erase") return "Erase life under the brush. Space-drag pans.";
    return "Paint terrain. Space-drag pans. Scroll still zooms.";
  }
  return "Scroll zoom, drag pan. Click select, Shift+click multi-select. Selection syncs with Relatedness.";
}

function syncMapEditorUi(): void {
  toggleEditBtn.textContent = mapEditing ? "Editing…" : "Edit map";
  toggleEditBtn.classList.toggle("primary", mapEditing);
  canvas.classList.toggle("editing", mapEditing);
  brushSizeSlider.disabled = !mapEditing;
  for (const btn of paintToolButtons) {
    btn.disabled = !mapEditing;
    btn.classList.toggle("active", btn.dataset.tool === editTool);
  }
  const creatureAdd = mapEditing && editTool === "add";
  for (const btn of addSourceButtons) {
    btn.disabled = !creatureAdd;
    btn.classList.toggle("active", btn.dataset.source === addSource);
  }
  saveCreatureBtn.disabled = selectedCreatureIds.size === 0;
  clearSavedBtn.disabled = savedCreature == null;
  savedCreatureLabel.textContent = savedCreature
    ? `Saved: #${savedCreature.sourceId} (in memory)`
    : "Saved: none";
  if (activeTab === "world") viewHint.textContent = worldHintText();
  if (!mapEditing) {
    painting = false;
    brushWorld = null;
  }
}

function setActiveTab(tab: ViewTab): void {
  activeTab = tab;
  for (const btn of tabButtons) {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  }
  worldWrap.classList.toggle("hidden", tab !== "world");
  geneWrap.classList.toggle("hidden", tab !== "genes");

  if (tab === "world") {
    viewHint.textContent = worldHintText();
    resizeWorldCanvas();
    pushWorkerConfig();
    if (simWorker.available && mapDisplayEnabled) {
      simWorker.requestFrame(currentViewport());
    }
  } else {
    pushWorkerConfig();
    viewHint.textContent =
      "Relatedness: drag a box to multi-select (shows on World). Shift+click adds. Space-drag pans. Refresh genes to update.";
    resizeGeneCanvas();
    if (genePoints.length > 0) {
      geneCamera = fitGeneCamera(
        geneViewW,
        geneViewH,
        genePointsExtent(genePoints),
      );
    } else if (geneCamera.scale <= 1) {
      resetGeneCameraFit();
    }
  }
}

function clearCreatureStats(): void {
  creId.textContent = "—";
  creStatus.textContent = "—";
  crePos.textContent = "—";
  creHeading.textContent = "—";
  creEnergy.textContent = "—";
  creHealth.textContent = "—";
  creOxygen.textContent = "—";
  creAge.textContent = "—";
  creLand.textContent = "—";
  creWater.textContent = "—";
  creO2Gene.textContent = "—";
  creHpGene.textContent = "—";
  creSpikeGene.textContent = "—";
  creSpeed.textContent = "—";
  creTurn.textContent = "—";
  creEat.textContent = "—";
  creGestate.textContent = "—";
  creSpike.textContent = "—";
  creColor.textContent = "—";
  crePregnancy.textContent = "—";
  creMemory.textContent = "—";
}

function formatBodyStat(points: number): string {
  return `${points.toFixed(1)} → ${effectiveStat(points).toFixed(0)}`;
}

function updateCreatureStats(): void {
  pruneSelection();
  const focusId =
    hoverCreatureId ??
    (selectedCreatureIds.size > 0 ? [...selectedCreatureIds][0]! : null);
  if (focusId == null) {
    clearCreatureStats();
    return;
  }
  const creature = state.creatures.find((c) => c.id === focusId);
  if (!creature) {
    selectedCreatureIds.delete(focusId);
    clearCreatureStats();
    return;
  }

  creId.textContent =
    selectedCreatureIds.size > 1
      ? `${creature.id} (+${selectedCreatureIds.size - 1})`
      : String(creature.id);
  creStatus.textContent =
    selectedCreatureIds.size > 1
      ? `${selectedCreatureIds.size} selected`
      : creature.alive
        ? "alive"
        : "dead";
  crePos.textContent = `${creature.x.toFixed(2)}, ${creature.y.toFixed(2)}`;
  creHeading.textContent = `${((creature.heading * 180) / Math.PI).toFixed(1)}°`;
  const maxHp = maxHealthCapacity(creature.body);
  const maxO2 = maxOxygenCapacity(creature.body);
  creEnergy.textContent = creature.energy.toFixed(3);
  creHealth.textContent = `${creature.health.toFixed(3)} / ${maxHp.toFixed(2)}`;
  creOxygen.textContent = `${creature.oxygen.toFixed(3)} / ${maxO2.toFixed(2)}`;
  creAge.textContent = formatAge(creature.age);
  creLand.textContent = formatBodyStat(creature.body.landSpeed);
  creWater.textContent = formatBodyStat(creature.body.waterSpeed);
  creO2Gene.textContent = formatBodyStat(creature.body.oxygen);
  creHpGene.textContent = formatBodyStat(creature.body.maxHealth);
  creSpikeGene.textContent = formatBodyStat(creature.body.spikeDamage);
  creSpeed.textContent = creature.lastSpeed.toFixed(3);
  creTurn.textContent = `${((creature.lastTurn * 180) / Math.PI).toFixed(1)}°`;
  creEat.textContent = creature.lastEat.toFixed(3);
  creGestate.textContent = creature.lastGestate.toFixed(3);
  creSpike.textContent = creature.lastSpike.toFixed(3);
  creColor.textContent = `${creature.colorR.toFixed(2)}, ${creature.colorG.toFixed(2)}, ${creature.colorB.toFixed(2)}`;
  if (creature.gestation < 0) {
    crePregnancy.textContent = "no";
  } else {
    const pct = (gestationProgress(creature) * 100).toFixed(0);
    crePregnancy.textContent = `${creature.gestation}/${GESTATION_DURATION} (${pct}%)`;
  }
  creMemory.textContent = Array.from(creature.memory)
    .map((v) => v.toFixed(2))
    .join(", ");
}

function updateTileStats(): void {
  if (!hoverTile || activeTab !== "world") {
    if (activeTab !== "world") {
      hoverPos.textContent = "—";
      hoverKind.textContent = "—";
      hoverFood.textContent = "—";
    }
    if (!hoverTile) {
      hoverPos.textContent = "—";
      hoverKind.textContent = "—";
      hoverFood.textContent = "—";
    }
    if (!hoverTile) return;
  }
  if (!hoverTile) return;
  const tile = tileAt(state.world, hoverTile.tx, hoverTile.ty);
  if (!tile) return;
  hoverPos.textContent = `${hoverTile.tx}, ${hoverTile.ty}`;
  hoverKind.textContent = tile.kind;
  hoverFood.textContent = `${tile.food.toFixed(3)} (${foodPercent(tile.food).toFixed(1)}%)`;
}

function applyGeneRefresh(result: PackedGeneRefresh): void {
  const points: GenePoint[] = new Array(result.count);
  for (let i = 0; i < result.count; i++) {
    points[i] = {
      id: result.ids[i]!,
      x: result.xy[i * 2]!,
      y: result.xy[i * 2 + 1]!,
    };
  }
  genePoints = points;
  geneSnapshotTick = result.tick;
  geneNn.textContent =
    result.nn == null
      ? "—"
      : `${result.nn.toFixed(3)} @ tick ${geneSnapshotTick}`;
  if (activeTab === "genes" || geneViewW > 1) {
    geneCamera = fitGeneCamera(
      geneViewW,
      geneViewH,
      genePointsExtent(genePoints),
    );
  }
}

function refreshGenePoints(): void {
  genePoints = projectCreaturesByGenetics(state.creatures);
  geneSnapshotTick = state.tick;
  const nn = meanNearestGeneticDistance(state.creatures);
  applyGeneRefresh({
    tick: state.tick,
    count: genePoints.length,
    ids: Uint32Array.from(genePoints.map((p) => p.id)),
    xy: Float64Array.from(genePoints.flatMap((p) => [p.x, p.y])),
    nn,
  });
}

function clearGenePoints(): void {
  genePoints = [];
  geneSnapshotTick = null;
  geneNn.textContent = "—";
}

function renderHud(opts: { fullInspect: boolean }): void {
  const wStats = simWorker.available ? simWorker.stats : null;
  const peek = wStats ? null : peekWasm();
  const tickVal = wStats?.tick ?? peek?.tick ?? state.tick;
  const aliveVal =
    wStats?.creatures ??
    peek?.creatures ??
    state.creatures.filter((c) => c.alive).length;
  const shownTps = wStats ? wStats.measuredTps : measuredTps;

  statTick.textContent = String(tickVal);
  statAlive.textContent = String(aliveVal);
  statSeed.textContent = worldSeedKnown ? String(worldSeed) : "—";
  updateGenStats();
  statRunning.textContent = running ? "yes" : "no";
  statSpeed.textContent = formatTps(targetTps);
  statActualTps.textContent = shownTps.toFixed(shownTps >= 100 ? 0 : 1);
  toggleRunBtn.textContent = running ? "Pause" : "Play";

  if (opts.fullInspect) {
    updateCreatureStats();
    updateTileStats();
  }
}

function render(): void {
  if (!bootReady) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#0d0f0b";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return;
  }
  if (activeTab === "world") {
    if (mapDisplayEnabled) {
      if (simWorker.available) {
        simWorker.consumeSnapshot(state);
      } else if (isWasmMirrorStale()) {
        state = syncWasmToState(state);
      }
      drawWorld(
        ctx,
        state,
        camera,
        viewW,
        viewH,
        dpr,
        mapEditing ? null : hoverTile,
        mapEditing ? null : hoverCreatureId,
        selectedCreatureIds,
        mapEditing && brushWorld
          ? { x: brushWorld.x, y: brushWorld.y, radius: brushRadius }
          : null,
      );
      statZoom.textContent = formatWorldZoom(camera.scale);
      renderHud({ fullInspect: true });
    } else {
      statZoom.textContent = "burn (display off)";
      renderHud({ fullInspect: false });
    }
  } else {
    if (!simWorker.available && isWasmMirrorStale()) {
      state = syncWasmToState(state);
    }
    drawRelatednessPlot(
      geneCtx,
      genePoints,
      geneCamera,
      selectedCreatureIds,
      hoverCreatureId,
      geneViewW,
      geneViewH,
      geneDpr,
      geneSelectBox,
    );
    statZoom.textContent = `${geneCamera.scale.toFixed(0)} px/gene-dist`;
    renderHud({ fullInspect: true });
  }
}

function noteTickCompleted(): void {
  measureTickCount += 1;
}

function updateMeasuredTps(now: number): void {
  const elapsed = now - measureWindowStartMs;
  if (elapsed < MEASURE_WINDOW_MS) return;
  measuredTps = (measureTickCount / elapsed) * 1000;
  measureTickCount = 0;
  measureWindowStartMs = now;
}

function stepOnce(): void {
  state = tick(state);
  noteTickCompleted();
}

function pointerOn(el: HTMLElement, event: { clientX: number; clientY: number }) {
  const rect = el.getBoundingClientRect();
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  };
}

function updateWorldHover(sx: number, sy: number): void {
  const world = screenToWorld(camera, sx, sy);
  brushWorld = mapEditing ? { x: world.x, y: world.y } : null;
  if (mapEditing) {
    hoverCreatureId = null;
  } else {
    const creature = pickCreatureAt(state.creatures, world.x, world.y);
    hoverCreatureId = creature?.id ?? null;
  }
  hoverTile = screenToTile(
    camera,
    sx,
    sy,
    state.world.width,
    state.world.height,
  );
}

function paintAtScreen(sx: number, sy: number): void {
  const world = screenToWorld(camera, sx, sy);
  brushWorld = { x: world.x, y: world.y };
  if (editTool === "land" || editTool === "water" || editTool === "rock") {
    paintTerrain(state.world, world.x, world.y, brushRadius, editTool);
    invalidateWasmSim();
    return;
  }
  if (editTool === "erase") {
    paintEraseCreatures(state.creatures, world.x, world.y, brushRadius);
    // Drop dead bodies so the list stays clean while painting.
    state.creatures = state.creatures.filter((c) => c.alive);
    pruneSelection();
    invalidateWasmSim();
    return;
  }
  if (editTool === "add") {
    const template =
      addSource === "saved" ? savedCreature : null;
    if (addSource === "saved" && !template) return;
    const nextId = { value: state.nextCreatureId };
    paintAddCreatures(
      state.world,
      state.creatures,
      world.x,
      world.y,
      brushRadius,
      nextId,
      paintRng,
      template,
    );
    state.nextCreatureId = nextId.value;
    invalidateWasmSim();
  }
}

function updateGeneHover(sx: number, sy: number): void {
  const hit = pickGenePointAt(genePoints, geneCamera, sx, sy);
  hoverCreatureId = hit?.id ?? null;
  hoverTile = null;
}

for (const btn of tabButtons) {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab as ViewTab;
    setActiveTab(tab);
  });
}

canvas.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 && event.button !== 1) return;
  const p = pointerOn(canvas, event);
  lastPointerX = p.x;
  lastPointerY = p.y;
  dragDistance = 0;
  canvas.setPointerCapture(event.pointerId);

  const wantPan =
    !mapEditing || spaceHeld || event.button === 1 || event.altKey;
  if (mapEditing && !wantPan && event.button === 0) {
    painting = true;
    if (simWorker.available && running) {
      simWorker.setConfig(false, targetTps, isDisplaySyncActive());
    }
    paintAtScreen(p.x, p.y);
    return;
  }

  dragging = true;
  canvas.classList.add("dragging");
});

canvas.addEventListener("pointerup", (event) => {
  const p = pointerOn(canvas, event);
  const wasClick = dragDistance < CLICK_DRAG_THRESHOLD_PX;
  const wasPainting = painting;
  painting = false;
  dragging = false;
  canvas.releasePointerCapture(event.pointerId);
  canvas.classList.remove("dragging");
  if (wasPainting) {
    invalidateSim();
  }
  updateWorldHover(p.x, p.y);
  if (!mapEditing && !wasPainting && wasClick) {
    if (hoverCreatureId == null) {
      if (!event.shiftKey) selectedCreatureIds = new Set();
    } else if (event.shiftKey) {
      toggleSelection(hoverCreatureId);
    } else {
      setSelection([hoverCreatureId], false);
    }
    syncMapEditorUi();
  }
});

canvas.addEventListener("pointercancel", () => {
  const wasPainting = painting;
  dragging = false;
  painting = false;
  canvas.classList.remove("dragging");
  if (wasPainting) invalidateSim();
});

canvas.addEventListener("pointermove", (event) => {
  const p = pointerOn(canvas, event);
  if (painting && mapEditing) {
    const dx = p.x - lastPointerX;
    const dy = p.y - lastPointerY;
    dragDistance += Math.hypot(dx, dy);
    lastPointerX = p.x;
    lastPointerY = p.y;
    paintAtScreen(p.x, p.y);
    return;
  }
  if (dragging) {
    const dx = p.x - lastPointerX;
    const dy = p.y - lastPointerY;
    dragDistance += Math.hypot(dx, dy);
    camera = clampCamera(
      {
        ...camera,
        offsetX: camera.offsetX + dx,
        offsetY: camera.offsetY + dy,
      },
      viewW,
      viewH,
      state.world.width,
      state.world.height,
    );
    lastPointerX = p.x;
    lastPointerY = p.y;
    if (simWorker.available && isDisplaySyncActive()) {
      simWorker.requestFrame(currentViewport());
    }
  }
  updateWorldHover(p.x, p.y);
});

canvas.addEventListener("pointerleave", () => {
  if (!dragging && !painting && activeTab === "world") {
    hoverTile = null;
    hoverCreatureId = null;
    if (!painting) brushWorld = null;
  }
});

canvas.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    const p = pointerOn(canvas, event);
    const direction: 1 | -1 = event.deltaY < 0 ? 1 : -1;
    camera = zoomAt(
      camera,
      p.x,
      p.y,
      direction,
      viewW,
      viewH,
      state.world.width,
      state.world.height,
    );
    updateWorldHover(p.x, p.y);
    if (simWorker.available && isDisplaySyncActive()) {
      simWorker.requestFrame(currentViewport());
    }
  },
  { passive: false },
);

genePlot.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 && event.button !== 1) return;
  const p = pointerOn(genePlot, event);
  geneLastX = p.x;
  geneLastY = p.y;
  geneDragDistance = 0;
  geneShiftOnDown = event.shiftKey;
  genePlot.setPointerCapture(event.pointerId);

  const wantPan = spaceHeld || event.button === 1 || event.altKey;
  if (wantPan) {
    geneDragging = true;
    genePlot.classList.add("dragging");
    return;
  }

  if (event.button === 0) {
    geneBoxSelecting = true;
    geneSelectBox = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
  }
});

genePlot.addEventListener("pointerup", (event) => {
  const p = pointerOn(genePlot, event);
  const wasClick = geneDragDistance < CLICK_DRAG_THRESHOLD_PX;
  const boxing = geneBoxSelecting;
  const box = geneSelectBox;
  geneDragging = false;
  geneBoxSelecting = false;
  geneSelectBox = null;
  genePlot.releasePointerCapture(event.pointerId);
  genePlot.classList.remove("dragging");
  updateGeneHover(p.x, p.y);

  if (boxing && box && !wasClick) {
    const ids = idsInGeneScreenBox(genePoints, geneCamera, {
      ...box,
      x1: p.x,
      y1: p.y,
    });
    if (geneShiftOnDown) setSelection(ids, true);
    else selectedCreatureIds = new Set(ids);
    syncMapEditorUi();
    return;
  }

  if (wasClick) {
    if (hoverCreatureId == null) {
      if (!event.shiftKey) selectedCreatureIds = new Set();
    } else if (event.shiftKey) {
      toggleSelection(hoverCreatureId);
    } else {
      setSelection([hoverCreatureId], false);
    }
    syncMapEditorUi();
  }
});

genePlot.addEventListener("pointercancel", () => {
  geneDragging = false;
  geneBoxSelecting = false;
  geneSelectBox = null;
  genePlot.classList.remove("dragging");
});

genePlot.addEventListener("pointermove", (event) => {
  const p = pointerOn(genePlot, event);
  if (geneBoxSelecting && geneSelectBox) {
    const dx = p.x - geneLastX;
    const dy = p.y - geneLastY;
    geneDragDistance += Math.hypot(dx, dy);
    geneLastX = p.x;
    geneLastY = p.y;
    geneSelectBox = { ...geneSelectBox, x1: p.x, y1: p.y };
    return;
  }
  if (geneDragging) {
    const dx = p.x - geneLastX;
    const dy = p.y - geneLastY;
    geneDragDistance += Math.hypot(dx, dy);
    geneCamera = {
      ...geneCamera,
      offsetX: geneCamera.offsetX + dx,
      offsetY: geneCamera.offsetY + dy,
    };
    geneLastX = p.x;
    geneLastY = p.y;
  }
  updateGeneHover(p.x, p.y);
});

genePlot.addEventListener("pointerleave", () => {
  if (!geneDragging && !geneBoxSelecting && activeTab === "genes") {
    hoverCreatureId = null;
  }
});

genePlot.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    const p = pointerOn(genePlot, event);
    const direction: 1 | -1 = event.deltaY < 0 ? 1 : -1;
    geneCamera = zoomGeneAt(geneCamera, p.x, p.y, direction);
    updateGeneHover(p.x, p.y);
  },
  { passive: false },
);

toggleRunBtn.addEventListener("click", () => {
  running = !running;
  if (simWorker.available) {
    if (running) {
      simWorker.ensureLoaded(state, worldParams);
      pushWorkerConfig();
      if (isDisplaySyncActive()) simWorker.requestFrame(currentViewport());
    } else {
      pushWorkerConfig();
      void ensureJsMirrorFresh();
    }
  } else if (!running) {
    void ensureJsMirrorFresh();
  }
});

mapDisplayToggle.addEventListener("change", () => {
  mapDisplayEnabled = mapDisplayToggle.checked;
  if (!mapDisplayEnabled) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#0d0f0b";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  if (simWorker.available) {
    pushWorkerConfig();
    if (mapDisplayEnabled && activeTab === "world") {
      simWorker.requestFrame(currentViewport());
    }
  } else if (mapDisplayEnabled && isWasmMirrorStale()) {
    state = syncWasmToState(state);
  }
});

speedSlider.addEventListener("input", () => {
  syncSpeedFromSlider();
});

stepBtn.addEventListener("click", () => {
  if (simWorker.available) {
    simWorker.step(state, currentViewport());
  } else {
    if (isWasmMirrorStale()) state = syncWasmToState(state);
    stepOnce();
  }
});

let geneRefreshInFlight = false;

refreshGenesBtn.addEventListener("click", () => {
  if (geneRefreshInFlight) return;
  void (async () => {
    geneRefreshInFlight = true;
    refreshGenesBtn.disabled = true;
    refreshGenesBtn.textContent = "Refreshing…";
    try {
      if (simWorker.available) {
        const packed = await simWorker.refreshGenes(state);
        if (packed) {
          applyGeneRefresh(packed);
          return;
        }
      }
      const wasmOk = await ensureWasm();
      const packed = wasmOk ? refreshGenesWasm(state) : null;
      if (packed) {
        applyGeneRefresh(packed);
        return;
      }
      await ensureJsMirrorFresh();
      refreshGenePoints();
    } finally {
      geneRefreshInFlight = false;
      refreshGenesBtn.disabled = false;
      refreshGenesBtn.textContent = "Refresh genes";
    }
  })();
});

mapSizeSlider.addEventListener("input", () => {
  mapSizeValue.textContent = mapSizeSlider.value;
});

noiseSizeSlider.addEventListener("input", () => {
  noiseSizeValue.textContent = Number(noiseSizeSlider.value).toFixed(1);
});

waterLevelSlider.addEventListener("input", () => {
  waterLevelValue.textContent = Number(waterLevelSlider.value).toFixed(2);
});

rockLevelSlider.addEventListener("input", () => {
  rockLevelValue.textContent = Number(rockLevelSlider.value).toFixed(2);
});

octavesSlider.addEventListener("input", () => {
  octavesValue.textContent = octavesSlider.value;
});

foodRichSlider.addEventListener("input", () => {
  foodRichValue.textContent = formatParam(Number(foodRichSlider.value));
});

function formatParam(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

function bindWorldParamSlider(
  slider: HTMLInputElement,
  label: HTMLElement,
  key:
    | "landRegen"
    | "waterRegen"
    | "waterOxygenDepletion"
    | "landImpedance"
    | "waterImpedance"
    | "maxMateDistance"
    | "mateCostFreeDistance"
    | "mateCostAtMax",
): void {
  const sync = () => {
    const value = Number(slider.value);
    setWorldParam(key, value);
    label.textContent = formatParam(value);
    simWorker.setParams(worldParams);
  };
  slider.addEventListener("input", sync);
  sync();
}

bindWorldParamSlider(landRegenSlider, landRegenValue, "landRegen");
bindWorldParamSlider(waterRegenSlider, waterRegenValue, "waterRegen");
bindWorldParamSlider(waterO2Slider, waterO2Value, "waterOxygenDepletion");
bindWorldParamSlider(landImpedSlider, landImpedValue, "landImpedance");
bindWorldParamSlider(waterImpedSlider, waterImpedValue, "waterImpedance");
bindWorldParamSlider(mateDistSlider, mateDistValue, "maxMateDistance");
bindWorldParamSlider(mateFreeSlider, mateFreeValue, "mateCostFreeDistance");
bindWorldParamSlider(mateCostSlider, mateCostValue, "mateCostAtMax");

function syncLifespanFromSlider(): void {
  const lifespan = sliderToLifespan(Number(lifespanSlider.value));
  setWorldParam("lifespan", lifespan);
  lifespanValue.textContent = formatLifespan(lifespan);
  simWorker.setParams(worldParams);
}

function syncLifespanSliderFromState(): void {
  lifespanSlider.value = String(lifespanToSlider(worldParams.lifespan));
  lifespanValue.textContent = formatLifespan(worldParams.lifespan);
}

lifespanSlider.addEventListener("input", syncLifespanFromSlider);
syncLifespanFromSlider();

toggleEditBtn.addEventListener("click", () => {
  mapEditing = !mapEditing;
  if (mapEditing) void ensureJsMirrorFresh(true);
  syncMapEditorUi();
});

for (const btn of paintToolButtons) {
  btn.addEventListener("click", () => {
    const tool = btn.dataset.tool as EditTool | undefined;
    if (!tool) return;
    editTool = tool;
    syncMapEditorUi();
  });
}

for (const btn of addSourceButtons) {
  btn.addEventListener("click", () => {
    const source = btn.dataset.source as AddSource | undefined;
    if (!source) return;
    addSource = source;
    syncMapEditorUi();
  });
}

saveCreatureBtn.addEventListener("click", () => {
  void (async () => {
    const id =
      hoverCreatureId ??
      (selectedCreatureIds.size > 0 ? [...selectedCreatureIds][0]! : null);
    if (id == null) return;
    await ensureJsMirrorFresh();
    const creature = state.creatures.find((c) => c.id === id && c.alive);
    if (!creature) return;
    savedCreature = saveCreatureTemplate(creature);
    syncMapEditorUi();
  })();
});

clearSavedBtn.addEventListener("click", () => {
  savedCreature = null;
  if (addSource === "saved") addSource = "random";
  syncMapEditorUi();
});

brushSizeSlider.addEventListener("input", () => {
  brushRadius = Number(brushSizeSlider.value);
  brushSizeValue.textContent = formatParam(brushRadius);
});

function setSaveStatus(msg: string): void {
  saveStatusEl.textContent = msg;
}

function defaultSaveName(kind: SaveType): string {
  const typed = saveNameInput.value.trim();
  if (typed) return typed;
  const stamp = new Date().toISOString().slice(0, 19).replace("T", " ");
  return `${kind} ${stamp}`;
}

function focusCreature(): { id: number } | null {
  const id =
    hoverCreatureId ??
    (selectedCreatureIds.size > 0 ? [...selectedCreatureIds][0]! : null);
  if (id == null) return null;
  return { id };
}

function syncWorldParamSlidersFromState(): void {
  const pairs: [HTMLInputElement, HTMLElement, keyof typeof worldParams][] = [
    [landRegenSlider, landRegenValue, "landRegen"],
    [waterRegenSlider, waterRegenValue, "waterRegen"],
    [waterO2Slider, waterO2Value, "waterOxygenDepletion"],
    [landImpedSlider, landImpedValue, "landImpedance"],
    [waterImpedSlider, waterImpedValue, "waterImpedance"],
    [mateDistSlider, mateDistValue, "maxMateDistance"],
    [mateFreeSlider, mateFreeValue, "mateCostFreeDistance"],
    [mateCostSlider, mateCostValue, "mateCostAtMax"],
  ];
  for (const [slider, label, key] of pairs) {
    slider.value = String(worldParams[key]);
    label.textContent = formatParam(worldParams[key]);
  }
  syncLifespanSliderFromState();
}

function syncGenControlsFromVars(): void {
  mapSizeSlider.value = String(mapSize);
  noiseSizeSlider.value = String(noiseScale);
  waterLevelSlider.value = String(waterLevel);
  rockLevelSlider.value = String(rockLevel);
  octavesSlider.value = String(octaves);
  foodRichSlider.value = String(foodRichness);
  worldSeedInput.value = worldSeedKnown ? String(worldSeed) : "";
  mapSizeValue.textContent = String(mapSize);
  noiseSizeValue.textContent = noiseScale.toFixed(1);
  waterLevelValue.textContent = waterLevel.toFixed(2);
  rockLevelValue.textContent = rockLevel.toFixed(2);
  octavesValue.textContent = String(octaves);
  foodRichValue.textContent = formatParam(foodRichness);
  updateGenStats();
}

async function refreshSaveList(): Promise<void> {
  const filter = saveTypeFilter.value;
  const type =
    filter === "all" ? undefined : (filter as SaveType);
  try {
    const items = await listSaves(type);
    renderSaveList(items);
    setSaveStatus(`${items.length} save(s)`);
  } catch (err) {
    renderSaveList([]);
    setSaveStatus(`List failed: ${String(err)}`);
  }
}

function applySaveWriteUi(): void {
  saveCreateEl.hidden = !savesWritable;
  saveHintEl.textContent = savesWritable
    ? "Shared JSON files on the server. No accounts yet. Local files stay on this computer."
    : "Built-in maps and creatures. Load one to try it, or use local files below.";
}

async function startWebsiteWorld(): Promise<void> {
  const items = await listSaves();
  const island = items.find((item) => item.type === "map" && item.name === "island");
  if (island) await loadSaveById(island.id);
  state = {
    ...state,
    tick: 0,
    creatures: [],
    nextCreatureId: 1,
  };
  setWorldParam("landRegen", 0.5);
  setWorldParam("waterRegen", 0.5);
  setWorldParam("lifespan", 10000);
  syncWorldParamSlidersFromState();
  syncLifespanSliderFromState();
  simWorker.setParams(worldParams);
  invalidateSim();
  worldSeedKnown = false;
  worldSeedInput.value = "";
  statSeed.textContent = "—";
  setSaveStatus("Island loaded. Press Reset to populate, then Play.");
}

async function bootSaves(): Promise<void> {
  const health = await getSaveHealth();
  savesWritable = health.writable;
  applySaveWriteUi();
  await refreshSaveList();
  if (!savesWritable) {
    try {
      await startWebsiteWorld();
    } catch (err) {
      setSaveStatus(`Preset start failed: ${String(err)}`);
    }
  } else {
    state = createInitialState({
      seed: worldSeed,
      size: mapSize,
      noiseScale,
      waterLevel,
      rockLevel,
      octaves,
      foodRichness,
    });
    worldSeedKnown = true;
    worldSeedInput.value = String(worldSeed);
    invalidateMapAtlas();
    resetCameraFit();
    updateGenStats();
  }
  bootReady = true;
}

function renderSaveList(items: SaveMeta[]): void {
  saveListEl.innerHTML = "";
  if (items.length === 0) {
    const li = document.createElement("li");
    li.textContent = "No saves yet.";
    saveListEl.appendChild(li);
    return;
  }
  for (const item of items) {
    const li = document.createElement("li");
    const meta = document.createElement("div");
    meta.className = "save-meta";
    meta.textContent = `${item.type} · ${item.name} · ${item.createdAt}`;
    const actions = document.createElement("div");
    actions.className = "save-actions";
    const loadBtn = document.createElement("button");
    loadBtn.type = "button";
    loadBtn.textContent = "Load";
    loadBtn.addEventListener("click", () => {
      void loadSaveById(item.id);
    });
    actions.append(loadBtn);
    const downloadBtn = document.createElement("button");
    downloadBtn.type = "button";
    downloadBtn.textContent = "Download";
    downloadBtn.addEventListener("click", () => {
      void downloadListedSave(item);
    });
    actions.append(downloadBtn);
    if (savesWritable) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", () => {
        void (async () => {
          try {
            await deleteSave(item.id);
            setSaveStatus(`Deleted ${item.name}`);
            await refreshSaveList();
          } catch (err) {
            setSaveStatus(`Delete failed: ${String(err)}`);
          }
        })();
      });
      actions.append(delBtn);
    }
    li.append(meta, actions);
    saveListEl.appendChild(li);
  }
}

async function saveMapToServer(): Promise<void> {
  try {
    setSaveStatus("Compressing map…");
    await ensureJsMirrorFresh(true);
    const gz = await encodeBinaryMap(state.world);
    const meta = await createBinarySave("map", defaultSaveName("map"), gz);
    const mb = (gz.byteLength / (1024 * 1024)).toFixed(2);
    setSaveStatus(`Saved map “${meta.name}” (${mb} MB gz)`);
    await refreshSaveList();
  } catch (err) {
    setSaveStatus(`Save map failed: ${String(err)}`);
  }
}

async function saveCreatureToServer(): Promise<void> {
  try {
    await ensureJsMirrorFresh();
    let template = savedCreature;
    if (!template) {
      const focus = focusCreature();
      if (!focus) {
        setSaveStatus("Select a creature (or set brush template) first");
        return;
      }
      const creature = state.creatures.find((c) => c.id === focus.id && c.alive);
      if (!creature) {
        setSaveStatus("Selected creature not found");
        return;
      }
      template = saveCreatureTemplate(creature);
    }
    const meta = await createSave(
      "creature",
      defaultSaveName("creature"),
      serializeCreatureSave(template),
    );
    setSaveStatus(`Saved creature “${meta.name}”`);
    await refreshSaveList();
  } catch (err) {
    setSaveStatus(`Save creature failed: ${String(err)}`);
  }
}

function currentViewport(): ViewportRect {
  return computeViewportRect(
    camera,
    viewW,
    viewH,
    state.world.width,
    state.world.height,
    dpr,
  );
}

function isDisplaySyncActive(): boolean {
  return mapDisplayEnabled && activeTab === "world";
}

function pushWorkerConfig(): void {
  simWorker.setConfig(running, targetTps, isDisplaySyncActive());
}

function invalidateSim(): void {
  invalidateWasmSim();
  simWorker.invalidate();
  if (running && simWorker.available) {
    simWorker.ensureLoaded(state, worldParams);
    pushWorkerConfig();
  }
}

async function ensureJsMirrorFresh(fullMap = false): Promise<void> {
  if (simWorker.available) {
    state = await simWorker.syncLight(
      state,
      fullMap ? undefined : currentViewport(),
    );
  } else if (isWasmMirrorStale()) {
    state = syncWasmToState(state);
  }
}

async function ensureJsStateFull(): Promise<void> {
  if (simWorker.available) {
    state = await simWorker.flushFull(state);
  } else {
    state = flushWasmToState(state);
  }
}

async function saveStateToServer(): Promise<void> {
  try {
    setSaveStatus("Compressing state…");
    await ensureJsStateFull();
    const gz = await encodeBinaryState({
      state,
      worldParams: { ...worldParams },
      gen: {
        worldSeed,
        mapSize,
        noiseScale,
        waterLevel,
        rockLevel,
        octaves,
        foodRichness,
      },
    });
    const meta = await createBinarySave("state", defaultSaveName("state"), gz);
    const mb = (gz.byteLength / (1024 * 1024)).toFixed(2);
    setSaveStatus(`Saved state “${meta.name}” (${mb} MB gz)`);
    await refreshSaveList();
  } catch (err) {
    setSaveStatus(`Save state failed: ${String(err)}`);
  }
}

function applySavePayload(payload: SavePayload, name: string): void {
  if (payload.kind === "map") {
    state = {
      ...state,
      world: {
        width: payload.world.width,
        height: payload.world.height,
        tileSize: payload.world.tileSize,
        kinds: new Uint8Array(payload.world.kinds),
        foods: new Float32Array(payload.world.foods),
      },
    };
    invalidateMapAtlas();
    invalidateSim();
    mapSize = payload.world.width;
    syncGenControlsFromVars();
    selectedCreatureIds = new Set();
    clearGenePoints();
    resetCameraFit();
    setSaveStatus(`Loaded map “${name}” (creatures kept)`);
    return;
  }
  if (payload.kind === "creature") {
    savedCreature = deserializeCreatureSave(payload);
    addSource = "saved";
    syncMapEditorUi();
    setSaveStatus(
      `Loaded creature “${name}” into brush template (#${savedCreature.sourceId})`,
    );
    return;
  }
  if (payload.kind === "state") {
    state = deserializeState(payload);
    invalidateMapAtlas();
    Object.assign(worldParams, payload.worldParams);
    const savedLifespan = payload.worldParams?.lifespan;
    worldParams.lifespan =
      Number.isFinite(savedLifespan) && savedLifespan >= 0 ? savedLifespan : 0;
    simWorker.setParams(worldParams);
    worldSeed = payload.gen.worldSeed;
    worldSeedKnown = true;
    mapSize = payload.gen.mapSize;
    noiseScale = payload.gen.noiseScale;
    waterLevel = payload.gen.waterLevel;
    rockLevel = payload.gen.rockLevel;
    octaves = payload.gen.octaves;
    foodRichness = payload.gen.foodRichness;
    syncGenControlsFromVars();
    syncWorldParamSlidersFromState();
    running = false;
    accMs = 0;
    invalidateSim();
    pushWorkerConfig();
    selectedCreatureIds = new Set();
    hoverCreatureId = null;
    hoverTile = null;
    clearGenePoints();
    resetCameraFit();
    resetGeneCameraFit();
    setSaveStatus(
      `Loaded state “${name}” @ tick ${state.tick} (${state.creatures.length} creatures)`,
    );
  }
}

async function loadSaveById(id: string): Promise<void> {
  try {
    const record = await getSave(id);
    applySavePayload(record.payload, record.name);
  } catch (err) {
    setSaveStatus(`Load failed: ${String(err)}`);
  }
}

async function currentCreatureTemplate() {
  await ensureJsMirrorFresh();
  if (savedCreature) return savedCreature;
  const focus = focusCreature();
  if (!focus) return null;
  const creature = state.creatures.find((c) => c.id === focus.id && c.alive);
  if (!creature) return null;
  return saveCreatureTemplate(creature);
}

async function downloadCurrentMap(): Promise<void> {
  try {
    setSaveStatus("Preparing map download…");
    await ensureJsMirrorFresh(true);
    const gz = await encodeBinaryMap(state.world);
    downloadBlob(
      localSaveFilename("map", saveNameInput.value),
      bytesBlob(gz, "application/gzip"),
    );
    setSaveStatus("Downloaded map to this computer");
  } catch (err) {
    setSaveStatus(`Download map failed: ${String(err)}`);
  }
}

async function downloadCurrentCreature(): Promise<void> {
  try {
    const template = await currentCreatureTemplate();
    if (!template) {
      setSaveStatus("Select a creature (or set brush template) first");
      return;
    }
    const json = `${JSON.stringify(serializeCreatureSave(template), null, 2)}\n`;
    downloadBlob(
      localSaveFilename("creature", saveNameInput.value),
      new Blob([json], { type: "application/json" }),
    );
    setSaveStatus("Downloaded creature to this computer");
  } catch (err) {
    setSaveStatus(`Download creature failed: ${String(err)}`);
  }
}

async function downloadCurrentState(): Promise<void> {
  try {
    setSaveStatus("Preparing state download…");
    await ensureJsStateFull();
    const gz = await encodeBinaryState({
      state,
      worldParams: { ...worldParams },
      gen: {
        worldSeed,
        mapSize,
        noiseScale,
        waterLevel,
        rockLevel,
        octaves,
        foodRichness,
      },
    });
    downloadBlob(
      localSaveFilename("state", saveNameInput.value),
      bytesBlob(gz, "application/gzip"),
    );
    setSaveStatus("Downloaded state to this computer");
  } catch (err) {
    setSaveStatus(`Download state failed: ${String(err)}`);
  }
}

async function downloadListedSave(item: SaveMeta): Promise<void> {
  try {
    setSaveStatus(`Preparing “${item.name}” download…`);
    const record = await getSave(item.id);
    const payload = record.payload;
    if (payload.kind === "creature") {
      const json = `${JSON.stringify(payload, null, 2)}\n`;
      downloadBlob(
        localSaveFilename("creature", record.name),
        new Blob([json], { type: "application/json" }),
      );
    } else if (payload.kind === "map") {
      const gz = await encodeBinaryMap(payload.world);
      downloadBlob(
        localSaveFilename("map", record.name),
        bytesBlob(gz, "application/gzip"),
      );
    } else {
      const gz = await encodeBinaryState({
        state: deserializeState(payload),
        worldParams: payload.worldParams,
        gen: payload.gen,
      });
      downloadBlob(
        localSaveFilename("state", record.name),
        bytesBlob(gz, "application/gzip"),
      );
    }
    setSaveStatus(`Downloaded “${record.name}” to this computer`);
  } catch (err) {
    setSaveStatus(`Download failed: ${String(err)}`);
  }
}

async function uploadPngMapFile(file: File): Promise<void> {
  try {
    setSaveStatus(`Reading map image ${file.name}…`);
    const image = await decodePngMapFile(file);
    const choice = await openPngMapCropDialog(image, file.name);
    if (!choice) {
      setSaveStatus("Map image upload cancelled");
      return;
    }
    setSaveStatus(`Building ${file.name} map…`);
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    const world = worldFromRgba(image.data, image.width, image.height, choice);
    applySavePayload({ version: 2, kind: "map", world }, file.name);
    setSaveStatus(
      `Loaded map image “${file.name}” as ${world.width}×${world.height} land/water (creatures kept)`,
    );
  } catch (err) {
    setSaveStatus(`Map image upload failed: ${String(err)}`);
  }
}

async function uploadLocalSaveFile(file: File): Promise<void> {
  if (isImageMapFile(file)) {
    await uploadPngMapFile(file);
    return;
  }
  try {
    setSaveStatus(`Reading ${file.name}…`);
    const payload = await readLocalSaveFile(file);
    applySavePayload(payload, file.name);
  } catch (err) {
    setSaveStatus(`Upload failed: ${String(err)}`);
  }
}

saveMapBtn.addEventListener("click", () => {
  void saveMapToServer();
});
saveCreatureServerBtn.addEventListener("click", () => {
  void saveCreatureToServer();
});
saveStateBtn.addEventListener("click", () => {
  void saveStateToServer();
});
refreshSavesBtn.addEventListener("click", () => {
  void refreshSaveList();
});
downloadMapBtn.addEventListener("click", () => {
  void downloadCurrentMap();
});
downloadCreatureBtn.addEventListener("click", () => {
  void downloadCurrentCreature();
});
downloadStateBtn.addEventListener("click", () => {
  void downloadCurrentState();
});
uploadSaveBtn.addEventListener("click", () => {
  uploadSaveInput.value = "";
  uploadSaveInput.click();
});
uploadSaveInput.addEventListener("change", () => {
  const file = uploadSaveInput.files?.[0];
  if (file) void uploadLocalSaveFile(file);
});
uploadPngMapBtn.addEventListener("click", () => {
  uploadPngMapInput.value = "";
  uploadPngMapInput.click();
});
uploadPngMapInput.addEventListener("change", () => {
  const file = uploadPngMapInput.files?.[0];
  if (file) void uploadPngMapFile(file);
});
saveTypeFilter.addEventListener("change", () => {
  void refreshSaveList();
});

window.addEventListener("keydown", (event) => {
  const tag = (event.target as HTMLElement | null)?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA") return;
  if (event.code === "Space" && !event.repeat) {
    spaceHeld = true;
    event.preventDefault();
  }
  if (event.code === "Escape") {
    selectedCreatureIds = new Set();
  }
});

window.addEventListener("keyup", (event) => {
  if (event.code === "Space") spaceHeld = false;
});

syncMapEditorUi();

resetBtn.addEventListener("click", () => {
  resetCreatures();
});

randomSeedBtn.addEventListener("click", () => {
  const seed = Math.floor(Math.random() * 1_000_000_000);
  worldSeedInput.value = String(seed);
});

applySeedBtn.addEventListener("click", () => {
  void applyWorldGen();
});

worldSeedInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") void applyWorldGen();
});

window.addEventListener("resize", () => {
  if (activeTab === "world") {
    const prevMin = minScale(
      viewW,
      viewH,
      state.world.width,
      state.world.height,
    );
    const wasFit = Math.abs(camera.scale - prevMin) <= Math.max(1e-6, prevMin * 1e-6);
    resizeWorldCanvas();
    if (wasFit) resetCameraFit();
  } else {
    resizeGeneCanvas();
  }
});

function frame(now: number): void {
  const dt = now - lastFrameMs;
  lastFrameMs = now;

  if (simWorker.available) {
    if (running && isDisplaySyncActive() && !painting) {
      simWorker.requestFrame(currentViewport());
    }
    render();
    requestAnimationFrame(frame);
    return;
  }

  if (running) {
    accMs += dt;
    const msPerTick = 1000 / Math.max(1, targetTps);
    const wanted = Math.floor(accMs / msPerTick);

    if (!mapDisplayEnabled) {
      // Headless burn: stay inside WASM; no per-tick JS mirror.
      if (wanted > 0) {
        const burned = burnWasmTicks(state, wanted, BURN_BUDGET_MS);
        if (burned != null && burned > 0) {
          for (let i = 0; i < burned; i++) noteTickCompleted();
          accMs = Math.max(0, accMs - burned * msPerTick);
          if (burned < wanted) accMs = 0; // fell behind target — drop catch-up debt
        } else if (burned == null) {
          // WASM not ready — fall back to JS ticks with a small budget.
          let steps = 0;
          const t0 = performance.now();
          while (
            accMs >= msPerTick &&
            steps < MAX_TICKS_PER_FRAME_DISPLAY &&
            performance.now() - t0 < BURN_BUDGET_MS
          ) {
            stepOnce();
            accMs -= msPerTick;
            steps++;
          }
          if (steps === MAX_TICKS_PER_FRAME_DISPLAY) accMs = 0;
        }
      }
    } else if (wanted > 0) {
      // Sync at most once per frame when display is on.
      const capped = Math.min(wanted, MAX_TICKS_PER_FRAME_DISPLAY);
      const batched = tickWasmBatch(state, capped);
      if (batched != null) {
        state = batched;
        measureTickCount += capped;
        accMs = capped < wanted ? 0 : Math.max(0, accMs - capped * msPerTick);
      } else {
        for (let i = 0; i < capped; i++) {
          stepOnce();
        }
        accMs = capped < wanted ? 0 : Math.max(0, accMs - capped * msPerTick);
      }
    }
  }

  updateMeasuredTps(now);
  render();
  requestAnimationFrame(frame);
}

speedSlider.value = String(tpsToSlider(TPS_DEFAULT));
syncSpeedFromSlider();
setActiveTab("world");
resetCameraFit();
clearGenePoints();
void simWorker.init().then(async (ok) => {
  await bootSaves();
  if (ok) {
    simWorker.ensureLoaded(state, worldParams);
    pushWorkerConfig();
    if (isDisplaySyncActive()) simWorker.requestFrame(currentViewport());
  } else {
    void ensureWasm();
  }
});
requestAnimationFrame(frame);
