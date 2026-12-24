import wasm from "@/assets/mould.wasm?url";
import { carry, drawWord, sameSize, type Layout } from "./layout";

/** A Blood slice crosses into the module as a pointer and a length. */
type Slice = [pointer: number, length: number];

/** What `mould/mould.blood` exports; the comments there explain each buffer. */
interface Exports {
  memory: WebAssembly.Memory;
  blood_alloc(bytes: number, align: number): number;
  blood_free(pointer: number, bytes: number): void;
  mould_survey(...args: [...letters: Slice, ...home: Slice, width: number, height: number]): void;
  mould_carry(
    ...args: [
      ...from: Slice,
      ...to: Slice,
      fromWidth: number,
      fromHeight: number,
      width: number,
      height: number,
      stretch: number,
      x: number,
      y: number,
    ]
  ): void;
  mould_step(
    ...args: [
      ...agents: Slice,
      ...trail: Slice,
      ...out: Slice,
      ...letters: Slice,
      ...food: Slice,
      ...home: Slice,
      width: number,
      height: number,
      deposit: number,
      keep: number,
      seed: number,
    ]
  ): number;
  mould_feed(
    ...args: [
      ...food: Slice,
      width: number,
      height: number,
      x: number,
      y: number,
      radius: number,
      amount: number,
    ]
  ): void;
  mould_startle(
    ...args: [
      ...agents: Slice,
      width: number,
      height: number,
      x: number,
      y: number,
      radius: number,
      seed: number,
    ]
  ): number;
}

const FIELDS = 4;
const DEPOSIT = 0.31;
const KEEP = 0.88;
/** Agents per cell of food. A quarter explore; the rest almost fill the letters. */
const POPULATION = 1.12;
const SPORES = 28;
/** How strong dropped food starts out, where 0.5 is no longer edible. */
const MEAL = 2.5;

export async function loadMould() {
  const { instance } = await WebAssembly.instantiateStreaming(fetch(wasm));
  return new Mould(instance.exports as unknown as Exports);
}

export class Mould {
  #layout: Layout | undefined;
  #agents: Slice = [0, 0];
  #trail: Slice = [0, 0];
  #out: Slice = [0, 0];
  #letters: Slice = [0, 0];
  #food: Slice = [0, 0];
  #home: Slice = [0, 0];
  /** How many `f32`s are allocated at each pointer, which can be more than are in use. */
  #room = new Map<number, number>();
  #canvas = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;
  #seed = (Math.random() * 0xffffffff) | 1;

  constructor(readonly wasm: Exports) {}

