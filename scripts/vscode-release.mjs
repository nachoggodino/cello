import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const [mode, directory, registry] = process.argv.slice(2);
const candidate = resolve(directory);
const manifestPath = join(candidate, "manifest.json");
const archive = join(candidate, "cello.vsix");
const extensionId = "nachoggodino.cello-vscode";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const exec = (command, args, options = {}) => execFileSync(command, args, { encoding: "utf8", ...options });
const npmTool = (pkg, args, options) => exec("npm", ["exec", "--yes", "--package=" + pkg, "--", ...args], { cwd: candidate, ...options });
const validSha = /^[a-f0-9]{40}$/;
const validVersion = /^\d+\.\d+\.\d+$/;
const higher = (a, b) => new Intl.Collator("en", { numeric: true }).compare(a, b) > 0;

if (mode === "prepare") {
  const sha = process.env.GITHUB_SHA ?? exec("git", ["rev-parse", "HEAD"]).trim();
  assert.match(sha, validSha);
  const pkg = readJson("apps/vscode/package.json");
  assert.equal(pkg.publisher + "." + pkg.name, extensionId);
  assert.match(pkg.version, validVersion);
  assert.equal(readJson("package-lock.json").packages["apps/vscode"].version, pkg.version);
  mkdirSync(candidate, { recursive: true });
  copyFileSync(join(process.env.RUNNER_TEMP, "cello.vsix"), archive);
  const digest = sha256(readFileSync(archive));
  const manifest = { extensionId, version: pkg.version, sha, sha256: digest };
  writeFileSync(manifestPath, JSON.stringify(manifest) + "\n");
  writeFileSync(join(candidate, "SHA256SUMS"), digest + "  cello.vsix\n");
  const notes = readFileSync("apps/vscode/CHANGELOG.md", "utf8")
    .split(/^## /m)
    .find((section) => section.split("\n")[0].trim() === pkg.version);
  assert.ok(notes, "Missing extension changelog entry");
  writeFileSync(join(candidate, "notes.md"), notes.slice(notes.indexOf("\n")).trim() + "\n\nCommit: " + sha + "\n");
  verify(manifest);
} else {
  assert.ok(["verify", "publish"].includes(mode), "Expected prepare, verify or publish");
  const manifest = readJson(manifestPath);
  verify(manifest);
  assert.equal(manifest.sha, process.env.CANDIDATE_SHA);
  assert.equal(manifest.version, process.env.CANDIDATE_VERSION);
  if (mode === "publish") {
    assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
    assert.equal(process.env.GITHUB_REF, "refs/heads/main");
    assert.equal(process.env.GITHUB_REPOSITORY, "nachoggodino/cello");
    await publish(manifest, registry);
  }
}

function verify(manifest) {
  assert.equal(manifest.extensionId, extensionId);
  assert.match(manifest.sha, validSha);
  assert.match(manifest.version, validVersion);
  assert.equal(sha256(readFileSync(archive)), manifest.sha256, "VSIX checksum mismatch");
  assert.equal(readFileSync(join(candidate, "SHA256SUMS"), "utf8"), manifest.sha256 + "  cello.vsix\n");
  const pkg = JSON.parse(exec("unzip", ["-p", archive, "extension/package.json"]));
  assert.equal(pkg.publisher + "." + pkg.name, extensionId);
  assert.equal(pkg.version, manifest.version);
  exec("unzip", ["-tq", archive]);
}

async function openVsxMetadata(version = "") {
  const url = "https://open-vsx.org/api/nachoggodino/cello-vscode" + (version ? "/" + version : "");
  const response = await fetch(url, { signal: AbortSignal.timeout(20000), cache: "no-store" });
  if (response.status === 404) return null;
  assert.ok(response.ok, `Open VSX metadata returned HTTP ${response.status}`);
  const metadata = await response.json();
  assert.equal(metadata.namespace, "nachoggodino");
  assert.equal(metadata.name, "cello-vscode");
  return metadata;
}

async function registryState(manifest, registry) {
  if (registry === "marketplace") {
    const metadata = JSON.parse(npmTool("@vscode/vsce@4.1.1", ["vsce", "show", extensionId, "--json"]));
    assert.equal(metadata.publisher.publisherName, "nachoggodino");
    assert.equal(metadata.extensionName, "cello-vscode");
    const versions = metadata.versions;
    const existing = versions.filter((entry) => entry.version === manifest.version);
    if (existing.length) {
      // Marketplace reports the uploaded VSIX SHA-256, independent of gallery signatures.
      assert.equal(existing.length, 1, "Unexpected platform-specific packages");
      const digest = existing[0].properties.find((p) => p.key === "Microsoft.VisualStudio.Services.VsixSha256")?.value;
      assert.equal(digest?.toLowerCase(), manifest.sha256, "Marketplace already has a different VSIX for this version");
      return true;
    }
    assert.ok(
      versions.every((entry) => higher(manifest.version, entry.version)),
      "Candidate is not newer than Marketplace releases"
    );
    return false;
  }
  assert.equal(registry, "openvsx");
  const existing = await openVsxMetadata(manifest.version);
  if (existing) {
    assert.equal(existing.version, manifest.version);
    assert.equal(existing.targetPlatform, "universal");
    const download = new URL(existing.files.download);
    assert.equal(download.origin, "https://open-vsx.org");
    const response = await fetch(download, { signal: AbortSignal.timeout(60000), cache: "no-store" });
    assert.ok(response.ok, `Open VSX download returned HTTP ${response.status}`);
    assert.equal(sha256(new Uint8Array(await response.arrayBuffer())), manifest.sha256, "Open VSX already has a different VSIX for this version");
    return true;
  }
  const latest = await openVsxMetadata();
  assert.ok(latest, "First Open VSX version requires a manual bootstrap using this exact verified VSIX; see docs/RELEASE.md");
  assert.ok(higher(manifest.version, latest.version), "Candidate is not newer than Open VSX releases");
  return false;
}

async function publish(manifest, registry) {
  if (await registryState(manifest, registry)) {
    console.log(`Verified existing ${registry} version ${manifest.version}; no upload necessary.`);
    return;
  }
  try {
    if (registry === "marketplace") {
      npmTool("@vscode/vsce@4.1.1", ["vsce", "publish", "--oidc", "--packagePath", archive], { stdio: "inherit" });
    } else {
      npmTool("ovsx@1.5.0", ["ovsx", "publish", archive, "--trusted-publishing"], { stdio: "inherit" });
    }
  } catch {
    // A successful upload can outlive a failed client connection. Confirm before retrying.
    console.error(`${registry} publish did not report success; checking registry before failing.`);
  }
  for (let attempt = 0; attempt < 18; attempt++) {
    if (await registryState(manifest, registry)) {
      console.log(`Verified ${registry} version ${manifest.version} and VSIX checksum ${manifest.sha256}.`);
      return;
    }
    await delay(10000);
  }
  throw new Error(`${registry} did not confirm the candidate; rerun the failed job with the same CI artifact.`);
}
