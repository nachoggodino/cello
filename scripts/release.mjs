import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkRegistry } from "./registry-check.mjs";

const [mode, directory] = process.argv.slice(2);
const { GITHUB_SHA: sha, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: runId, GITHUB_HEAD_REF: branch, RUNNER_TEMP: temp } = process.env;
const read = (file) => readFileSync(file, "utf8");
const { name, version } = JSON.parse(read("package.json"));
const lock = JSON.parse(read("package-lock.json"));
const candidate = resolve(directory);
const archive = join(candidate, "cello.tgz");
const manifest = join(candidate, "manifest.json");
const registry = "https://registry.npmjs.org";
const integrity = () => "sha512-" + createHash("sha512").update(readFileSync(archive)).digest("base64");

assert.equal(name, "@nachoggodino/cello");
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.equal(lock.version, version);
assert.equal(lock.packages[""].version, version);
assert.match(sha, /^[a-f0-9]{40}$/);
if (branch) assert.equal(branch, `release/${version}`);

if (mode === "prepare") {
  mkdirSync(candidate, { recursive: true });
  copyFileSync(join(temp, "cello.tgz"), archive);
  const pkg = JSON.parse(execFileSync("tar", ["-xOzf", archive, "package/package.json"], { encoding: "utf8" }));
  assert.equal(pkg.name, name);
  assert.equal(pkg.version, version);
  const notes = read("CHANGELOG.md")
    .split(/^## /m)
    .find((section) => section.startsWith(`${version} - `));
  assert.ok(notes?.includes("\n### "), "Missing release notes for the candidate version");
  const body = notes
    .slice(notes.indexOf("\n"))
    .trim()
    .replaceAll("](docs/", `](https://github.com/${repo}/blob/${sha}/docs/`)
    .replaceAll("](BYLAWS.md)", `](https://github.com/${repo}/blob/${sha}/BYLAWS.md)`);
  const links = `[npm](https://www.npmjs.com/package/${name}/v/${version}) · [CI](https://github.com/${repo}/actions/runs/${runId}) · [${sha}](https://github.com/${repo}/commit/${sha})`;
  writeFileSync(join(candidate, "notes.md"), `${body}\n\n${links}\n`);
  writeFileSync(manifest, JSON.stringify({ name, version, sha, integrity: integrity() }));
  publish(["--dry-run"]);
} else if (mode === "publish") {
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_run");
  assert.equal(process.env.GITHUB_REF, "refs/heads/main");
  assert.equal(repo, "nachoggodino/cello");
  const expected = integrity();
  assert.deepEqual(JSON.parse(read(manifest)), { name, version, sha, integrity: expected });
  const metadata = await checkRegistry("npm metadata", 60000, registryMetadata);
  const existing = metadata.versions[version];
  if (existing) {
    assert.equal(existing.dist.integrity, expected, "A different archive already exists for this version");
  } else {
    const latest = metadata["dist-tags"].latest;
    assert.ok(new Intl.Collator("en", { numeric: true }).compare(version, latest) > 0, `Refusing to replace latest (${latest}) with ${version}`);
    publish([]);
  }

  await checkRegistry("npm version and latest tag", 300000, async () => {
    const result = await registryMetadata();
    const published = result.versions[version];
    if (published) assert.equal(published.dist.integrity, expected);
    return published && result["dist-tags"].latest === version ? true : undefined;
  });
  verifyInstall(expected);
} else {
  throw new Error("Expected prepare or publish and a candidate directory");
}

function publish(flags) {
  execFileSync("npm", ["publish", archive, "--registry", registry, "--ignore-scripts", "--access", "public", "--tag", "latest", ...flags], { stdio: "inherit" });
}

async function registryMetadata() {
  const result = await fetch(`${registry}/${name.replace("/", "%2f")}`, { cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (result.status === 429 || result.status >= 500) throw new Error("HTTP " + result.status);
  assert.ok(result.ok, `Registry returned HTTP ${result.status}`);
  return result.json();
}

function verifyInstall(expected) {
  const cwd = mkdtempSync(join(tmpdir(), "cello-install-"));
  try {
    writeFileSync(join(cwd, "package.json"), '{"private":true}');
    execFileSync("npm", ["install", "--registry", registry, "--ignore-scripts", "--no-audit", "--no-fund", `${name}@${version}`], { cwd, stdio: "inherit" });
    const installed = JSON.parse(read(join(cwd, "package-lock.json"))).packages[`node_modules/${name}`];
    assert.equal(installed.version, version);
    assert.equal(installed.integrity, expected);
    console.log(`Verified ${name}@${version} from the public registry (${expected})`);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
