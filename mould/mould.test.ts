import { readFile } from "node:fs/promises";
import { expect, test } from "vite-plus/test";

const module = await WebAssembly.compile(
  await readFile(new URL("../src/assets/mould.wasm", import.meta.url)),
);

test("the committed module runs on its own", () => {
  expect(WebAssembly.Module.imports(module)).toEqual([]);
});

test("the committed module exports what the page calls", () => {
  const names = WebAssembly.Module.exports(module).map(({ name }) => name);
  expect(names).toEqual(
    expect.arrayContaining([
      "memory",
      "mould_survey",
      "mould_carry",
      "mould_step",
      "mould_feed",
      "mould_startle",
    ]),
  );
});
