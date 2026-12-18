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
- `packages/write-cel-code-skill/references/SPEC.md`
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

## Publish the verified package

The CI workflow runs checks only. After merge, check out the exact green `main` commit in a clean working tree. Verify the SHA and candidate version before packing. The `prepack` hook compiles the package and runs the smoke suite.

```sh
git rev-parse HEAD
npm ci
VERSION=$(node -p "require('./package.json').version")
TARBALL="./nachoggodino-cello-$VERSION.tgz"
npm pack
npm login
npm whoami
npm publish "$TARBALL" --access public --tag latest --dry-run
```

Review the package contents and record the evidence below. For a stable release, publish the same archive with a maintainer account and complete the npm authentication prompt. Do not reuse a published version. Use a separate distribution tag for prereleases.

```sh
npm publish "$TARBALL" --access public --tag latest
npm view "@nachoggodino/cello@$VERSION" version dist.integrity
npm view @nachoggodino/cello dist-tags
```

After verifying the registry version and integrity against the pack output, tag that same commit and create the GitHub release from the changelog.

```sh
git tag -a "v$VERSION" -m "Cello $VERSION"
git push origin "v$VERSION"
```

If shipping the extension, verify and publish its VSIX separately from its own approved commit.

## Release Candidate Evidence

Before publishing, attach the CI run that proves all gates above and record the
candidate versions and commit SHA in the release notes. Also perform this short manual
smoke pass against the produced artifacts:

- Install the npm tarball in an empty Node project; parse, validate, render, and run the CLI help/error paths.
- Open the deployed playground on desktop and mobile; edit in source and visual modes, switch sheets, undo/redo, copy/paste, and confirm preview refresh.
- Install the VSIX into an empty VS Code profile; open a `.cel` file and confirm highlighting, formatting, diagnostics, preview refresh, and safe external-source failure.
- Inspect the npm tarball and VSIX lists for `LICENSE` and `NOTICE`, and for absence of plans, lockfiles, TypeScript sources, VSIX source maps, and development directories.
- Confirm the deployed playground serves the security headers in `vercel.json` and publishes no source maps.
