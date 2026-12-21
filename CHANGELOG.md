# Changelog

All notable changes to this project will be documented in this file.

This project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Unreleased

## 0.4.0 - 2026-12-21

### Visual editing

- Set units and decimal places, choose text and background colors, split merged cells and remove rows or columns.
- Insertions and deletions in Visual and the editor API now adjust positional references and ranges across sheets. A deleted cell reference becomes `#REF!`. Named column references keep their names. Manual source edits remain literal.
- Clearing an override restores its column default. Partial modifier edits and default edits stay separate from the header. Each confirmed color change takes one undo step.

### Workbench

- Added light and dark themes, grouped formatting controls, a resizable Split view and compact actions for Source and Preview.
- Improved registry verification after publishing with bounded retries for transient read failures.

## 0.3.0 - 2026-12-19

### Breaking changes

- Raised the minimum Node.js version from 22 to 24.
- Replaced standalone core functions with `createCelloRuntime(bytes)`. The package exports the compiled module at `@nachoggodino/cello/cello-core.wasm`. See the [public API](docs/PUBLIC_API.md).
- Removed whole-workbook serializers and `cello serialize`. Use `formatSource` for layout changes and editor commands for source-preserving edits.
- Narrowed the public editor exports to runtime, session, command and view APIs. The React views now share an editor session.

### Added

- Bundled the official `cello` agent skill with standalone references and CLI-validated examples.
- Added `.cello` as a fully equivalent workbook extension while retaining `.cel` as the default.

- Added direct Playground links to example workbooks, an interactive Git diff for infrastructure costs, and a complete responsive syntax cheat sheet with engine-validated examples.
- Saved `@view` filters and stable sorting, independent transient views and interactive HTML controls. Activating a view preserves the underlying rows.
- A shared Workbench with source, split, preview and visual editing in the Playground and VS Code. Added scoped formatting, independent undo histories and live diagnostics.
- Structured diagnostic codes, an explicit Node adapter for external inputs and versioned editor commands.
- A [syntax guide](docs/SYNTAX.md) with worked examples and a shorter set of [Bylaws](BYLAWS.md).

### Changed

- Moved parsing, source mapping, reference translation, editing, history, views and table rendering into Rust. Browser and Node hosts use WebAssembly. HyperFormula remains the formula evaluator.
- Fit and Wrap now toggle effective settings, including inherited defaults. See [command replay](docs/PUBLIC_API.md#command-replay).
- Refined the Playground navigation and editor layout for desktop and mobile, with filenames in the example selector, centered view switching, a concise syntax reference and compact ribbon controls.
- Updated the TypeScript toolchain and consolidated the VS Code workspace lockfile. The extension builds against local sources before npm publication.
- Added browser, extension-host and isolated package checks, command preservation tests, dependency audits, license verification and performance budgets.

### Fixed

- Preserved quoted text, literal imports and numeric JSON edits including exponent notation. Bare aggregate arguments now include only preceding data rows.
- Protected edits from row changes during filtering. Preserved untouched JSON fields and reported unsupported multiline delimited fields.
- Corrected filtered copies, fitted columns, merged ranges and empty cells. Reduced repeated work for large tables and improved HTML rendering.

## 0.2.0 - 2026-07-28

- Reorganized the repository into `packages/` and `apps/`, with published package entry points now built from `packages/core`, `packages/cli`, `packages/editor-core`, and `packages/editor-react`.
- Added `@nachoggodino/cello/editor-core` for source-preserving workbook models, editor commands, selectors, serialization helpers, and evaluation helpers.
- Added `@nachoggodino/cello/editor-react` and `@nachoggodino/cello/editor-react/styles.css` for the React visual editor package.
- Added the visual editor experience to the playground, including selection-aware editing, formatting controls, tone/layout controls, formula editing, clipboard support, and unit coverage.
- Added persisted layout syntax and rendering for sheet, row, and column sizing controls, including `columns:fit`, `rows:wrap`, width/height presets, and `@tone`, `@width`, and `@height` aliases.
- Expanded renderer presentation support with shared color, display, layout, and presentation helpers used by both the core renderer and editor packages.
- Moved reusable language-support assets to `packages/language-support` and updated the VS Code extension build to copy grammar/configuration files from that package.
- Moved examples to `docs/examples`, added a layout-controls example, and updated docs, tests, Docker, and Vercel configuration for the new project layout.
- Added package smoke coverage to verify the published editor entry points and stylesheet are included in the npm tarball.

## 0.1.1 - 2026-05-26

- Added literal column defaults in `@defaults` rows. Defaults that start with `=` are formulas; other defaults are parsed as literal values.
- Added formula result modifiers, so cells such as `=SUM(Amount)[$][2d]` render formatted computed values.
- Added single-row named column references such as `=Units[2]`, `=Orders!Units[2]`, and `=!!Units[2]`.
- Clarified HyperFormula `COUNT` vs `COUNTA` semantics and added parser, evaluator, renderer, serializer, and e2e coverage for the new formula/default behavior.
- Expanded `cello` skill references with literal defaults, formula result formatting, single-row named references, and a curated HyperFormula function guide.
- Included the bundled Cello authoring skill in the npm package contents so it can be updated from the published package.

## 0.1.0 - 2026-05-15

- Initial public package metadata for `@nachoggodino/cello` as a GPLv3 package.
- Added parser, HyperFormula-backed evaluator, validator, renderer, serializer, and live preview CLI commands.
- Added `.cel` examples and test coverage for API, CLI, parser, evaluator, renderer, serializer, and validator behavior.
