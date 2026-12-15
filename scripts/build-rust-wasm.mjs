import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { writeRustNotices } from "./write-rust-notices.mjs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const target = resolve(root, "packages/core-rust/target");
const build = spawnSync(
  "cargo",
  ["build", "--release", "--locked", "--lib", "--target", "wasm32-unknown-unknown", "--manifest-path", resolve(root, "packages/core-rust/Cargo.toml"), "--target-dir", target],
  { cwd: root, stdio: "inherit" }
);
if (build.error || build.status !== 0) {
  throw new Error("Cannot build Cello WASM. Install Rust stable and run: rustup target add wasm32-unknown-unknown", { cause: build.error });
}
const args = process.argv.slice(2);
if (args.length !== 0 && (args.length !== 2 || args[0] !== "--output" || !args[1])) {
  throw new Error("Usage: build-rust-wasm.mjs [--output path]");
}
const destination = resolve(root, args[1] ?? "apps/playground/public/cello-core.wasm");
mkdirSync(dirname(destination), { recursive: true });
copyFileSync(resolve(target, "wasm32-unknown-unknown/release/cello_core.wasm"), destination);
writeRustNotices(root, dirname(destination));

// A second link of the same projection module keeps standalone documents
// independent of network access without embedding the parser/editor runtime.
const projectionTarget = resolve(target, "standalone-projection");
const projection = spawnSync(
  "cargo",
  [
    "build",
    "--release",
    "--locked",
    "--lib",
    "--features",
    "standalone-projection",
    "--target",
    "wasm32-unknown-unknown",
    "--manifest-path",
    resolve(root, "packages/core-rust/Cargo.toml"),
    "--target-dir",
    projectionTarget
  ],
  {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, CARGO_PROFILE_RELEASE_OPT_LEVEL: "z", CARGO_PROFILE_RELEASE_LTO: "fat" }
  }
);
if (projection.error || projection.status !== 0) throw new Error("Cannot build standalone Cello projection.", { cause: projection.error });
const generate = spawnSync(process.execPath, [resolve(root, "scripts/generate-table-view-engine.mjs")], { cwd: root, stdio: "inherit" });
if (generate.error || generate.status !== 0) throw new Error("Cannot build standalone Cello controls.", { cause: generate.error });
