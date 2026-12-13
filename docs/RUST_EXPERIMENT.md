# Rust core experiment — historical phases

Historical development log. Current scope and supported contracts are in [RUST_MIGRATION.md](RUST_MIGRATION.md). Phases 1 and 2 have been retired: their code and benchmarks remain available at the historical commits below. Do not use their restricted-grammar numbers as production performance claims.

## Decision policy

Select the best architecture based on correctness, measured latency, CPU, peak memory, artifact size and portability. Migration cost is not a reason to preserve TypeScript if Rust is materially better. BYLAWS and public behavior remain normative.

## First slice

The dependency-free Rust prototype implements compact and pretty formatting of a deliberately limited subset: a single explicit native sheet, plain ASCII cells, an optional initial header, comments and blank lines. Unsupported syntax is rejected. This is not a complete parser, source map, or production formatter. It avoids building the semantic AST, so results against the current full TypeScript formatter represent potential headroom, not an isolated language speedup.

Run:

```sh
npm ci
npm run build
cargo test --locked --manifest-path packages/core-rust/Cargo.toml
cargo build --release --locked --manifest-path packages/core-rust/Cargo.toml
node tests/performance/rust-experiment.mjs
```

The Linux comparison requires GNU time. The branch CI also records the existing runtime baseline. Exact output and idempotence are checked against the public TypeScript formatter before timing. Each engine runs in a separate process with five warmups and 30 measured operations. Reports include p50/p95/p99, process peak RSS and total user + system CPU (including process initialization and warmups). The largest default fixture is 100,000 data cells. RSS includes the runtime and is not equivalent to allocator-only memory. The native comparison says nothing yet about WASM startup or host crossings.

## Next experiments

1. Profile and optimize TypeScript; compare the same limited algorithm in both languages.
2. Implement the complete BYLAWS parser, source maps and formatter in Rust; compare AST, diagnostics and UTF-16 offsets with TypeScript across the existing corpus and generated edge cases.
3. Benchmark the same implementation compiled to WebAssembly, including initialization, JS boundary costs and browser memory. Keep state in the engine where appropriate.
4. Port source-preserving editor operations and semantic verification; test Unicode, CRLF, defaults, merges, history and stale revisions.
5. Evaluate native CLI and formula engines, including incremental evaluation, dependency graphs, errors and compatibility. Do not remove HyperFormula without differential evidence.
6. Measure browser responsiveness, bundle size, native binary size and large-workbook memory; test Linux x64/ARM64, macOS and Windows before choosing a final design.

Do not merge this slice or change public behavior based solely on a partial prototype.

## Phase 2

The independent lexical scanner now emits line and pipe positions in UTF-16, tested across the existing CEL fixture corpus, including CRLF and non-BMP Unicode. The differential check compares native row and explicit cell token spans to the existing parser. It is not a semantic parser and does not resolve defaults, modifiers, references, or diagnostics.

The same plain formatter is compiled to wasm32-unknown-unknown with a minimal experimental ABI. The host checks output equality and rejects unsupported syntax; it explicitly releases input and output allocations. Compare native Rust, equivalent restricted JavaScript and WASM in Node and real Chromium. WASM timings include UTF-8 encoding, copying, execution and decoding. Linear memory capacity is not total browser RSS; it is reported separately. This isolates algorithmic savings from language/runtime effects more closely than phase 1, without claiming full semantic equivalence.

## Phase 3

A native-sheet semantic parser builds typed workbooks with headers, rebinding, defaults, formula tokens, modifiers, merges and inferred values. It rejects unsupported directives, foreign sheets, identity ambiguity and diagnostic recovery rather than silently accepting a different semantic result. It is not a full parser yet.

The differential gate compares the entire serialized WorkbookAst against TypeScript, requires a selected set of native fixtures to pass, and records explicitly rejected fixtures. Benchmark JSON serialization is outside the timed parser. The existing TypeScript parse API also constructs its source map; the Rust semantic parser does not yet integrate the lexical index, so this is not full parseDocument equivalence or an isolated language speedup. Formula evaluation remains outside this phase.

