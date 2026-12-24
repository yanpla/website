import { GLYPHS } from "./glyphs";

type Letter = keyof typeof GLYPHS;

const TRACKING = -18;
const LEADING = 790;
const X_HEIGHT = 540;
const ASCENT = 740;
const DESCENT = 200;

/** Where the word ended up: `scale` around a centre that sits in proportion to the canvas. */
export interface Placement {
  lines: number;
  scale: number;
  x: number;
  y: number;
}

/** Fills the name into a canvas, one line when there is room and two when there isn't. */
export function drawWord(
  context: OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
): Placement {
  const lines = width / height < 0.85 ? ["yan", "pla"] : ["yanpla"];
  const measure = (line: string) =>
    Array.from(line).reduce(
      (sum, letter) => sum + GLYPHS[letter as Letter].advance + TRACKING,
      -TRACKING,
    );
  const widest = Math.max(...lines.map(measure));
  const tall = ASCENT + DESCENT + LEADING * (lines.length - 1);
  const scale = Math.min((width * 0.87) / widest, (height * 0.62) / tall);

  // Centre on the x-height, which is where the weight of the word sits
  const [centreX, centreY] = [width / 2, height * 0.49];
  const middle = X_HEIGHT / 2 - (LEADING * (lines.length - 1)) / 2;
  lines.forEach((line, row) => {
    let x = -measure(line) / 2;
    for (const letter of line) {
      const { advance, path } = GLYPHS[letter as Letter];
      const left = centreX + x * scale;
      const baseline = centreY + (middle + row * LEADING) * scale;
      context.setTransform(scale, 0, 0, -scale, left, baseline);
      context.fill(new Path2D(path));
      x += advance + TRACKING;
    }
  });
  context.resetTransform();
  return { lines: lines.length, scale, x: centreX, y: centreY };
}
