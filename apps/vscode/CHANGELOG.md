# Changelog

## Unreleased

## 0.2.0

- Set units and decimal places, choose text and background colors, and unmerge cells in Visual.
- Add or remove rows and columns in Visual with automatic updates to positional references and ranges. Manual source edits stay literal.
- Clear a cell override to restore its column default and undo each confirmed color change in one step.
- Restored the orange extension icon and matched the Workbench to the active VS Code theme.
- Updated the shared editor toolbar, split panes, preview and visual input handling.

## 0.1.0

- Added `.cello` as an equivalent workbook extension, with case-insensitive file recognition and preserved export names.

- Added the optional Cello Workbench with Source, Split, Preview and Visual views over the same VS Code document.
- Added Collapse Document alongside Format Document, plus formula diagnostics and refresh of external inputs.
- Bundled the Rust engine and local renderer directly from the repository. The build no longer depends on a previously published npm version.

- Moved the extension source into `apps/vscode`.
- Updated the extension build to copy the reusable grammar and language configuration from `packages/language-support`.
- Added syntax coverage for Cello alias directives and layout modifiers.
- Joined the root npm workspace and shared lockfile.
- Updated the VS Code engine, packaging, build, test, coverage, and TypeScript toolchain
  and removed the stale isolated dependency tree.
- Added live warning/error diagnostics for open Cello documents.
- Added real extension-host coverage for activation, language registration, formatting,
  diagnostics, preview lifecycle, external refresh, and traversal/symlink denial.
- Added the complete GPL license and bundled-component notice to the verified VSIX.

## 0.0.1

- Initial Cello VS Code extension scaffold.
- Added `.cel` syntax highlighting and language configuration.
- Added live rendered preview commands backed by the published `@nachoggodino/cello` package.
- Added workspace-relative external source support for preview rendering.
