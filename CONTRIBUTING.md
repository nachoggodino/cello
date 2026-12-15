# Contributing

## Ground rules

- `BYLAWS.md` is the source of truth for syntax/behavior.
- `docs/SPEC.md` must stay aligned with BYLAWS and implementation status.
- Prefer additive, test-backed changes.

## Setup

1. Install Rust stable and run `rustup target add wasm32-unknown-unknown`.
2. `npm ci`
3. `cargo test --locked --manifest-path packages/core-rust/Cargo.toml`
4. `npm run typecheck`
5. `npm test`

## Change workflow

1. Implement the change in the relevant package or app:
   - Semantic engine behavior: `packages/core-rust/src/`
   - Host capabilities and API transport: `packages/core/src/`
   - CLI behavior: `packages/cli/src/`
   - Playground/editor UI: `apps/playground/src/`
   - VS Code extension: `apps/vscode/src/`
2. Add or update tests in `tests/`:
   - Unit tests for edge/isolated behavior.
   - Integration tests for parse/evaluate/render and editor-command flows.
3. Update docs when behavior changes:
   - `docs/SPEC.md` (if public behavior changes)
   - `docs/COMPLIANCE.md`
   - Any relevant `docs/*.md`
   - Run `npm run docs:sync` after changing `BYLAWS.md`, then review both packaged skill references.
   - `npm run rust:wasm` builds both the core and the standalone projection from the same Rust engine.
4. Update release metadata when published behavior changes:
   - `CHANGELOG.md`
   - `package.json`
   - `package-lock.json`
   - `packages/core/src/version.ts`

## Acceptance checklist

- Tests pass locally.
- New behavior is covered by tests.
- BYLAWS compliance checked for affected rules.
- Changelog and package version are updated when release-facing behavior changes.
- No unrelated refactors mixed in.
