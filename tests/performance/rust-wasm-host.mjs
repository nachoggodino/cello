// Exercise the real transport without relying on Node's TS extension resolution.
import { build } from "esbuild";
const { outputFiles } = await build({ entryPoints: ["packages/core/src/wasm/host.ts"], bundle: true, format: "esm", platform: "node", target: "node24", write: false });
const { createWasmHost } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));
export const makeFormatter = createWasmHost;
