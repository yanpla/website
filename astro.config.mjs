// @ts-check
import node from "@astrojs/node";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://yanpla.nl",
  // The Nix package runs the standalone server, so keep building one
  output: "server",
  adapter: node({ mode: "standalone" }),
});
