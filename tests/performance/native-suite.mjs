// Integration and measurement of the canonical native engine and its real hosts.
import { mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const contracts = [
  "rust-semantic.mjs",
  "rust-document.mjs",
  "rust-editor.mjs",
  "rust-native-grammar.mjs",
  "rust-retained.mjs",
  "rust-views.mjs",
  "rust-foreign.mjs",
  "rust-batch.mjs",
  "rust-json.mjs",
  "rust-projection.mjs",
  "rust-history.mjs",
  "rust-collation.mjs",
  "rust-cli.mjs",
  "rust-structure.mjs",
  "rust-hf-bridge.mjs",
  "rust-command-parity.mjs",
  "rust-parser-edges.mjs",
  "rust-incremental.mjs",
  "rust-render.mjs",
  "rust-token-edits.mjs",
  "rust-sheets.mjs",
  "rust-row-blocks.mjs",
  "rust-ranges.mjs"
];
mkdirSync("native-results", { recursive: true });
for (const name of [...contracts, "rust-runtime.mjs"]) {
  console.log("\n=== " + name + " ===");
  const result = spawnSync(process.execPath, [fileURLToPath(new URL(name, import.meta.url))], { stdio: "inherit" });
  if (result.error || result.status !== 0) throw new Error("Native suite failed: " + name, { cause: result.error });
}
