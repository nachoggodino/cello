# Contributing

## Ground rules

- [BYLAWS.md](BYLAWS.md) describes the design principles.
- [SPEC.md](docs/SPEC.md) defines syntax and behavior. [SYNTAX.md](docs/SYNTAX.md) teaches the format through worked examples.
- Prefer additive, test-backed changes.

## Setup

Use Node.js 24 or later and npm from the repository root. The VS Code workspace builds directly from these sources and shares the root lockfile.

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
   - Review the authoring reference after editing `docs/SPEC.md`. Run `npm run docs:sync` and `npm run docs:check`.
   - `npm run rust:wasm` builds both the core and the standalone projection from the same Rust engine.
4. Record public changes under `Unreleased` in `CHANGELOG.md`. Reserve version bumps for a [release branch](docs/RELEASE.md).

## Acceptance checklist

- Tests pass locally.
- New behavior is covered by tests.
- Specification compliance checked for affected rules.
- The changelog covers public changes.
- No unrelated refactors mixed in.
