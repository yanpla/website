import { defineConfig } from "vite-plus";

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: {},
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
  run: {
    tasks: {
      /** Everything CI checks. */
      ready: ["vp check", "vp test", "astro build"],
      /**
       * Tests the simulation and rebuilds src/assets/mould.wasm, which is committed so that nothing
       * else needs Blood 0.0.22 (https://github.com/anomalyco/blood), Clang or wasm-ld. With Nix:
       *
       *   nix shell nixpkgs#llvmPackages.clang-unwrapped nixpkgs#lld -c vp run mould
       */
      mould: {
        cwd: "mould",
        cache: false,
        command: [
          "blood check",
          "blood lint",
          "blood test --engine vm",
          "blood build mould.root --emit cdylib --target wasm32-unknown-unknown --opt 3 -o ../src/assets/mould.wasm",
        ],
      },
    },
  },
});
