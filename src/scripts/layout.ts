import { GLYPHS } from "./glyphs";

type Letter = keyof typeof GLYPHS;

/** CSS pixels per simulated cell on small screens; big ones use bigger cells to stay fast. */
const CELL = 1.5;
const MAX_CELLS = 460_000;

const TRACKING = -18;
const LEADING = 790;
const X_HEIGHT = 540;
const ASCENT = 740;
const DESCENT = 200;

/** How far tissue is carried along when its letter moves; it crawls the rest of the way itself. */
const CARRY = 0.85;

/** The dish for a window of some size, and where the word sits in it. Measured in cells. */
export interface Layout {
  width: number;
  height: number;
  /** Cells per CSS pixel. */
  scale: number;
  lines: string[];
  /** Cells per font unit, around a centre that sits in proportion to the dish. */
  letters: number;
  x: number;
  y: number;
}

const measure = (line: string) =>
  Array.from(line).reduce(
    (sum, letter) => sum + GLYPHS[letter as Letter].advance + TRACKING,
    -TRACKING,
  );

/** One line when there is room for it and two when there isn't. */
export function layOut(clientWidth: number, clientHeight: number): Layout {
  const scale = Math.min(1 / CELL, Math.sqrt(MAX_CELLS / (clientWidth * clientHeight)));
  // The simulation needs a little room around the edges
  const width = Math.max(16, Math.round(clientWidth * scale));
  const height = Math.max(16, Math.round(clientHeight * scale));
  const lines = clientWidth / clientHeight < 0.85 ? ["yan", "pla"] : ["yanpla"];
  const tall = ASCENT + DESCENT + LEADING * (lines.length - 1);
  const letters = Math.min(
    (width * 0.87) / Math.max(...lines.map(measure)),
    (height * 0.62) / tall,
  );
  return { width, height, scale, lines, letters, x: width / 2, y: height * 0.49 };
}

export const sameSize = (a: Layout, b: Layout) => a.width === b.width && a.height === b.height;

/**
 * Where a cell of one dish ends up in another: `cell * stretch + (x, y)`. Tissue mostly moves with
 * its letters. If the lines break differently it can't, so then it stays where it is on screen.
 */
export function carry(from: Layout, to: Layout) {
  const amount = from.lines.length === to.lines.length ? CARRY : 0;
  const zoom = to.scale / from.scale;
  const growth = to.letters / from.letters;
  return {
    stretch: zoom + (growth - zoom) * amount,
    x: amount * (to.x - from.x * growth),
    y: amount * (to.y - from.y * growth),
  };
}

/** Where a line starts in the word, if that were written as a single line. */
const startOf = (lines: string[], row: number) =>
  lines.slice(0, row).reduce((sum, line) => sum + measure(line) + TRACKING, 0);

/** How far down a line is from the middle of the word. */
const dropOf = (lines: string[], row: number) => (row - (lines.length - 1) / 2) * LEADING;

/**
 * Describes a point, in CSS pixels, by where it is around the letters: in font units from the start
 * and the middle of its line, as if the word were a single line. `fromWord` finds the same spot in
 * any other dish, whatever its size and however its lines break.
 */
export function toWord({ lines, letters, scale, ...centre }: Layout, x: number, y: number) {
  const across = (x * scale - centre.x) / letters;
  const down = (y * scale - centre.y) / letters;
  const nearest = Math.round(down / LEADING + (lines.length - 1) / 2);
  const row = Math.min(lines.length - 1, Math.max(0, nearest));
  return [across + measure(lines[row]) / 2 + startOf(lines, row), down - dropOf(lines, row)];
}

export function fromWord({ lines, letters, scale, ...centre }: Layout, x: number, y: number) {
  const row = Math.max(
    0,
    lines.findLastIndex((_, row) => x >= startOf(lines, row)),
  );
  const across = x - startOf(lines, row) - measure(lines[row]) / 2;
  const down = y + dropOf(lines, row);
  return [(centre.x + across * letters) / scale, (centre.y + down * letters) / scale];
}

/** Fills the name into a canvas the size of the dish. */
export function drawWord(context: OffscreenCanvasRenderingContext2D, layout: Layout) {
  const { lines, letters } = layout;
  // Centre on the x-height, which is where the weight of the word sits
  const middle = X_HEIGHT / 2 - (LEADING * (lines.length - 1)) / 2;
  lines.forEach((line, row) => {
    let x = -measure(line) / 2;
    const baseline = layout.y + (middle + row * LEADING) * letters;
    for (const letter of line) {
      const { advance, path } = GLYPHS[letter as Letter];
      context.setTransform(letters, 0, 0, -letters, layout.x + x * letters, baseline);
      context.fill(new Path2D(path));
      x += advance + TRACKING;
    }
  });
  context.resetTransform();
}
