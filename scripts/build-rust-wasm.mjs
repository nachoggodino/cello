import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const target = resolve(root, "packages/core-rust/target");
const build = spawnSync("cargo", ["build", "--release", "--locked", "--lib", "--target", "wasm32-unknown-unknown", "--manifest-path", resolve(root, "packages/core-rust/Cargo.toml"), "--target-dir", target], { cwd: root, stdio: "inherit" });
if (build.error || build.status !== 0) {
  throw new Error("Cannot build Cello WASM. Install Rust stable and run: rustup target add wasm32-unknown-unknown", { cause: build.error });
}
const args = process.argv.slice(2);
if (args.length !== 0 && (args.length !== 2 || args[0] !== "--output" || !args[1])) {
  throw new Error("Usage: build-rust-wasm.mjs [--output path]");
}
const destination = resolve(root, args[1] ?? "apps/playground/public/cello-core.wasm");
mkdirSync(dirname(destination), { recursive: true });
copyFileSync(resolve(target, "wasm32-unknown-unknown/release/cello_core_experiment.wasm"), destination);
