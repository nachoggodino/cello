# Cello Rust core migration

## Decision and scope

The eventual goal is **one Cello semantic core in Rust**, compiled natively for CLI consumers and to WebAssembly for JavaScript hosts. HyperFormula remains the single spreadsheet evaluator; JavaScript hosts retain filesystem/network capabilities, locale collation, formula evaluation and the UI. BYLAWS and the public TypeScript implementation are the compatibility oracle until cutover.

This branch is a pre-integration migration, not a release. Main, npm and VS Code packaging are unchanged. The playground now loads Rust by default and consumes canonical Rust document snapshots for supported source edits and visual commands, and supplies revision-bound semantic-only ASTs directly to the HTML preview, visual HyperFormula evaluation and HTML download. No TypeScript source parse occurs on these supported paths. The TypeScript parser remains a temporary fallback for unsupported documents; the UI projection and command postconditions remain in TypeScript. This is a cutover seam, not a second production engine. Definitive integration and removal of the displaced TypeScript paths belong in this branch before merge. Do not merge until the release gates below are met.

## Canonical implementation

- `semantic.rs`: one semantic parser and typed workbook; `document.rs`: source map, canonical formatter, patch planning and owned parsed document.
- `retained.rs`: authoritative session with atomic commands, revisions, delta history and revision-bound computed values/collation. Source typing and visual commands share one mode-scoped delta stack; grouped source typing, undo/redo, mode switching, history limits and external reset match the reference store. The browser delegates history to the same parser-independent byte-delta engine over lossless UTF-16LE, including malformed/incomplete input, and disables speculative document history. Existing startup edits are transferred on WASM initialization; the reference snapshots are then released.
- `foreign.rs`, `views.rs`, `projection.rs`, `render.rs`: core features, not independent engines.
- `incremental.rs`: one adaptive incremental document; each explicit native sheet stores either a full parsed region or internal independent row blocks. `row_blocks.rs` is private implementation detail. Stateful syntax selects whole-sheet storage, without duplicating the live AST. The retained session now selects either full or partitioned storage. Source replacement, viewport operations and single-sheet compact scalar/token commands can remain partitioned. The same canonical patch planner and semantic postconditions are applied to touched blocks. Pretty or unsupported structural commands and global queries still promote to the canonical full model. Viewports and full document snapshots serialize directly into the host response without intermediate JSON parsing or a second AST. Full and partitioned storage use the same row/sheet/map writers, with coordinate rebasing at emission; snapshot export is revision-bound and does not promote or reparse the document. A semantic-only workbook export avoids source/map serialization for evaluator and renderer consumers. The same session handle, revisions and history apply in either mode. Source snapshots are borrowed for full storage and reconstructed for partitioned storage; no duplicate retained workbook or source copy. Remaining work: extend direct command planning to additional layouts and sheets, and additional direct mutations. Computed snapshot validation, saved rules, literal/evaluated filters and collation now operate directly over full or partitioned rows without promotion, with global formula addresses resolved at the storage boundary.
- `wasm.rs`: private transport for the canonical core. `packages/core/src/wasm/host.ts` is the shared typed host binding, used by the playground and Node/Chromium parity and performance tests. It owns allocation, UTF-8 transfer, session lifecycle, revision checks and the explicit host collation boundary. The two test adapters are re-exports, not independent implementations.