## Phase 4

The native document parser includes the original source, semantic AST, source map with UTF-16 offsets, declaration/row/token spans, omitted and explicitly empty cells, and default provenance. Exact ParsedCelloDocument JSON parity is required for every supported corpus fixture and each generated scale fixture. The Rust benchmark includes both semantic and source-map construction. The implementation uses two passes for clarity; it is not yet a unified parser and does not support foreign formats or diagnostic recovery. The legacy semantic-only timings are kept separately.

## Phase 5

The native formatter uses the semantic document and source map, supports UTF-16 alignment and changed-block formatting, and preserves unrelated source. The first editing command deliberately accepts only explicit unstyled unmerged scalar cells, reconstructs the changed source, and verifies the semantic postcondition. Differential checks compare both layouts, a Unicode/CRLF edit and the generated scale fixtures to the existing public APIs. Full editing command parity is not claimed.

The WASM host also exposes the complete supported native document as JSON, including encoding, serialization, copying and JSON.parse cost. This is intentionally a boundary-cost experiment rather than a recommended final ABI. Native retained models and compact queries should be compared next; WASM pages are not browser RSS.

## Phase 6

Native aliases and sheet layout declarations are accepted, with exact AST and source-map differential checks. Non-row syntax warnings and unsupported row-prefix warnings are preserved, including diagnostic location and context. The formatter leaves unsupported prefixes unchanged. This slice deliberately rejects ambiguous identities, saved views, foreign formats, invalid aliases and other unimplemented directives rather than claiming universal compatibility. Targeted cases also check the WASM adapter.

## Phase 7

The experimental retained document owns the source and borrows its semantic representation using the pinned self_cell crate (no per-cell string duplication or exposed Rust references). WASM uses opaque monotonic handles, explicit disposal, bounded viewport requests and revision-checked scalar edits. It rejects stale revisions and invalid edits atomically. The browser benchmark compares the same native parser workload against bundled TypeScript and full WASM JSON, then measures twenty viewport queries, scalar editing plus viewport refresh, bundle size and linear-memory capacity. Linear memory is a high-water allocation and cannot be equated to process RSS or a leak. The viewport projection is intentionally partial: raw content, kind and merge spans, without rendering, formula evaluation, styles or UI integration. The retained editor currently reparses on edits; incremental parsing is a later optimization.

## Phase 8

Valid saved view declarations now preserve filter and sort rules, defaults, quoted filters, UTF-16 name and rule spans, and original formatting. Invalid or duplicate rules fail closed rather than yet reproducing the tolerant diagnostic behavior. Projection/filter execution and locale collation are separate work. The native document, WASM adapter and formatter are checked against TypeScript.

## Phase 9

Delimited CSV, TSV, Excel and custom ASCII delimiter sheets and inline Markdown are parsed with borrowed literals; basic fully quoted delimited fields are supported. Mixed or doubled quotes, JSON, tolerant foreign diagnostics and external WASM transport are still pending. Native external imports require an explicit host-supplied path, resolved path and text; the parser never opens paths itself. Default external row/column/cell/byte limits are enforced. The test adapter loads only a separately supplied file, verifies dependency and source-map parity, and verifies rejection when the host does not supply data.

## Phase 10

Atomic independent scalar batches use one semantic validation per stage, a single UTF-16 offset traversal, and a single source reconstruction rather than repeated per-cell reparsing. Duplicate addresses and unsupported cells fail closed. Native and WASM retained sessions support bounded (100) visual undo/redo snapshots with monotonic revision checks and atomic failure. External replacement resets visual history; source-mode history and grouping remain out of scope. The benchmark compares equivalent TypeScript batch commands against native Rust with history enabled; WASM parity and revision behavior are checked separately.

## Phase 11

