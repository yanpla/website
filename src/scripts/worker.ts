import type { Layout } from "./layout";
import { loadMould } from "./mould";

/** In CSS pixels. */
const MEAL_SIZE = 9;
const SCARE_SIZE = 170;

export interface Request {
  layout: Layout;
  steps: number;
  /** Where the visitor left food and where they pressed, as x, y, x, y, ... in CSS pixels. */
  meals: number[];
  scares: number[];
  /** A buffer to answer with, if it's big enough. */
  trail?: Float32Array<ArrayBuffer>;
}

export interface Frame {
  layout: Layout;
  trail: Float32Array<ArrayBuffer>;
}

const ready = loadMould();
// Reaches the page as an error event, unlike a rejection
ready.catch(reportError);

addEventListener("message", async ({ data }: MessageEvent<Request>) => {
  const mould = await ready;
  const { layout, steps, meals, scares } = data;
  const { scale } = layout;
  mould.reshape(layout);
  for (let i = 0; i < meals.length; i += 2) {
    mould.feed(meals[i] * scale, meals[i + 1] * scale, MEAL_SIZE * scale);
  }
  for (let i = 0; i < scares.length; i += 2) {
    mould.startle(scares[i] * scale, scares[i + 1] * scale, SCARE_SIZE * scale);
  }
  for (let i = 0; i < steps; i++) mould.step();

  const cells = layout.width * layout.height;
  const buffer = data.trail?.buffer;
  const reusable = buffer && buffer.byteLength >= cells * 4 ? buffer : new ArrayBuffer(cells * 4);
  const trail = new Float32Array(reusable, 0, cells);
  trail.set(mould.trail);
  postMessage({ layout, trail } satisfies Frame, { transfer: [trail.buffer] });
});
