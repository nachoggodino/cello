import { build } from "esbuild";
import { rmSync } from "node:fs";

rmSync("dist/workbench", { recursive: true, force: true });
await build({
  entryPoints: { workbench: "webview/main.tsx" },
  bundle: true,
  platform: "browser",
  format: "esm",
  target: "es2022",
  jsx: "automatic",
  splitting: true,
  minify: true,
  outdir: "dist/workbench",
  chunkNames: "chunks/[name]-[hash]",
  define: { "process.env.NODE_ENV": '"production"' }
});