  /** Gives the mould another dish, taking along whatever grew in the old one. */
  reshape(layout: Layout) {
    const old = this.#layout;
    if (old && sameSize(old, layout)) return;
    const { width, height } = layout;
    this.#layout = layout;
    const cells = width * height;

    this.#out = this.#resize(this.#out, cells);
    if (old) {
      const { stretch, x, y } = carry(old, layout);
      const sizes = [old.width, old.height, width, height] as const;
      this.wasm.mould_carry(...this.#trail, ...this.#out, ...sizes, stretch, x, y);
      [this.#trail, this.#out] = [this.#out, this.#trail];
      this.#out = this.#resize(this.#out, cells);
    } else {
      this.#trail = this.#resize(this.#trail, cells);
      this.#view(this.#trail).fill(0);
    }
    // Nothing ever writes to the rim, so it has to start out empty
    this.#view(this.#out).fill(0);

    this.#letters = this.#resize(this.#letters, cells);
    this.#food = this.#resize(this.#food, cells);
    this.#home = this.#resize(this.#home, cells);
    this.#canvas.canvas.width = width;
    this.#canvas.canvas.height = height;
    drawWord(this.#canvas, layout);
    const { data } = this.#canvas.getImageData(0, 0, width, height);
    const letters = this.#view(this.#letters);
    let edible = 0;
    for (let i = 0; i < cells; i++) {
      letters[i] = data[i * 4 + 3] / 255;
      if (letters[i] > 0.5) edible++;
    }
    this.#view(this.#food).set(letters);
    this.wasm.mould_survey(...this.#letters, ...this.#home, width, height);

    const count = Math.round(edible * POPULATION);
    if (old) this.#move(old, layout, count);
    else this.#sow(letters, count);
  }

  /** Starts `count` agents off from a few random places in the letters. */
  #sow(letters: Float32Array, count: number) {
    const { width } = this.#layout!;
    const spores = Array.from({ length: SPORES }, () => {
      let cell = 0;
      while (letters[cell] <= 0.5) cell = Math.floor(Math.random() * letters.length);
      return [(cell % width) + 0.5, Math.floor(cell / width) + 0.5];
    });
    this.#agents = this.#resize(this.#agents, count * FIELDS);
    const agents = this.#view(this.#agents);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      agents.set([...spores[i % SPORES], Math.cos(angle), Math.sin(angle)], i * FIELDS);
    }
  }

  /** Takes the agents along to a new dish, where some divide or die until there are `count`. */
  #move(from: Layout, to: Layout, count: number) {
    const survivors = this.#agents[1] / FIELDS;
    this.#agents = this.#resize(this.#agents, count * FIELDS);
    const agents = this.#view(this.#agents);
    for (let i = survivors; i < count; i++) {
      // Agents behave according to their index, so a newcomer takes after one with the same role
      const parent = Math.floor(Math.random() * (survivors >> 2)) * 4 + (i % 4);
      agents.copyWithin(i * FIELDS, parent * FIELDS, (parent + 1) * FIELDS);
    }
    const { stretch, x, y } = carry(from, to);
    const [right, bottom] = [to.width - 6, to.height - 2];
    for (let i = 0; i < agents.length; i += FIELDS) {
      agents[i] = Math.min(right, Math.max(1, agents[i] * stretch + x));
      agents[i + 1] = Math.min(bottom, Math.max(1, agents[i + 1] * stretch + y));
    }
  }

  get trail() {
    return this.#view(this.#trail);
  }

  step() {
    this.#seed = this.wasm.mould_step(
      ...this.#agents,
      ...this.#trail,
      ...this.#out,
      ...this.#letters,
      ...this.#food,
      ...this.#home,
      ...this.#size,
      DEPOSIT,
      KEEP,
      this.#seed,
    );
    [this.#trail, this.#out] = [this.#out, this.#trail];
  }

  feed(x: number, y: number, radius: number) {
    this.wasm.mould_feed(...this.#food, ...this.#size, x, y, radius, MEAL);
  }

  startle(x: number, y: number, radius: number) {
    this.#seed = this.wasm.mould_startle(...this.#agents, ...this.#size, x, y, radius, this.#seed);
  }

  get #size(): [width: number, height: number] {
    return [this.#layout!.width, this.#layout!.height];
  }

  /** Makes room for `wanted` values, keeping the ones already there. */
  #resize([pointer, length]: Slice, wanted: number): Slice {
    const room = this.#room.get(pointer) ?? 0;
    if (wanted <= room) return [pointer, wanted];
    // Leave some to spare, so dragging a window larger doesn't allocate at every step
    const fresh = Math.ceil(wanted * 1.3);
    const target = this.wasm.blood_alloc(fresh * 4, 16) >>> 0;
    if (!target) throw new Error("Out of memory");
    this.#view([target, length]).set(this.#view([pointer, length]));
    if (room) this.wasm.blood_free(pointer, room * 4);
    this.#room.delete(pointer);
    this.#room.set(target, fresh);
    return [target, wanted];
  }

  /** Views go stale whenever the module's memory grows, so make a new one each time. */
  #view([pointer, length]: Slice) {
    return new Float32Array(this.wasm.memory.buffer, pointer, length);
  }
}
