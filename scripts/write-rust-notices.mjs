import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

// Include the actual notices from the exact Cargo resolution in every
// distribution containing the compiled native module.
export function writeRustNotices(root, destination) {
  const result = spawnSync("cargo", ["metadata", "--locked", "--format-version", "1", "--manifest-path", resolve(root, "packages/core-rust/Cargo.toml")], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024
  });
  if (result.status !== 0) throw new Error("Cannot inspect locked Rust dependencies: " + result.stderr, { cause: result.error });
  const metadata = JSON.parse(result.stdout);
  const crates = metadata.packages.filter((pkg) => pkg.source).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  const parts = ["Cello native module — third-party license notices"];
  for (const pkg of crates) {
    const directory = dirname(pkg.manifest_path);
    const files = readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /^(?:licen[cs]e|copying|copyright|notice)(?:$|[._-])/i.test(entry.name))
      .map((entry) => entry.name);
    if (pkg.license_file && !files.includes(pkg.license_file)) files.push(pkg.license_file);
    if (!files.length) throw new Error("Missing license text for " + pkg.name);
    parts.push("\n" + pkg.name + " " + pkg.version + " — " + (pkg.license ?? "see license file"));
    for (const file of files.sort()) parts.push("\n--- " + file + " ---\n" + readFileSync(resolve(directory, file), "utf8"));
  }
  writeFileSync(resolve(destination, "cello-rust-licenses.txt"), parts.join("\n") + "\n");
}
