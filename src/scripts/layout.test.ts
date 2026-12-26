import { expect, test } from "vite-plus/test";
import { fromWord, layOut, toWord } from "./layout";

const desktop = layOut(1920, 1080);
const phone = layOut(390, 844);

test("a point survives the trip to other visitors", () => {
  expect([desktop.lines.length, phone.lines.length]).toEqual([1, 2]);
  for (const layout of [desktop, phone]) {
    for (const [x, y] of [
      [120, 300],
      [200, 500],
      [300, 420],
    ]) {
      const [wordX, wordY] = toWord(layout, x, y);
      const [backX, backY] = fromWord(layout, wordX, wordY);
      expect(backX).toBeCloseTo(x);
      expect(backY).toBeCloseTo(y);
    }
  }
});

test("a letter is the same spot on one line and on two", () => {
  // The middle of the l, which is the second to last letter
  const [x, y] = [2057 + 716 - 18 + 143, 0];
  const [onDesktop] = [fromWord(desktop, x, y)];
  const onPhone = fromWord(phone, x, y);
  expect(onDesktop[0]).toBeGreaterThan(1920 / 2);
  expect(onDesktop[1]).toBeCloseTo(1080 * 0.49, 0);
  expect(onPhone[1]).toBeGreaterThan(844 / 2);
  expect(toWord(phone, onPhone[0], onPhone[1])[0]).toBeCloseTo(x);
  expect(toWord(desktop, onDesktop[0], onDesktop[1])[0]).toBeCloseTo(x);
});
