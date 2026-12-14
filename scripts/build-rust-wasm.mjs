import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const target = resolve(root, "packages/core-rust/target");
const build = spawnSync("cargo", ["build", "--release", "--locked", "--lib", "--target", "wasm32-unknown-unknown", "--manifest-path", resolve(root, "packages/core-rust/Cargo.toml"), "--target-dir", target], { cwd: root, stdio: "inherit" });
if (build.error || build.status !== 0) {
  throw new Error("Cannot build Cello WASM. Install Rust stable and run: rustup target add wasm32-unknown-unknown", { cause: build.error });
}
const publicDir = resolve(root, "apps/playground/public");
mkdirSync(publicDir, { recursive: true });
copyFileSync(resolve(target, "wasm32-unknown-unknown/release/cello_core_experiment.wasm"), resolve(publicDir, "cello-core.wasm"));
