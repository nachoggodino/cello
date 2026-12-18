# Architecture

## Canonical pipeline

Cello is a source-preserving format. Rust is the only semantic engine; HyperFormula is the only spreadsheet formula evaluator.

```text
.cel source + explicitly authorized external inputs
  -> Rust document / AST / source map / diagnostics
  -> retained document and revision-bound projections
  -> native formula translation -> HyperFormula -> computed scalar snapshot
  -> Rust view projection and HTML body
  -> host HTML shell, React grid or CLI output
```

All consumers use the same Rust parser, source provenance and command semantics. There is no TypeScript parser, reducer, fallback formatter or semantic reference engine.

## Native core

The crate at `packages/core-rust/` contains:

- `semantic.rs`: workbook semantics, tolerant parsing, source-independent typed values, modifiers, defaults, identities, headers, merge geometry and diagnostics.
- `document.rs`: UTF-16 source maps, source-preserving formatting and verified token/structural editing.
- `command.rs`: the editor command algebra, native validation, bounded range expansion and atomic nested batches.
- `retained.rs`, `history.rs`, `incremental.rs` and `row_blocks.rs`: retained source and semantic revisions, reversible history and incremental storage. Unsupported incremental shapes use the same canonical full parser; this is a storage strategy, not an alternative engine.
- `formula.rs` and `computed.rs`: named-reference translation and validation of revision-bound computed values. They do not evaluate spreadsheet formulas.
- `views.rs`, `projection.rs` and `render.rs`: saved-view syntax, filter/sort semantics, HTML body generation and layout.
- `foreign.rs`: bounded literal CSV/TSV/Markdown/JSON inputs and external resolution records.
- `wasm.rs` and `wasm_memory.rs`: explicit allocation, release, revision and handle contracts. `projection_wasm.rs` exposes the same projection logic in a compact standalone WASM build.

The canonical core is packaged as `cello-core.wasm`. The native command-line utilities are repository test/measurement tools, not separate published spreadsheet engines.

## Host adapters

- `packages/core/src/runtime.ts` initializes the native WASM asset and exposes source-based parse, format, evaluate, validate and render operations. Native handles close in `finally` blocks.
- `packages/core/src/wasm/host.ts` initializes the ABI; `abi.ts`, `document.ts` and `history.ts` own transport allocations and native handle lifetimes. The host cannot substitute a second implementation. The ABI uses a compact cell encoding for public parse operations: Rust supplies typed values and optional geometry/modifier/formula metadata, while the host reconstructs the public AST properties. Retained document and history handles have explicit terminal lifetimes. `external-inputs.ts` supplies only explicitly authorized I/O results, with bounded input and cached reads per operation.
- `packages/core/src/evaluator/` owns HyperFormula's JavaScript graph, using native calculation projections and revision-bound incremental deltas. Results and diagnostics return through the native contract. The host does not translate Cello references independently.
- `packages/core/src/renderer/` supplies the HTML shell, CSP and standalone DOM interactions. Standalone HTML embeds a compact WASM projection with no network or file capability; the host supplies Intl.Collator ranks and applies the returned row order.
- `packages/core/src/node.ts`, the Node CLI and VS Code supply explicitly authorized filesystem capabilities. Native external inputs are read-only and the parser decides which declarations may request them.

## Shared editor session

`packages/editor-core/src/` transports serializable commands to the native retained session and owns transient UI selection, active sheet and view configuration, subscriptions and host persistence. Rust validates and publishes source changes atomically. Batches publish one revision, and invalid or stale commands preserve source and history. Native history retains bounded reversible edits and separates source from visual undo/redo.

Metadata is read without exporting a full AST. Visual rows are projected on demand; the source map is materialized only for consumers that need it. The visual grid consumes canonical lexical cell content, defaults and merge spans. A verified scalar edit can update an existing presentation cache without rebuilding the entire projection. Active views are UI policy and never change source by themselves.

Old revision queries retain their exact authorized input snapshot. Each isolated handle closes after use. Disposal closes the retained document, history and HyperFormula graph and prevents lazy queries from reopening a disposed session.

`packages/editor-react/src/` renders source, preview and visual components over one shared session. React owns DOM selection, keyboard behavior, CSS presentation and measurement, never document parsing, source mutations or row sorting. CodeMirror history is disabled in favor of session source history.

The playground composes the shared React surfaces; VS Code and CLI use the same native runtime. None requires a legacy implementation or migration flag.

## Verification

The [specification](SPEC.md) defines the format. Cargo tests exercise native semantics and state transitions. The public runtime, command, browser, CLI and distribution suites exercise the actual host contracts. Frozen historical AST and source-map expectations live in `tests/fixtures/semantic-goldens.json`; the original parser is available only in Git history. Benchmarks and size budgets are documented in [PERFORMANCE.md](https://github.com/nachoggodino/cello/blob/main/docs/PERFORMANCE.md). See [RELEASE.md](https://github.com/nachoggodino/cello/blob/main/docs/RELEASE.md) for the release checks.
