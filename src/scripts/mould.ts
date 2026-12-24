import wasm from "@/assets/mould.wasm?url";
import { drawWord, type Placement } from "./word";

/** A Blood slice crosses into the module as a pointer and a length. */
type Slice = [pointer: number, length: number];

/** What `mould/mould.blood` exports; the comments there explain each buffer. */
interface Exports {
  memory: WebAssembly.Memory;
  blood_alloc(bytes: number, align: number): number;
  blood_free(pointer: number, bytes: number): void;
  mould_survey(...args: [...letters: Slice, ...home: Slice, width: number, height: number]): void;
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
/** How far tissue is carried along when its letter moves; it crawls the rest of the way itself. */
const CARRY = 0.85;
/** How strong dropped food starts out, where 0.5 is no longer edible. */
const MEAL = 2.5;

export async function loadMould() {
  const { instance } = await WebAssembly.instantiateStreaming(fetch(wasm));
  return new Mould(instance.exports as unknown as Exports);
}

export class Mould {
  width = 0;
  height = 0;
  #agents: Slice = [0, 0];
  #trail: Slice = [0, 0];
  #out: Slice = [0, 0];
  #letters: Slice = [0, 0];
  #food: Slice = [0, 0];
  #home: Slice = [0, 0];
  #placement: Placement | null = null;
  #seed = (Math.random() * 0xffffffff) | 1;

  constructor(readonly wasm: Exports) {}

  /**
   * Gives the mould a dish of another size, with the letters laid out to fit. Whatever grew in the
   * old one is carried most of the way with its letters. If the lines break differently it isn't:
   * then it stays where it was, magnified by `zoom`, and has to find its own way.
   */
  reshape(width: number, height: number, zoom: number) {
    const cells = width * height;
    const oldAgents = this.#view(this.#agents).slice();
    const oldTrail = this.#view(this.#trail).slice();
    const [oldWidth, oldHeight, old] = [this.width, this.height, this.#placement];
    this.width = width;
    this.height = height;

    this.#trail = this.#resize(this.#trail, cells);
    this.#out = this.#resize(this.#out, cells);
    this.#letters = this.#resize(this.#letters, cells);
    this.#food = this.#resize(this.#food, cells);
    this.#home = this.#resize(this.#home, cells);

    const context = new OffscreenCanvas(width, height).getContext("2d")!;
    const placement = drawWord(context, width, height);
    this.#placement = placement;
    const { data } = context.getImageData(0, 0, width, height);
    const letters = this.#view(this.#letters);
    const edible: number[] = [];
    for (let i = 0; i < cells; i++) {
      letters[i] = data[i * 4 + 3] / 255;
      if (letters[i] > 0.5) edible.push(i);
    }
    this.#view(this.#food).set(letters);
    this.wasm.mould_survey(...this.#letters, ...this.#home, width, height);

    const trail = this.#view(this.#trail);
    trail.fill(0);
    this.#view(this.#out).fill(0);
    const carry = old?.lines === placement.lines ? CARRY : 0;
    const stretch = mix(zoom, old ? placement.scale / old.scale : 1, carry);
    const shiftX = old ? carry * (placement.x - (old.x * placement.scale) / old.scale) : 0;
    const shiftY = old ? carry * (placement.y - (old.y * placement.scale) / old.scale) : 0;
    // Stay off the rim, which never fades
    if (old) {
      for (let y = 1; y < height - 1; y++) {
        const row = Math.floor((y - shiftY) / stretch);
        if (row < 0 || row >= oldHeight) continue;
        for (let x = 1; x < width - 5; x++) {
          const column = Math.floor((x - shiftX) / stretch);
          if (column < 0 || column >= oldWidth) continue;
          trail[y * width + x] = oldTrail[row * oldWidth + column];
        }
      }
    }

    const count = Math.round(edible.length * POPULATION);
    this.#agents = this.#resize(this.#agents, count * FIELDS);
    const agents = this.#view(this.#agents);
    if (oldAgents.length) {
      // Too few and some divide, too many and some are left behind
      const survivors = oldAgents.length / FIELDS;
      const stride = Math.max(1, survivors / count);
      for (let i = 0; i < count; i++) {
        const from = (Math.floor(i * stride) % survivors) * FIELDS;
        const [x, y, hx, hy] = oldAgents.subarray(from, from + FIELDS);
        const place = [
          clamp(x * stretch + shiftX, 1, width - 6),
          clamp(y * stretch + shiftY, 1, height - 2),
        ];
        agents.set([...place, hx, hy], i * FIELDS);
      }
    } else {
      const spores = Array.from({ length: SPORES }, () => {
        const cell = edible[Math.floor(Math.random() * edible.length)];
        return [(cell % width) + 0.5, Math.floor(cell / width) + 0.5];
      });
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        agents.set([...spores[i % SPORES], Math.cos(angle), Math.sin(angle)], i * FIELDS);
      }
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
      ...([this.width, this.height, DEPOSIT, KEEP, this.#seed] as const),
    );
    [this.#trail, this.#out] = [this.#out, this.#trail];
  }

  feed(x: number, y: number, radius: number) {
    this.wasm.mould_feed(...this.#food, this.width, this.height, x, y, radius, MEAL);
  }

  startle(x: number, y: number, radius: number) {
    const { wasm, width, height } = this;
    this.#seed = wasm.mould_startle(...this.#agents, width, height, x, y, radius, this.#seed);
  }

  #resize([pointer, length]: Slice, wanted: number): Slice {
    if (length === wanted) return [pointer, length];
    if (length) this.wasm.blood_free(pointer, length * 4);
    const fresh = this.wasm.blood_alloc(wanted * 4, 16) >>> 0;
    if (!fresh) throw new Error("Out of memory");
    return [fresh, wanted];
  }

  /** Views go stale whenever the module's memory grows, so make a new one each time. */
  #view([pointer, length]: Slice) {
    return new Float32Array(this.wasm.memory.buffer, pointer, length);
  }
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
