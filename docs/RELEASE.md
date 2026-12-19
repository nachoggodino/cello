# Release Checklist

Cello uses Semantic Versioning for the npm package `@nachoggodino/cello`. Run release checks from a clean checkout with the active Node LTS, npm, and Rust stable (including the `wasm32-unknown-unknown` target). The repository is an npm workspace with one root `package-lock.json`; do not create workspace-local lockfiles.

## Version Scope

During initial development (`0.x`), use a patch for compatible fixes and a minor version for new features or incompatible changes. Call out breaking changes in the changelog. From `1.0.0` onward, reserve incompatible public changes for a major release. The format version in the specification is independent of the npm version.

The VS Code extension has its own version. Its renderer and engine come from the same checkout. The distribution suite compares the VSIX WebAssembly bytes with those in the npm build. Keep the extension free of a registry dependency on the package being built.

## Prepare a release branch

Start from an up-to-date `main`. Set `VERSION` to the agreed npm version before running the commands below.

```sh
git switch -c "release/${VERSION:?Set VERSION first}"
npm version "$VERSION" --no-git-tag-version
```

Update `packages/core/src/version.ts` to match. Verify both root version entries in `package-lock.json` and check the diff for unrelated dependency changes. Move `Unreleased` notes to a dated section in `CHANGELOG.md`, review the public examples and update the package documentation. Commit these changes together and open a pull request.

Only update `apps/vscode/CHANGELOG.md` and the extension version in `apps/vscode/package.json` for a separate extension release. Keep the shared lockfile in sync.

## Local Verification

Run these stable root gates before merging a release branch:

```bash
rustup target add wasm32-unknown-unknown
npm ci
cargo test --locked --manifest-path packages/core-rust/Cargo.toml
npm run format:check
npm run docs:check
npm run lint
npm run typecheck
npm test
npm run coverage
npm run build
npm run playground:build
npm run test:browser
npm run test:browser:release
npm run test:vscode
npm run test:vscode:host
npm run test:distribution
npm run smoke:package
npm run audit:prod
npm run perf:check
```

`build` compiles the publishable packages and already invokes `smoke:package`; the explicit smoke command remains independently runnable. `test:vscode` runs extension unit tests and compiles its production bundle from the root workspace.

`test:browser` is the required Chromium smoke suite. `test:browser:release` runs the same critical flows in Chromium, Firefox, and WebKit. `test:vscode:host` downloads the pinned VS Code test build and needs Linux GUI libraries plus `xvfb-run` in headless environments. `test:distribution` creates the real npm and VSIX artifacts, installs them into isolated consumers/profiles, and verifies package contents, declarations, source maps, CLI execution, browser bundling, and deployment headers.

`perf:check` rebuilds production surfaces and enforces the normalized runtime and
attributed size budgets documented in [PERFORMANCE.md](./PERFORMANCE.md).

If a WSL session points Node/Vitest or a downloaded Linux VS Code CLI at a Windows temporary directory, set `TMPDIR=/tmp` for the affected command.

Check the `npm pack --dry-run` file list for:

- `dist/core/src/runtime.js`
- `dist/core/src/cello-core.wasm`
- `dist/core/src/cello-rust-licenses.txt`
- `dist/cli/src/cli.js`
- `dist/editor-core/src/public.js`
- `dist/editor-react/src/index.js`
- `dist/editor-react/src/styles.css`
- `docs/examples/`
- `docs/ARCHITECTURE.md`
- `docs/CLI.md`
- `docs/COMPLIANCE.md`
- `docs/README.md`
- `docs/EDITOR_PACKAGES.md`
- `docs/ERROR_MODEL.md`
- `docs/SPEC.md`
- `docs/SYNTAX.md`
- `docs/SYNTAX_HIGHLIGHTING.md`
- `packages/language-support/`
- `packages/cello-skill/references/SPEC.md`
- `LICENSE`
- `NOTICE`

