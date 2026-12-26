import { fromWord, layOut, sameSize, toWord, type Layout } from "./layout";
import { createRenderer } from "./render";
import { meetVisitors } from "./visitors";
import type { Frame, Request } from "./worker";

/** The mould lives at this pace, however fast the display is. */
const STEP = 1000 / 60;
/** Steps to grow in one go for people who prefer no motion. */
const GROWN = 420;
/** How far apart, in CSS pixels, the food is that other visitors get to see. A meal is wider. */
const SPACING = 6;

/**
 * Grows the name in an element. Resolves to false if this browser can't.
 *
 * The simulation runs in a worker, one step ahead. This side only blends from each step to the next,
 * so it draws as often as the display refreshes, and a resize never has to wait for the mould.
 */
export async function startDish(dish: HTMLElement) {
  const canvas = dish.querySelector("canvas")!;
  let renderer = createRenderer(canvas);
  if (!renderer) return false;

  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const dark = matchMedia("(prefers-color-scheme: dark)");
  let layout: Layout;
  let width = 0;
  let height = 0;
  let density = 0;
  let waiting = false;
  let next: Frame | undefined;
  let meals: number[] = [];
  let scares: number[] = [];
  let animation = 0;
  let last = 0;
  /** How far we are from the previous step (0) to the latest one (1). */
  let phase = 1;

  /** Asks for the next step. Passing back the buffer of an old one saves allocating another. */
  function request(trail?: Request["trail"]) {
    const steps = still.matches ? GROWN : 1;
    const message: Request = { layout, steps, meals, scares, trail };
    worker.postMessage(message, trail ? [trail.buffer] : []);
    waiting = true;
    meals = [];
    scares = [];
  }

  const draw = () => renderer?.draw(layout, phase, dark.matches);

  /** Notices when the dish or the pixel density changed. */
  function fit() {
    const { clientWidth, clientHeight } = dish;
    const ratio = Math.min(devicePixelRatio, 2);
    if (clientWidth === width && clientHeight === height && ratio === density) return false;
    [width, height, density] = [clientWidth, clientHeight, ratio];
    layout = layOut(Math.max(1, width), Math.max(1, height));
    renderer?.resize(width, height, density);
    return true;
  }

  function tick(now: number) {
    animation = requestAnimationFrame(tick);
    fit();
    phase += Math.max(0, now - last) / STEP;
    last = now;
    if (phase >= 1 && next) {
      renderer?.add(next);
      request(next.trail);
      next = undefined;
      phase -= 1;
    }
    // Slow devices grow slower rather than falling behind
    phase = Math.min(phase, 1);
    draw();
  }

  function receive(frame: Frame) {
    waiting = false;
    if (!still.matches) {
      next = frame;
      return;
    }
    renderer?.add(frame);
    phase = 1;
    draw();
    if (!sameSize(frame.layout, layout)) request(frame.trail);
  }

  function update() {
    cancelAnimationFrame(animation);
    if (still.matches) {
      if (!waiting) request(next?.trail);
      next = undefined;
    } else {
      if (!waiting && !next) request();
      last = performance.now();
      animation = requestAnimationFrame(tick);
    }
  }

  fit();
  draw();
  request();
  await new Promise<void>((resolve, reject) => {
    worker.addEventListener("error", reject, { once: true });
    worker.addEventListener("message", ({ data }: MessageEvent<Frame>) => {
      receive(data);
      resolve();
    });
  });
  if (!still.matches) update();

  still.addEventListener("change", update);
  // While it moves, every frame checks these anyway
  dark.addEventListener("change", draw);
  new ResizeObserver(() => {
    if (!still.matches || !fit()) return;
    draw();
    if (!waiting) request();
  }).observe(dish);
  canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => {
    renderer = createRenderer(canvas);
    renderer?.resize(width, height, density);
    update();
  });

  /** Keeps the browser from claiming a finger that draws, except to zoom or scroll a tall page. */
  function claimTouch() {
    const { scrollHeight, clientHeight, style } = document.documentElement;
    const scrolls = scrollHeight > clientHeight;
    style.touchAction = still.matches ? "" : scrolls ? "pan-y pinch-zoom" : "pinch-zoom";
  }
  still.addEventListener("change", claimTouch);
  const pageObserver = new ResizeObserver(claimTouch);
  pageObserver.observe(dish);
  pageObserver.observe(document.body);

  // What others do to their mould happens to this one too, at the same spot around the letters
  const share = meetVisitors(still, (wordX, wordY, press) => {
    const [x, y] = fromWord(layout, wordX, wordY);
    // Their dish can reach further than this one
    if (!(x >= 0 && y >= 0 && x < width && y < height)) return;
    (press ? scares : meals).push(x, y);
  });
  let sharedX = -Infinity;
  let sharedY = -Infinity;
  function shareMeal(x: number, y: number) {
    if (Math.hypot(x - sharedX, y - sharedY) < SPACING) return;
    [sharedX, sharedY] = [x, y];
    const [wordX, wordY] = toWord(layout, x, y);
    share(wordX, wordY, false);
  }

  // The pointer leaves food behind, which the mould finds; a press scares everything nearby
  addEventListener("pointermove", (event) => {
    if (still.matches) return;
    for (const { clientX, clientY } of event.getCoalescedEvents?.() ?? [event]) {
      meals.push(clientX, clientY);
      shareMeal(clientX, clientY);
    }
  });
  addEventListener("pointerdown", ({ target, clientX, clientY }) => {
    if (still.matches || (target as Element).closest("a")) return;
    scares.push(clientX, clientY);
    const [wordX, wordY] = toWord(layout, clientX, clientY);
    share(wordX, wordY, true);
  });
  return true;
}