The foreign-data model uses copy-on-write text: ordinary source tokens remain borrowed; decoded CSV quotes and JSON scalar values can own strings. JSON decoding uses a pinned serde_json with insertion-order preservation, ECMAScript integer-key ordering, finite IEEE-754 values, and ryu-js for JavaScript-compatible numeric raw text. Flat-object arrays, inline or supplied by the host, enforce existing table limits. Nested or invalid JSON, JSON path modifiers and tolerant error recovery remain unsupported. Differential gates cover native and WASM AST, source maps, formatting, escaped CSV and externally supplied JSON. Earlier benchmarks are repeated to detect overhead in native workloads.

## Phase 12

The retained Rust model can execute saved or ad-hoc scalar views without exporting the AST. Filtering supports decimal numeric comparisons, exact and substring matching, wildcard matching, blank checks, multiple filters, and per-header sections. Sorting is stable for numeric and boolean values with blanks last. Text collation, contextual Unicode casing, styled display text, formula values and vertical merges fail closed pending full host/evaluator parity; no locale approximation is used. Chromium measures the operation including rule/result transfer against already materialized TypeScript rows.

## Phase 13

Visual undo/redo stores reversible UTF-8-safe source deltas instead of whole-document snapshots. The changed interval uses a common prefix and suffix, validates the old fragment on application, and retains bounded history with monotonic revisions. This is most effective on already formatted documents with localized edits; distant edits or initial reformatting can yield large intervals. Tests compare 35 changes, undo and redo against the TypeScript session at each scale and verify a 100-entry bound, Unicode boundaries, redo invalidation and exact source recovery. Reported history bytes compare logical UTF-8 payload sizes, not JS heap, allocator overhead or RSS.

## Phase 14

The retained editor installs the exact parsed document that passed the semantic postcondition instead of parsing its source again. Standalone scalar updates retain the same postcondition, and retained edits keep atomic revision/history publication. This removes one complete parse from successful retained scalar batches. The earlier batch, history and retained-browser benchmarks are repeated without changing the workload. It is not incremental parsing: the original, intermediate layout and final semantic checks still parse their respective documents.

## Phase 15

Text sorting delegates only distinct keys to the same Intl.Collator("en", {numeric:true,sensitivity:"base"}) used by the TypeScript implementation. Equal collation keys receive equal ranks so the original row order breaks ties. The retained model uses numeric ranks while preserving numeric/boolean/blank ordering and per-header sections. A bounded host cache (eight columns) is invalidated on revision changes. The rank map is sent for each projection; future caching inside WASM could reduce that transfer. This is a hybrid collation experiment, not pure Rust Unicode collation. Styled text and evaluated formulas still fail closed. Chromium compares cold and warm projection costs for low and high cardinality.

## Phase 16

The standalone native `cello-rust` binary supports version, parse, document (including source map), format --check and format -o with optional compact layout. Version comes from the same package manifest; parse emits pretty JSON and is compared as structured data against the existing CLI. This experiment requires an explicit new output path and rejects in-place writes or existing destinations. CEL external declarations cannot implicitly read files. Full validate/evaluate/render/serve and npm/VS Code packaging remain pending. Cold process wall time includes process startup, file reads, parsing, pretty JSON serialization and stdout transfer.

## Phase 17

The actual playground exposes an opt-in experimental format path at `?engine=rust`. The branch workflow copies the generated WASM artifact into the playground public directory (not committed). The adapter is loaded lazily, refuses unpaired UTF-16 surrogates, releases buffers, and falls back to the existing formatter on unsupported input/load failure. A source revision check protects against stale asynchronous loads. The editor session's existing TypeScript semantic postcondition is retained; failed Rust results are discarded and retried with TypeScript. This is a first integration seam, not a fully Rust-powered editor. Default application behavior is unchanged; browser tests verify opt-in, actual WASM loading, undo and fallback.

## Phase 18

