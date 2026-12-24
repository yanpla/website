import { loadMould } from "./mould";
import { createRenderer } from "./render";

/** CSS pixels per simulated cell on small screens; big ones use bigger cells to stay smooth. */
const CELL = 1.5;
const MAX_CELLS = 460_000;
const STEP = 1000 / 60;
/** Steps for people who prefer no motion: enough to grow, at a pace that keeps the page usable. */
const GROWN = 420;
const STEPS_PER_FRAME = 3;
/** In CSS pixels. */
const MEAL_SIZE = 9;
const SCARE_SIZE = 170;

/** Grows the name in a canvas. Resolves to false if this browser can't. */
export async function startDish(canvas: HTMLCanvasElement) {
  let render = createRenderer(canvas);
  if (!render) return false;
  const mould = await loadMould();

  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const dark = matchMedia("(prefers-color-scheme: dark)");
  let scale = 1; // cells per CSS pixel
  let frame = 0;
  let last = 0;
  let owed = 0;
  let growth = 0;

  const draw = () => render?.(mould.trail, mould.width, mould.height, dark.matches);

  function fit() {
    const { clientWidth, clientHeight } = canvas;
    if (!clientWidth || !clientHeight) return;
    const ratio = Math.min(devicePixelRatio, 2);
    canvas.width = Math.round(clientWidth * ratio);
    canvas.height = Math.round(clientHeight * ratio);

    const before = scale;
    scale = Math.min(1 / CELL, Math.sqrt(MAX_CELLS / (clientWidth * clientHeight)));
    const width = Math.round(clientWidth * scale);
    const height = Math.round(clientHeight * scale);
    if (width !== mould.width || height !== mould.height) {
      mould.reshape(width, height, scale / before);
      growth = 0;
      if (still.matches) update();
    }
    draw();
  }

  function tick(now: number) {
    frame = requestAnimationFrame(tick);
    // Slow devices grow slower rather than falling behind
    owed = Math.min(owed + now - last, STEP * 1.5);
    last = now;
    if (owed < STEP * 0.9) return;
    owed = Math.max(0, owed - STEP);
    mould.step();
    draw();
  }

  /** Grows out of sight, then shows the result once. */
  function growStill() {
    for (let i = 0; i < STEPS_PER_FRAME; i++) mould.step();
    growth += STEPS_PER_FRAME;
    if (growth < GROWN) frame = requestAnimationFrame(growStill);
    else draw();
  }

  function update() {
    cancelAnimationFrame(frame);
    if (still.matches) frame = requestAnimationFrame(growStill);
    else if (!document.hidden) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }

  new ResizeObserver(fit).observe(canvas);
  fit();
  update();
  still.addEventListener("change", update);
  dark.addEventListener("change", draw);
  document.addEventListener("visibilitychange", update);
  canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => {
    render = createRenderer(canvas);
    draw();
  });

  // The pointer leaves food behind, which the mould finds; a press scares everything nearby
  addEventListener("pointermove", (event) => {
    if (still.matches) return;
    for (const { clientX, clientY } of event.getCoalescedEvents?.() ?? [event]) {
      mould.feed(clientX * scale, clientY * scale, MEAL_SIZE * scale);
    }
  });
  addEventListener("pointerdown", ({ target, clientX, clientY }) => {
    if (still.matches || (target as Element).closest("a")) return;
    mould.startle(clientX * scale, clientY * scale, SCARE_SIZE * scale);
  });
  return true;
}