The installed CLI must print the root package version. Distribution checks also execute the first README workbook and verify its calculated results.

## TypeScript 7 Compatibility

The root toolchain intentionally installs two compiler packages during the TypeScript
7.0 transition:

- `@typescript/native` aliases TypeScript 7 and provides the `tsc` executable used by
  builds and typechecks.
- `typescript` aliases `@typescript/typescript6` and provides the TypeScript 6
  programmatic API currently required by `typescript-eslint`.

This is Microsoft's supported side-by-side configuration, not a version override.
TypeScript 7.0 does not expose the compiler API consumed by typed lint tooling.

Track upstream support in
[typescript-eslint#10940](https://github.com/typescript-eslint/typescript-eslint/issues/10940).

Revisit this arrangement when `typescript-eslint` supports TypeScript 7.1 or a later
stable API. At that point, remove the `@typescript/native` alias, restore `typescript`
as the current stable compiler, regenerate the lockfile, and require `tsc --version`,
`npm run typecheck`, `npm run lint`, and `npm ls` to pass without peer errors.

## CI Checks

- **Quality gates** runs uncached `npm ci`, documentation/license drift checks, formatting, zero-warning lint, all TypeScript projects, root/extension tests, package build, playground build, and extension compile on pull requests and `main`.
- **Performance and size budgets** gates normalized latency and attributed npm, browser, playground, renderer, and VSIX size regressions on pull requests, `main`, schedules, and manual runs.
- **Coverage and production audit** enforces global and critical-module coverage floors and blocks high-severity npm production dependency advisories and checks the locked Rust dependencies against RustSec on pull requests, `main`, schedules, and manual runs.
- **Native core contracts and host integration** runs Cargo tests, historical semantic goldens and native CLI/WASM integration and measurements; no TypeScript reference implementation is built.
- **Cross-browser release matrix** runs Chromium, Firefox, and WebKit on pull requests, `main`, schedules, and manual runs.
- **VS Code extension host** runs the real-host activation, formatting, diagnostics, preview, external-refresh, and path-denial smoke suite under Xvfb.
- **Distribution artifacts** verifies clean npm/browser/CLI consumers and package, deployment-header, VSIX-content, and isolated VSIX-install contracts on every candidate.

No dependency cache is configured until uncached installation has proven stable. These job names are intended to be used directly for branch protection.

Production dependency findings are evaluated under the severity policy above; consult the current run rather than assuming a historical audit is still valid.

## Publish through GitHub Actions

### One-time npm configuration

In the settings for `@nachoggodino/cello`, add a GitHub Actions [trusted publisher](https://docs.npmjs.com/trusted-publishers/). Use owner `nachoggodino`, repository `cello` and filename `release.yml`. Leave the environment empty. Allow direct `npm publish`. Separate dist-tag management and long-lived npm tokens are unnecessary.

### Approving a release

1. Open a PR from `release/X.Y.Z` into `main` in this repository. Use a stable version higher than npm's `latest`. The distribution job tests the installed archive and runs `npm publish --dry-run` without publishing credentials.
2. Review the changelog and CI evidence. **Squash merging with the release title authorizes public distribution.** Start the squash commit title with `Release @nachoggodino/cello ` followed by the version, for example `Release @nachoggodino/cello 0.3.0 (#16)`.
3. Wait for the push CI on the merge commit, then check the [Release run](https://github.com/nachoggodino/cello/actions/workflows/release.yml). Keep that commit at the tip of `main` until publication finishes.

CI retains the exact tested tarball, its SHA-512 integrity, the commit and release notes for 14 days. The Release workflow accepts only a successful main push from the CI workflow, checks the matching merged PR and downloads that run's artifact. The npm job uses OIDC, checks the public registry and installs the pinned version in a temporary project. Only after these checks can a separate job create `vX.Y.Z` and the GitHub release at that commit.

### Recovery

If a check fails, inspect the failed step. Correct configuration or a transient issue, then rerun the failed jobs on the same release run. The workflow reuses an existing npm version only when its registry integrity matches the candidate. A different archive, conflicting tag or unexpected latest version stops the process. Never overwrite a release or move a tag. If an already published package needs changes, prepare a new version.

## VS Code extension releases

The extension ID is `nachoggodino.cello-vscode` in both registries. It has independent versions and Git tags (`vscode-vX.Y.Z`). The npm publish workflow and specification versions are unchanged.

### One-time authentication

Both registries support GitHub Actions trusted publishing with OIDC. No permanent GitHub secrets or repository variables are required. The workflow file is `release-vscode.yml` and the publishing environment is `vscode-publish`.

1. In [repository Settings → Environments](https://github.com/nachoggodino/cello/settings/environments), create `vscode-publish`. Under Deployment branches and tags select **Selected branches and tags**, and allow only the branch `main` (not tags). Optionally add a required reviewer; if you are the sole maintainer, do not enable Prevent self-review. This environment must exist and be restricted before registering either trusted publisher.
2. Sign in with the Microsoft account managing the existing [Marketplace publisher](https://marketplace.visualstudio.com/manage/publishers/). Select publisher `nachoggodino` → Trusted Publishing → Create. Set policy name `Cello VS Code release`, repository owner `nachoggodino`, repository `cello`, workflow `release-vscode.yml`, environment `vscode-publish`. Select Create. Do not create a replacement publisher or PAT. See [Microsoft's publishing guide](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#publish-with-github-actions-and-trusted-publishing).
3. For Open VSX, create an [Eclipse account](https://accounts.eclipse.org/user/register) with your GitHub username. Sign into [Open VSX](https://open-vsx.org/) with GitHub, then avatar → Settings → Log in with Eclipse → Show Publisher Agreement. Read and accept the agreement if you consent. See the [publishing guide](https://github.com/eclipse-openvsx/openvsx/wiki/Publishing-Extensions).
4. If [the namespace](https://open-vsx.org/namespace/nachoggodino) does not exist, create it using the one-time token described below. Request ownership using the namespace-claim form at [EclipseFdn/open-vsx.org](https://github.com/EclipseFdn/open-vsx.org/issues/new/choose); include the namespace, your Open VSX profile and the repository as evidence. Creating the namespace alone grants contributor access, not ownership.
5. Open VSX requires at least one active extension version before an OIDC registration can be created. If the extension does not exist yet, bootstrap it with the verified candidate below. After the first version is visible and namespace ownership has been granted, open [Settings → Trusted Publishers](https://open-vsx.org/user-settings/trusted-publishers), choose namespace `nachoggodino`, extension `cello-vscode` and GitHub Actions. Enter owner `nachoggodino`, repository `cello`, workflow filename `release-vscode.yml`, environment `vscode-publish`. See [Trusted Publishing](https://github.com/eclipse-openvsx/openvsx/wiki/Trusted-Publishing). The workflow uses `ovsx@1.5.0 --trusted-publishing`; no PAT is stored in CI.

#### Initial Open VSX publication only

Do this only after explicitly approving the first public release. The namespace and extension did not exist when this workflow was introduced. Open VSX's official first-publication method requires a personal access token. Generate a dedicated token under [Settings → Access Tokens](https://open-vsx.org/user-settings/tokens), keep it only in your local shell and revoke it immediately afterward. Do not enter it into GitHub or include it in command arguments or shell history.

Download the `vscode-release` artifact from the successful **main push** CI run selected for the release, extract it, and verify:

```sh
sha256sum -c SHA256SUMS
unzip -tq cello.vsix
```

Check `manifest.json` against the approved commit and version. In a Bash shell, enter the token at the hidden prompt:

```sh
read -r -s -p "Open VSX bootstrap token: " OVSX_PAT; echo
export OVSX_PAT
# Only if the namespace does not exist:
npx --yes ovsx@1.5.0 create-namespace nachoggodino
# Only if the approved version is not yet published:
npx --yes ovsx@1.5.0 publish cello.vsix
unset OVSX_PAT
```

Revoke the token via Open VSX Settings. Confirm the extension at [Open VSX](https://open-vsx.org/extension/nachoggodino/cello-vscode), complete the ownership and trusted-publisher registration, then launch the release workflow for the same CI run and version. It verifies the already-published Open VSX bytes and does not upload them again.

### Prepare and approve ordinary extension releases

1. Create a version PR from current main, e.g. `vscode-release/0.2.0` (not `release/X.Y.Z`, which is reserved for npm). Set `npm version X.Y.Z --workspace cello-vscode --no-git-tag-version`, verify the root lockfile's extension version and add a matching `## X.Y.Z` section to `apps/vscode/CHANGELOG.md`. Review the extension README and public metadata.
2. The existing CI distribution job builds the extension from source (no registry dependency on Cello), verifies package contents, compares the WebAssembly module, installs the VSIX in an isolated VS Code profile, and retains that exact VSIX, manifest, checksum and changelog as `vscode-release` for 30 days. PR artifacts are dry-run evidence only; no publish job runs from ordinary commits or PRs.
3. After approval, merge the PR and wait for every job in the main push CI to succeed. Open its run and record the numeric run ID and commit SHA. Inspect the artifact. Do not rebuild it locally for publishing.
4. Open [Actions → Release VS Code](https://github.com/nachoggodino/cello/actions/workflows/release-vscode.yml), select Run workflow on `main`, and enter that CI run ID and the extension version. Approve the `vscode-publish` environment if required. The workflow accepts only successful push CI from main in this repository, verifies the candidate's commit, identity, version and SHA-256, then sends the same archive to both stores with OIDC.
5. Check the [Marketplace listing](https://marketplace.visualstudio.com/items?itemName=nachoggodino.cello-vscode), [Open VSX listing](https://open-vsx.org/extension/nachoggodino/cello-vscode) and GitHub release `vscode-vX.Y.Z`. Registry checks must match the candidate checksum. GitHub attaches the checked VSIX and checksum and explicitly leaves the npm release as Latest.

The workflow uses separate publishing jobs so a failure in one registry does not cancel the other. The GitHub release is created only after both confirm the expected version and exact hash.

### Recover from a partial extension release

Rerun the failed jobs with the original workflow run, or dispatch the same successful CI run ID and version again. Already-published versions are skipped only if the stored bytes match the candidate (Marketplace's VSIX SHA-256 property or Open VSX's downloadable archive). A version with different bytes, a conflicting tag, or a newer published version blocks publication. The release step verifies any existing assets and attaches missing assets without overwrite. Never delete or overwrite a version to retry; if code or candidate bytes change, increment the extension version. Finish recovery within the 30-day artifact retention period; do not rebuild an expired partial release. If it has expired, recover the original verified archive from a trusted retained copy or prepare a new version.

## Release Candidate Evidence

Before publishing, attach the CI run that proves all gates above and record the
candidate versions and commit SHA in the release notes. Also perform this short manual
smoke pass against the produced artifacts:

- Install the npm tarball in an empty Node project; parse, validate, render, and run the CLI help/error paths.
- Open the deployed playground on desktop and mobile; edit in source and visual modes, switch sheets, undo/redo, copy/paste, and confirm preview refresh.
- Install the VSIX into an empty VS Code profile; open a `.cel` file and confirm highlighting, formatting, diagnostics, preview refresh, and safe external-source failure.
- Inspect the npm tarball and VSIX lists for `LICENSE` and `NOTICE`, and for absence of plans, lockfiles, TypeScript sources, VSIX source maps, and development directories.
- Confirm the deployed playground serves the security headers in `vercel.json` and publishes no source maps.