Cache the active text sort column's collation ranks inside the retained Rust session. Only the initial projection transfers distinct keys and ranks; subsequent projections of the same column/revision transfer rules only. A successful new sort replaces the single cache, and each installed revision invalidates it. Failed projections leave existing ranks intact. Native tests verify revision and column binding. The same Phase 15 Chromium benchmark is repeated unchanged to measure the transfer elimination. The opt-in playground adapter also checks well-formed UTF-16 without relying on ES2024 string methods, matching its ES2022 target.

## Phase 19

Native row insertion builds an independent expected workbook, adjusts physical source line numbers, inserts a source-map anchored blank row and installs only the parsed document that matches the expected semantics. Undo/redo use existing deltas. It rejects merged, formula-bearing, foreign and view-bearing workbooks, defaults and ambiguous identical blank rows until those structural contracts are modeled. Differential tests cover compact/pretty, CRLF, Unicode, multi-sheet and empty sheet cases. The TypeScript CLI now uses process.exitCode instead of immediate process.exit to allow pending stdout writes to flush; the cold CLI parity test exposed truncated large JSON on pipes.

## Phase 20

The first numeric formula experiment evaluates bounded arithmetic, parentheses, same-row named references, A1 references, explicit SUM ranges and preceding-row named SUM. It memoizes dependencies and prefix sums, detects cycles and limits recursion and work. Values outside a deliberately conservative exact dyadic numeric domain, unsupported functions/coercions, cross-sheet references and errors fail closed for the entire query. It returns only computed cells from retained WASM; no AST is serialized. Differential tests compare the computed output against HyperFormula on arithmetic and generated running-total workbooks. This is not a replacement for HyperFormula, nor a general spreadsheet engine; broader function semantics, precision, diagnostic parity, and integration remain pending.

## Phase 21

Resolve each row's sort key to a typed scalar or numeric collation rank once before sorting. The comparator no longer performs repeated text trimming or BTreeMap string lookups. Blank placement, direction, mixed-type ordering and stable ties are unchanged. The existing Chromium text and numeric projection benchmarks run unchanged; this targets the high-cardinality regression observed in Phase 18.

## Phase 22

Retained scalar editing now reuses the current parsed document and source map for patch planning instead of reparsing the original source. The postcondition compares every semantic field against the original model, replacing only the requested cells with independently validated expected values. Ordered edit addresses make this a linear comparison of rows/cells rather than a map lookup per cell. The final parsed document is still installed atomically. Standalone editing keeps the same check; retained editing removes another complete original-document parse, but intermediate formatting and final parsing remain global.

## Phase 23

Buffer native CLI stdout in 64 KiB chunks with explicit error-propagating flush. The initial cold CLI benchmark exposed a regression on large pretty JSON output despite fast parsing; the Rust stdout lock was line-buffered. This preserves the JSON contract and measures the same end-to-end cold process workload, including stdout capture, without weakening parity.

## Phase 24

Retain numeric computed results in the session for the current revision, including an explicit cached unsupported outcome. Every successful source change, undo and redo invalidates the cache. An evaluated view consumes the typed computed values directly inside Rust, without serializing them to JavaScript first. The existing unevaluated projection remains unchanged; text sorting in evaluated projections remains outside this slice. Tests compare against HyperFormula and the shared TypeScript view engine, check cache invalidation after edits/undo, and report cold versus warm projection costs. Formula output serialization writes compact numeric values directly rather than constructing a second dynamic JSON tree.

The Phase 20 formula benchmark opens a fresh parsed Rust session outside each timed sample to preserve the original uncached evaluation workload after introducing the revision cache.

## Phase 25

The opt-in playground now uses the retained WASM editor for supported visual scalar content edits and row insertion. The normal TypeScript command validator, reducer and view locks run first. A proposed Rust source is accepted only when it reparses without diagnostics and matches the requested persisted editor workbook; otherwise the ordinary source-preserving patch planner runs. The Rust mirror reopens on source divergence, including undo, rejected candidates and TypeScript fallback. The adapter shares the formatter WASM module and closes its retained handle on disposal. The actual Chromium visual editor is tested for Rust acceptance and unsupported formula-edit fallback. This bridge still retains the TypeScript editor AST and history, and should not be treated as an end-to-end speedup or the final single-owner architecture.