The first ASCII-only formatter, independent lexical scanner and equivalent JS prototype are retired. Their initial evidence is preserved in [historical run 49121619121](https://github.com/nachoggodino/cello/actions/runs/49121619121) and [run 49122536446](https://github.com/nachoggodino/cello/actions/runs/49122536446). Current tests use the semantic parser/formatter, including WASM output and idempotence. The last full green before consolidation was [49151283893](https://github.com/nachoggodino/cello/actions/runs/49151283893).

## Remaining pre-integration work

| Area | Remaining compatibility work |
| --- | --- |
| Editor | Default declarations and structural provenance, header edits (existing inherited cells, omitted cells, modifier-preserving content/raw updates and merged anchors now use native commands), structural expansion of paste, vertical merge crossing, row/column modifiers (sheet layout and formula-preserving row/column insertion now use native commands), additional saved-view commands (creation now uses the canonical Rust command and syntax emitter), comments/CRLF for every structural change; complete removal of the pre-initialization TypeScript history fallback. |
| Parser | Full tolerant recovery and diagnostic parity, foreign duplicate-identity and external-source edge cases; native sheet and alias NFC collisions preserve declarations and emit structured errors. Empty declaration names and invalid aliases emit recoverable warnings; unknown sheet modifiers and first-format selection match the reference parser. No silent acceptance of invalid or unsupported source. |
| Calculation boundary | HyperFormula stays. Preserve formula text, header translation and complete typed computed snapshot/diagnostic contracts, including formula errors and stale revisions. Evaluated projection now uses the same collation path as literal projection, with cache invalidation when a computed snapshot changes. The visual editor uses the retained WASM projection for both rendering and selection reconciliation; only complete revision-bound HyperFormula results cross the boundary. Unsupported inputs retain the temporary reference fallback. |
| Incremental storage | Direct command/compute/projection support over the unified partitioned storage; promotion is a correctness fallback, not the final performance path. Benchmark real edit + viewport, not just parsing. |
| Renderer / CLI | Native evaluate/validate/render now parse in Rust and pass the AST through stdin to the existing HyperFormula/render host (no source reparse). Literal-only unambiguous evaluate/validate run without Node. Rust body rendering now handles colors, aliases, numeric display (exact IEEE-754 rounding), fit-measure rows, dimensions and hosted table metadata. Static, hosted and standalone workbook bodies use the same Rust renderer; the playground preview and HTML download consume its output after HyperFormula evaluation. The HTML shell, nonce and standalone interaction controller are still host integration. Live serve reload, external-source capability and packaging remain to migrate. |

## Exit gates

1. All repository fixtures and public command contracts pass against TypeScript (the self-contained corpus is now a strict regression gate; only the two host-input fixtures may be skipped in the no-host run), including malformed input, diagnostics, source maps, exact formatted source, undo/redo and external-source authority.
2. One canonical session/storage model and one host binding; no unused prototype engines or unrelated performance experiments. HyperFormula remains authoritative.
3. End-to-end representative native and Chromium workloads, including initial load, steady-state editing, formatting, view changes and transfer costs; compare peak RAM/CPU and artifacts. No claim based on a narrower grammar or a cached operation vs a fresh calculation.
4. Existing application regression and Rust differential CI green; security review and multiplatform build/distribution checks before definitive integration.
5. Present a reviewable diff and migration decision to the maintainer. Switch the default backend inside this branch once parity is demonstrated; remove the temporary opt-in and displaced implementations. Do not merge automatically.

## Reproduce

Run the branch [Rust experiment workflow](../.github/workflows/rust-experiment.yml), which records the reference baseline and canonical Rust tests/benchmarks. Locally use Node 24, stable Rust, the wasm32-unknown-unknown target and Chromium:

```sh
npm ci
npm run build
cargo test --locked --manifest-path packages/core-rust/Cargo.toml
cargo build --release --locked --manifest-path packages/core-rust/Cargo.toml
cargo build --release --locked --lib --target wasm32-unknown-unknown --manifest-path packages/core-rust/Cargo.toml
mkdir -p rust-experiment-results
node tests/performance/rust-semantic.mjs
node tests/performance/rust-document.mjs
node tests/performance/rust-editor.mjs
```

[Historical experiment log](RUST_EXPERIMENT.md) is evidence, not the current backlog.

- Retained HTML rendering now traverses the same sheet/row partitions as projection, without promotion, reparsing, or a duplicate AST. Native tests compare full and partitioned output including evaluated formulas across block boundaries.

- Native CLI render uses a single host process: Rust sends the semantic AST, HyperFormula returns only addressed scalar formula results, Rust emits the escaped interactive body, and Node adds the shared HTML shell and output handling. No TypeScript body renderer runs on this path.

- Native cell/row modifier operations (toggle, replace, color, tone, wrap and height) and style-preserving range clear use atomic Rust commands. Column modifiers and header/default declarations remain separate structural work.

- Native parser now recovers unfinished pipe rows and wrong-scope formula modifiers; source maps retain omitted-token provenance and formatting rejects incomplete rows rather than discarding the last value. The browser test requires Rust parsing of unfinished input, not a TypeScript fallback.

- Native header and column commands use the same Rust modifier semantics, with header creation for sheets without declarations, formula-header updates, width aliases and first/last header scope. Header insertion with inherited defaults and extending header widths remain guarded.

- Merge and unmerge commands use a single geometry resolver shared with parsing; chained horizontal/vertical anchors and formula restoration are checked against the reference AST and undo/redo.

- Default declaration creation and updates in an explicit header section use native source planning; changes that would alter inherited data still fail the complete semantic postcondition, matching the existing public editor contract.

- The editor WASM adapter is shared by editor-core hosts; the playground owns only fetching and initialization. Native source mapping no longer allocates a second token vector per ordinary row. Duplicate normalized names are recovered with identity diagnostics across native and foreign sheet formats.

- The shared WASM host accepts explicit, bounded external input contents and resolved paths for document parsing. It has no filesystem or network imports, rejects duplicate supplied paths, and shares the native external parser. Retained external sessions and host-level tolerant error diagnostics remain open.

- The playground no longer has an engine-selection query flag. Development and production builds compile and include the same WASM asset (`cello-core.wasm`); the build requires stable Rust and the `wasm32-unknown-unknown` target. Browser CI runs the normal application suite with Rust initialized, and distribution checks require the valid WASM artifact. The deployment CSP permits WASM compilation, not JavaScript eval. Temporary unsupported-input and command fallback remains until full parity and removal of the displaced implementations.

- Verified native scalar mutations now return their revision-bound parsed snapshot directly to editor-core. The native scalar postcondition proves unchanged geometry, modifiers, headers and unrelated cells; successful mutations bypass the TypeScript reducer and full persisted-workbook comparison. Complex commands retain the differential cutover guard.

- npm build packages the same canonical WASM artifact. `@nachoggodino/cello/runtime` initializes it from explicitly supplied bytes and provides source parsing, formatting, validation, HTML rendering, and disposable editor sessions. The existing public entrypoints still serve reference parity and unsupported cases during the cutover. The package smoke test exercises the installed entry and asset rather than an experimental host.

- VSIX compilation includes the same canonical WASM artifact. VS Code initializes the runtime on activation and uses it for native diagnostics, formatting and HTML previews; workspace-controlled external-source resolution continues through the reference fallback. Preview tests load the actual module. Size budgets explicitly account for the additional shared artifact during cutover, pending measurement of the final distributions.

- The hosted preview now projects filters and sorts over its retained, evaluated Rust workbook using the exact HyperFormula results from the corresponding render. The frame carries a local revision marker to prevent stale DOM/workbook mismatches. The existing DOM adapter is retained for standalone and unsupported fallback paths; the hosted native projection no longer evaluates its filters and sorts in JavaScript.

- Verified full-source formatting performs its semantic comparison within the canonical Rust core, shared by WASM and native CLI, without transferring two complete ASTs. Runtime rendering, hosted previews and downloads transfer an exclusively owned AST to HyperFormula without deep cloning it. The published-runtime benchmark measures full session source typing, scalar commands, formatting, document parse and HTML with/without formulas in isolated Node processes; it checks identical results and reports latency, CPU and peak RSS rather than claiming native-only speedups as end-to-end gains.
- Distribution run 49234641091 validated the actual npm installation and VSIX, including identical WASM bytes. The existing browser size caps were exceeded at editor-core 90,922 B and React static 178,246 B. The explicit intermediate caps of 92,000 B and 180,000 B reflect the temporary cutover code; they must be reconsidered when the duplicate reference implementations are removed.

- Session-backed visual evaluation, hosted HTML preview and HTML download share one revision-bound HyperFormula calculation. Only addressed values and evaluation diagnostics survive the calculation; subsequent consumers use the retained renderer and do not request another AST. A new source or refreshed backend invalidates the result. The HyperFormula instance is explicitly destroyed even when extracting a result throws. This is a calculation-lifecycle improvement, not yet incremental HyperFormula updates or viewport-only editing.

- Retained sessions export a calculation-specific projection through the revision-checked WASM ABI. The shared semantic row serializer omits presentation, modifiers, source text, source map and alias declarations; Rust reports identity ambiguity before evaluation, and literal-only workbooks transfer no cells. The same HyperFormula engine handles full public ASTs and compact calculation input. Playground and npm rendering prefer this projection. Differential tests compare both storage modes, values, diagnostics and the no-formula/stale-revision contracts, and report transfer size.

- Session source updates, sheet navigation, diagnostics and saved-view reconciliation consume a small retained Rust summary rather than a full AST/source map. The full editor projection is materialized lazily only for consumers that still require it, and old immutable snapshots use an isolated Rust parse instead of replacing the current handle. The source and preview path no longer needs the full editor snapshot for supported documents; the visual grid still needs viewport-based migration. The same canonical diagnostic writer is shared by summary and full export.

- Verified native scalar mutations publish source and retained metadata without exporting either full AST/source map. Existing materialized visual projections share all unaffected sheets/rows/cells; the new cell comes from Rust's exact scalar postcondition. Source maps remain lazy and are rebuilt from the corresponding immutable revision only when requested. The session trusts Rust's verified formatter for retained documents, including rejection, instead of rechecking the same semantics in TypeScript. Custom formatters and unsupported cutover cases retain the checked reference path.

- Retained Rust handles now own a HyperFormula graph through a host-only calculation owner. Each formula projection is translated using the same evaluator; shape-compatible changes of up to 1,024 translated cells update the existing dependency graph in one HyperFormula batch. Structural changes, large edits, unchanged input revisions (volatile formula semantics), or failed updates rebuild the same engine. Literal/ambiguous documents and handle disposal release the graph. The compact input matrices are retained solely for exact change detection; no semantic AST survives evaluation. Differential tests compare incremental and fresh results, stale inputs, structural changes and graph release; the transfer still sends the full compact calculation projection until Rust supplies addressed calculation deltas.

- Verified scalar batches expose a revision-bound calculation delta from the canonical Rust cells, capped at 1,024 addressed values. Only consecutive revisions after a successful evaluation can reuse the graph via this ABI. The host applies those typed values directly to HyperFormula and retains only formula addresses/diagnostics and the graph's input matrices; formula metadata and references are unchanged by Rust's scalar postcondition. Other revisions use the existing complete calculation projection; stale requests materialize their own isolated revision. The same cell writer serves compact projection and deltas. Tests cover typed values, row-block rebasing, stale revisions, token edits, undo and exact evaluation parity.

- The revision-checked native viewport now returns canonical RowNode slices, including modifiers, typed values, formulas, source lines and merge geometry, using the same writer as full snapshots. Visual sheet metadata carries row counts, headers and merge flags. The retained editor loads sheet metadata independently of rows and materializes each sheet on demand in chunks of at most 1,000 rows, without a complete source map. Historical lazy reads open an isolated native handle rather than altering the current revision. Actual DOM virtualization and window-only rendering of the active sheet are still outstanding; the existing visual components still access all active rows.

- Canonical Rust calculation projections now resolve Cello's named references, workbook shortcuts, aggregate ranges, selectors and function aliases before HyperFormula receives them. A compact translated-formula map replaces formula-header context on the WASM transport. Both retained storage modes share the native translator, including reference warnings. HyperFormula continues to evaluate translated expressions; the TypeScript translator remains temporarily for the legacy public AST evaluation entry point and differential oracle. Direct translation and diagnostic parity tests supplement evaluated-result parity.

- Native CLI evaluate/validate/render now use the same Rust calculation projection and translated expressions as WASM. Node returns only computed cells and evaluation diagnostics; the native CLI assembles the public AST/validation output itself. A subprocess spy checks that the exact WASM calculation contract, not the original source or full AST, crosses the process boundary.

## Final cutover priorities

DOM virtualization is deliberately out of scope for this migration. Keep the existing per-sheet lazy projections; no virtualized grid or new scrolling dependency is required to make Rust canonical.

- The installed npm CLI and live server now initialize the packaged Rust runtime (the same WASM asset as the playground and VSIX) on demand. Source-based evaluation and validation use native calculation translations and typed values; validation only reads the summary and compact calculation projection. Native evaluation assembles computed values into the requested public AST without calling the reference translator. Reference fallbacks for unsupported parser options/external inputs and the legacy standalone package entry points are still pending removal.

- External file authority remains host-side: the native parser discovers only valid declared paths without performing I/O; the host resolves and authorizes paths, reads each file once per operation, and supplies bounded contents. WASM can retain an immutable external-input document using the same owned storage, calculation and renderer as any full document. Source-based npm/VS Code runtime parse, evaluate, validate and render use this path for supported external tables; malformed sources, custom limits and tolerant error recovery still use the explicitly temporary reference parser. Retained editor mutation of workbooks with external dependencies remains pending.

- Verified native structural commands now publish their own canonical result without first executing the TypeScript reducer or comparing two complete semantic workbooks. UI-level view locks compare the actual before/after geometry and restore the retained handle when rejecting a command. Tests compare exact source, projections, history and rejection against the reference; the temporary reducer remains only for commands the Rust planner does not yet support.

- Playground startup now awaits the shared WASM module before constructing the editor session. An initialization failure is explicit; it no longer silently opens a TypeScript editor. Native sessions activate the Rust history immediately at construction rather than building a provisional TypeScript history and migrating it after the first render. The delayed-backend refresh seam remains temporarily for compatibility tests and will be removed with the standalone reference editor.

- Compound editor batches execute against an isolated native handle, validate each leaf against the current native revision, and publish the final source atomically as one history entry. Supported batches bypass the TypeScript reducer; failed native planning does not publish intermediate mutations. Implicit native sheets support rename, sheet layout and appending a sheet by inserting the declaration with independently verified line rebasing.

- Verified range formatting is now a native UTF-16 span operation, sharing the full formatter and its semantic postcondition. Strict source runtime parsing checks canonical diagnostics rather than selecting the reference parser solely for strict mode. VS Code no longer selects a reference engine before initialization; its diagnostic debounce holds the native compact calculation projection, not a TypeScript AST, so formula diagnostics and references use the same Rust translation as CLI and preview. Authorized external data is not read again to finish the debounce.

- Native saved-view parsing recovers invalid, duplicate and incomplete rules with the same diagnostics, last-valid-rule semantics, default selection and source-map behavior as the reference. The command emitter uses the same grammar but rejects warnings, so malformed visual commands cannot publish a recovered view unintentionally.

- Unterminated quoted delimited rows recover in the native parser, preserving the partial field and subsequent rows while emitting the stable foreign-format diagnostic. The same row parser handles authorized external data and inline CSV/TSV/custom delimiters; strict runtime parsing rejects the canonical error rather than invoking a separate parser.

- Failed external reads and missing host authority now travel as explicit bounded failure inputs. Rust constructs the canonical diagnostic and read-only source-map entry, omits unsuccessful dependencies, and continues subsequent supported sheets. Native input validation still rejects unrelated, duplicate or mixed success/error capabilities. Invalid declarations, custom limits and editor mutations across external dependencies remain separate cutover cases.

- External declaration recovery now distinguishes invalid native formats, URL/extension rejection, arrows after rows and duplicate declarations. Rust preserves every source-map arrow, emits the stable error per rejected declaration and discovers later authorized requests independently. No invalid declaration grants host file access. Mixed imported/inline data and custom limit cases remain to be consolidated.
