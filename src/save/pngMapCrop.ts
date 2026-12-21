import {
  PNG_MAP_DEFAULT_DETAIL,
  PNG_MAP_DEFAULT_SIDE,
  PNG_MAP_MAX_SIDE,
  PNG_MAP_MIN_SIDE,
  clampPngMapCrop,
  clampPngMapDetail,
  defaultPngMapLongestSide,
  pngMapOutputSize,
  type PngMapCrop,
} from "./pngMap";

export type PngMapCropChoice = {
  crop: PngMapCrop;
  longestSide: number;
  detail: number;
};

type Handle =
  | "move"
  | "n"
  | "s"
  | "e"
  | "w"
  | "nw"
  | "ne"
  | "sw"
  | "se"
  | "new";

const HANDLE_PX = 9;

function ensureDialog(): HTMLElement {
  let overlay = document.querySelector<HTMLElement>("#png-crop-overlay");
  if (
    overlay &&
    overlay.querySelector("#png-crop-detail") &&
    overlay.querySelector("#png-crop-title")?.textContent === "Crop map image"
  ) {
    return overlay;
  }
  overlay?.remove();
  overlay = document.createElement("div");
  overlay.id = "png-crop-overlay";
  overlay.hidden = true;
  overlay.innerHTML = `
    <div class="png-crop-dialog" role="dialog" aria-modal="true" aria-labelledby="png-crop-title">
      <h3 id="png-crop-title">Crop map image</h3>
      <p class="hint" id="png-crop-file">—</p>
      <p class="hint">Drag to crop. Choose the output resolution; one side can be up to ${PNG_MAP_MAX_SIDE}.</p>
      <div class="png-crop-stage">
        <canvas id="png-crop-canvas"></canvas>
      </div>
      <label class="field">
        <span class="field-label">Longest side <strong id="png-crop-side-value">${PNG_MAP_DEFAULT_SIDE}</strong></span>
        <input id="png-crop-side" type="range" min="${PNG_MAP_MIN_SIDE}" max="${PNG_MAP_MAX_SIDE}" step="1" value="${PNG_MAP_DEFAULT_SIDE}" />
      </label>
      <label class="field">
        <span class="field-label">Exact longest side</span>
        <input id="png-crop-side-input" type="number" min="${PNG_MAP_MIN_SIDE}" max="${PNG_MAP_MAX_SIDE}" step="1" value="${PNG_MAP_DEFAULT_SIDE}" />
      </label>
      <label class="field">
        <span class="field-label">Discernment <strong id="png-crop-detail-value">${PNG_MAP_DEFAULT_DETAIL}</strong></span>
        <input id="png-crop-detail" type="range" min="0" max="100" step="1" value="${PNG_MAP_DEFAULT_DETAIL}" />
      </label>
      <p class="hint">Higher discernment keeps smaller islands and finer coastlines.</p>
      <p class="hint" id="png-crop-output">Output —</p>
      <div class="controls">
        <button type="button" id="png-crop-reset">Reset crop</button>
        <button type="button" id="png-crop-cancel">Cancel</button>
        <button type="button" class="primary" id="png-crop-apply">Create map</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  return overlay;
}

function hitHandle(
  px: number,
  py: number,
  rect: { x: number; y: number; w: number; h: number },
): Handle | null {
  const near = (x: number, y: number) =>
    Math.abs(px - x) <= HANDLE_PX && Math.abs(py - y) <= HANDLE_PX;
  const left = rect.x;
  const right = rect.x + rect.w;
  const top = rect.y;
  const bottom = rect.y + rect.h;
  const midX = rect.x + rect.w / 2;
  const midY = rect.y + rect.h / 2;
  if (near(left, top)) return "nw";
  if (near(right, top)) return "ne";
  if (near(left, bottom)) return "sw";
  if (near(right, bottom)) return "se";
  if (near(midX, top)) return "n";
  if (near(midX, bottom)) return "s";
  if (near(left, midY)) return "w";
  if (near(right, midY)) return "e";
  if (px >= left && px <= right && py >= top && py <= bottom) return "move";
  return "new";
}

export function openPngMapCropDialog(
  image: ImageData,
  fileName: string,
): Promise<PngMapCropChoice | null> {
  const overlay = ensureDialog();
  const canvas = overlay.querySelector<HTMLCanvasElement>("#png-crop-canvas")!;
  const fileEl = overlay.querySelector<HTMLElement>("#png-crop-file")!;
  const sideSlider = overlay.querySelector<HTMLInputElement>("#png-crop-side")!;
  const sideInput = overlay.querySelector<HTMLInputElement>("#png-crop-side-input")!;
  const sideValue = overlay.querySelector<HTMLElement>("#png-crop-side-value")!;
  const outputEl = overlay.querySelector<HTMLElement>("#png-crop-output")!;
  const detailSlider = overlay.querySelector<HTMLInputElement>("#png-crop-detail")!;
  const detailValue = overlay.querySelector<HTMLElement>("#png-crop-detail-value")!;
  const resetBtn = overlay.querySelector<HTMLButtonElement>("#png-crop-reset")!;
  const cancelBtn = overlay.querySelector<HTMLButtonElement>("#png-crop-cancel")!;
  const applyBtn = overlay.querySelector<HTMLButtonElement>("#png-crop-apply")!;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.resolve(null);

  const source = document.createElement("canvas");
  source.width = image.width;
  source.height = image.height;
  const sourceCtx = source.getContext("2d");
  if (!sourceCtx) return Promise.resolve(null);
  sourceCtx.putImageData(image, 0, 0);

  fileEl.textContent = `${fileName} · ${image.width}×${image.height}`;
  let crop = clampPngMapCrop(
    { x: 0, y: 0, w: image.width, h: image.height },
    image.width,
    image.height,
  );
  let longestSide = defaultPngMapLongestSide(crop.w, crop.h);
  let detail = PNG_MAP_DEFAULT_DETAIL;
  let view = { scale: 1, ox: 0, oy: 0, dw: 1, dh: 1 };
  let drag: {
    handle: Handle;
    startX: number;
    startY: number;
    crop: PngMapCrop;
  } | null = null;

  const setDetail = (value: number) => {
    detail = clampPngMapDetail(value);
    detailSlider.value = String(detail);
    detailValue.textContent = String(detail);
  };

  const setLongestSide = (value: number) => {
    longestSide = Math.max(
      PNG_MAP_MIN_SIDE,
      Math.min(PNG_MAP_MAX_SIDE, Math.round(value) || PNG_MAP_DEFAULT_SIDE),
    );
    sideSlider.value = String(longestSide);
    sideInput.value = String(longestSide);
    sideValue.textContent = String(longestSide);
    const size = pngMapOutputSize(crop.w, crop.h, longestSide);
    const tiles = size.width * size.height;
    outputEl.textContent =
      tiles > 25_000_000
        ? `Output ${size.width}×${size.height} · large maps can be slow`
        : `Output ${size.width}×${size.height}`;
  };

  const layout = () => {
    const stage = canvas.parentElement!;
    const cssW = Math.max(280, stage.clientWidth);
    const cssH = Math.max(220, Math.min(460, Math.round(cssW * 0.62)));
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const scale = Math.min(cssW / image.width, cssH / image.height);
    const dw = image.width * scale;
    const dh = image.height * scale;
    view = {
      scale,
      ox: (cssW - dw) / 2,
      oy: (cssH - dh) / 2,
      dw,
      dh,
    };
  };

  const cropScreen = () => ({
    x: view.ox + crop.x * view.scale,
    y: view.oy + crop.y * view.scale,
    w: crop.w * view.scale,
    h: crop.h * view.scale,
  });

  const draw = () => {
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = "#0d100b";
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(source, view.ox, view.oy, view.dw, view.dh);
    const rect = cropScreen();
    ctx.fillStyle = "rgba(8, 10, 7, 0.55)";
    ctx.fillRect(view.ox, view.oy, view.dw, rect.y - view.oy);
    ctx.fillRect(view.ox, rect.y + rect.h, view.dw, view.oy + view.dh - (rect.y + rect.h));
    ctx.fillRect(view.ox, rect.y, rect.x - view.ox, rect.h);
    ctx.fillRect(rect.x + rect.w, rect.y, view.ox + view.dw - (rect.x + rect.w), rect.h);
    ctx.strokeStyle = "#c4a35a";
    ctx.lineWidth = 2;
    ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.w, rect.h);
    ctx.fillStyle = "#e7e2d3";
    const handles: Array<[number, number]> = [
      [rect.x, rect.y],
      [rect.x + rect.w / 2, rect.y],
      [rect.x + rect.w, rect.y],
      [rect.x, rect.y + rect.h / 2],
      [rect.x + rect.w, rect.y + rect.h / 2],
      [rect.x, rect.y + rect.h],
      [rect.x + rect.w / 2, rect.y + rect.h],
      [rect.x + rect.w, rect.y + rect.h],
    ];
    for (const [hx, hy] of handles) {
      ctx.fillRect(hx - 4, hy - 4, 8, 8);
    }
  };

  const imagePoint = (event: PointerEvent) => {
    const bounds = canvas.getBoundingClientRect();
    const sx = event.clientX - bounds.left;
    const sy = event.clientY - bounds.top;
    return {
      sx,
      sy,
      ix: (sx - view.ox) / view.scale,
      iy: (sy - view.oy) / view.scale,
    };
  };

  const applyDrag = (ix: number, iy: number) => {
    if (!drag) return;
    const start = drag.crop;
    let x = start.x;
    let y = start.y;
    let r = start.x + start.w;
    let b = start.y + start.h;
    const cx = Math.max(0, Math.min(image.width, ix));
    const cy = Math.max(0, Math.min(image.height, iy));
    if (drag.handle === "move") {
      const dx = ix - drag.startX;
      const dy = iy - drag.startY;
      x = start.x + dx;
      y = start.y + dy;
      crop = clampPngMapCrop(
        {
          x: Math.max(0, Math.min(image.width - start.w, x)),
          y: Math.max(0, Math.min(image.height - start.h, y)),
          w: start.w,
          h: start.h,
        },
        image.width,
        image.height,
      );
    } else if (drag.handle === "new") {
      x = Math.min(drag.startX, cx);
      y = Math.min(drag.startY, cy);
      r = Math.max(drag.startX, cx);
      b = Math.max(drag.startY, cy);
      crop = clampPngMapCrop({ x, y, w: r - x, h: b - y }, image.width, image.height);
    } else {
      if (drag.handle.includes("w")) x = cx;
      if (drag.handle.includes("e")) r = cx;
      if (drag.handle.includes("n")) y = cy;
      if (drag.handle.includes("s")) b = cy;
      if (r < x) [x, r] = [r, x];
      if (b < y) [y, b] = [b, y];
      crop = clampPngMapCrop({ x, y, w: r - x, h: b - y }, image.width, image.height);
    }
    setLongestSide(longestSide);
    draw();
  };

  return new Promise((resolve) => {
    const finish = (choice: PngMapCropChoice | null) => {
      overlay.hidden = true;
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      resetBtn.removeEventListener("click", onReset);
      cancelBtn.removeEventListener("click", onCancel);
      applyBtn.removeEventListener("click", onApply);
      overlay.removeEventListener("pointerdown", onOverlayDown);
      resolve(choice);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finish(null);
      }
    };
    const onResize = () => {
      layout();
      draw();
    };
    const onReset = () => {
      crop = clampPngMapCrop(
        { x: 0, y: 0, w: image.width, h: image.height },
        image.width,
        image.height,
      );
      setLongestSide(defaultPngMapLongestSide(crop.w, crop.h));
      setDetail(PNG_MAP_DEFAULT_DETAIL);
      draw();
    };
    const onCancel = () => finish(null);
    const onApply = () =>
      finish({
        crop: clampPngMapCrop(crop, image.width, image.height),
        longestSide,
        detail,
      });
    const onOverlayDown = (event: PointerEvent) => {
      if (event.target === overlay) finish(null);
    };
    const onPointerDown = (event: PointerEvent) => {
      const p = imagePoint(event);
      const handle = hitHandle(p.sx, p.sy, cropScreen()) ?? "new";
      drag = {
        handle,
        startX: p.ix,
        startY: p.iy,
        crop: { ...crop },
      };
      canvas.setPointerCapture(event.pointerId);
      event.preventDefault();
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!drag) {
        const p = imagePoint(event);
        const handle = hitHandle(p.sx, p.sy, cropScreen());
        canvas.style.cursor =
          handle === "move"
            ? "move"
            : handle === "n" || handle === "s"
              ? "ns-resize"
              : handle === "e" || handle === "w"
                ? "ew-resize"
                : handle === "nw" || handle === "se"
                  ? "nwse-resize"
                  : handle === "ne" || handle === "sw"
                    ? "nesw-resize"
                    : "crosshair";
        return;
      }
      const p = imagePoint(event);
      applyDrag(p.ix, p.iy);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (drag) {
        const p = imagePoint(event);
        applyDrag(p.ix, p.iy);
      }
      drag = null;
    };

    sideSlider.oninput = () => setLongestSide(Number(sideSlider.value));
    sideInput.oninput = () => setLongestSide(Number(sideInput.value));
    detailSlider.oninput = () => setDetail(Number(detailSlider.value));
    resetBtn.addEventListener("click", onReset);
    cancelBtn.addEventListener("click", onCancel);
    applyBtn.addEventListener("click", onApply);
    overlay.addEventListener("pointerdown", onOverlayDown);
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);

    overlay.hidden = false;
    layout();
    setLongestSide(longestSide);
    setDetail(detail);
    draw();
    applyBtn.focus();
  });
}