## Phase 26

A conservative compact-layout fast path uses the retained source map to check that all recognized native rows are already compact. A supported scalar replacement cannot alter compact alignment, so the intermediate formatter parse is skipped; the final full semantic postcondition remains mandatory. Noncompact input and pretty layout retain the original formatting path. Rust unit tests cover compact headers, CRLF, Unicode, row modifiers and noncompact fallback; the existing differential edit/batch/history benchmarks are repeated without changing their workloads. This removes the intermediate parse for steady-state compact edits, leaving one complete final parse rather than claiming fully incremental parsing.

The experimental workflow now also runs a parallel reference application regression job: TypeScript typechecking, the ordinary test suite, VS Code tests/compile and the default Chromium smoke suite. This protects the unchanged default backend as the opt-in Rust bridge expands. The experimental benchmark job continues to test the Rust-specific browser integration. This is not the complete release gate (formatting/lint, coverage, cross-browser and distribution checks remain separate).

## Phase 27 — Decision: retain HyperFormula

HyperFormula remains the single authoritative formula evaluator. The experimental Rust numeric evaluator and its replacement benchmarks (Phases 20/24) are retired; those historical results are not a justification for a second spreadsheet engine. Rust accepts a complete, revision-bound snapshot of host-computed scalar formula values for view projection. Snapshot validation rejects stale revisions, duplicates, missing/extra formula addresses and non-scalar values. Changes and undo/redo invalidate the snapshot. Formula diagnostics and translation remain in the TypeScript host. The bridge does not yet support collating computed text; the host retains that path. This decision applies to all later migration phases.

## Phase 28

Extend the source-preserving Rust editor with clear/replace of explicitly empty scalar cells, sheet renaming and rectangular native column insertion. All commands retain exact semantic postconditions, atomic revisions and undo/redo. Column insertion intentionally rejects ragged rows, formulas, defaults, merges, saved views and styled cells for now. Formula rewriting remains the existing host contract, not a second evaluator. Differential tests compare command source and history with TypeScript in both layouts.

## Phase 29

Match JavaScript Number inference for binary, octal and hexadecimal literals, including ties-to-even rounding for large integers and text fallback for invalid/overflowing literals. Recover malformed @header/@defaults directives without pipes using the same structured warning and source-map behavior as the tolerant TypeScript parser. Other malformed syntax and NFC identity handling remain work items. Differential tests compare complete documents, including source maps and diagnostics.

## Phase 30

A separate incremental document model partitions explicit native sheets into independently owned parsed source regions. On replacement it reuses identical sheets and reparses only changed regions, rejecting global aliases, foreign/implicit sheets, ambiguous identity and parse diagnostics. Local UTF-16 spans and physical line numbers are rebased on full export; window access does not require that export. Exact full-document parity and atomic rejection are tested, including CRLF and Unicode edits that shift downstream offsets. Benchmarks compare one changed sheet in workbooks containing 1, 4 and 16 sheets. This is actual sheet-level incremental parsing, not yet integrated into the retained editor or row-level incremental parsing.

## Phase 31

The native renderer emits the non-interactive workbook body with exact reference HTML for the tested plain/static subset, including escaped HTML, basic inline styles, row indices, headers, merges, and sheet tabs. It refuses unsupported modifiers, fit layout, aliases and saved views rather than silently degrading the output. The renderer accepts host-computed values as an optional input; no formula evaluator is embedded. The native CLI exposes render-body and validate-structure and delegates formula-aware evaluate/validate/render/serve to the existing Node CLI when CELLO_HOST_CLI is explicitly set. This preserves HyperFormula and existing external-source behavior. Full native styling, interactive assets, document wrappers and a production distribution remain pending; this is a staged renderer/CLI migration, not definitive integration.

## Phase 32

Generalize retained cell patch planning to complete explicit cell-source tokens, including formula expressions, scalar values, styles and clearing. Formula tokens are parsed using the active header context but are never evaluated in Rust. This preserves the existing source-authoritative command contract; the host can supply HyperFormula results after each revision. Tokens with merges, inherited defaults or header geometry are still rejected. The ordinary scalar API and its benchmarks retain their previous restrictions. Tests compare formula and modifier edits with the TypeScript source-mode command and exercise undo and HyperFormula snapshot publication.

## Phase 33

Support Unicode sheet and alias names using NFC normalization for collision checks, retaining original spelling and case as the TypeScript identity contract requires. The incremental sheet parser uses the same normalized keys. Ambiguous identities still fail closed rather than attempting to produce a misleading workbook; full tolerant identity diagnostics remain a parser migration item. The pinned unicode-normalization dependency is shared by native and WASM builds. Browser fallback coverage uses an unknown sheet modifier instead of a valid non-ASCII name.

## Phase 34

Add sheet lifecycle commands to the retained native editor with the same generated name policy, explicit source provenance, revision checks, semantic postconditions and reversible history. Removal currently restricts itself to explicit native sheets with LF line endings and no global aliases; unsupported or ambiguous spans fail closed. Append preserves the original line ending convention. Differential tests compare generated names, exact source and undo with the TypeScript editor. No application defaults or HyperFormula behavior change.

## Phase 35

Introduce block-granular incremental parsing inside one native sheet. For a single explicit declaration, one header and rectangular independent data rows, the original parser parses chunks of 128 rows with their header context. Only changed chunks are rebuilt; a header change invalidates all chunks. Full export reuses the established source-map and AST contract, rebasing row indexes, cell coordinates, source lines and UTF-16 offsets. Unsupported stateful syntax (defaults, merged cells, additional headers/directives, nonrectangular rows and comments) is rejected. Tests compare complete documents, including Unicode, CRLF and formula source context. Timed replacements exclude full JSON export, just like the sheet-level experiment. This is a separate incremental representation; it is not yet a replacement for the retained editor.

## Phase 36

Expose the existing atomic full-token edit planner over the batch ABI, sharing decoding and validation with scalar batches. This enables paste, fill and clear-all operations on existing explicitly mapped cells, including formula source and modifiers, with a single revision and reversible history entry. Malformed tokens, merged targets, default-derived cells, structural expansion and stale revisions fail atomically. Differential tests compare source and history with the actual TypeScript range commands and publish evaluated HyperFormula snapshots after edits.

## Phase 37

Expand static rendering to the basic presentation modifiers (bold, italic, strike, tones, row wrapping/ellipsis and inherited column modifiers), preserving reference style order and escaping. Unsupported numeric formatting, arbitrary CSS colors, aliases, fit/height controls and interactive views still fail closed. Retained WASM rendering now consumes the same revision-bound HyperFormula snapshot used for evaluated views; evaluated rendering requires a published snapshot. Differential tests compare both raw and evaluated HTML with the original TypeScript renderer. This does not replace the production HTML wrapper, scripts or stylesheet.

## Phase 38

Remove the redundant copy of each block's data text: its original source allocation is authoritative. Add a retained row-block WASM handle with revision-checked replacement, bounded viewport retrieval and explicit close. A viewport crossing a block boundary restores global row indexes without exporting the complete document. Unit tests compare windows against the canonical retained document, including the header, boundary crossings and end-of-sheet windows. This is still an opt-in experimental backend, not application integration.

The row-block viewport uses stored row counts rather than rescanning the entire document. Node/WASM tests compare boundary windows, stale-revision rejection and lifecycle with the canonical retained backend, and measure replacement plus a 40-row viewport including boundary transport.
