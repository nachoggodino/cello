# Format compliance

This file maps [format requirements](SPEC.md) to current implementation in `packages/core-rust/src/`, the JavaScript host adapters and `packages/cli/src/` and tests in `tests/`.

This is a release-maintained evidence index, not a historical snapshot. Update it
with every public behavior change. `npm run docs:check` ensures the canonical specification
and packaged authoring references remain synchronized; the referenced implementation
and tests are exercised by the release gates in [`RELEASE.md`](https://github.com/nachoggodino/cello/blob/main/docs/RELEASE.md).

Status legend:

- `implemented`: behavior present and tested
- `out of scope`: explicitly excluded from the 1.0 format

## Matrix

1. Core file structure (`@sheet`, anonymous fallback)

- Status: `implemented`
- Code: `packages/core-rust/src/semantic.rs` (sheet declarations and anonymous sheet policy)
- Tests: `tests/unit/parser/parse.unit.test.ts`, `tests/e2e/fixtures/anonymous-sheet.*`

2. Sheet formats (`csv/tsv/excel`, custom delimiter, markdown, json)

- Status: `implemented`
- Code: `packages/core-rust/src/semantic.rs`, `foreign.rs`
- Tests: `tests/unit/parser/parse.unit.test.ts`, `tests/e2e/fixtures/format-matrix.*`

3. External sheet source (`-> path`)

- Status: `implemented`
- Code: `packages/core-rust/src/semantic.rs`, `foreign.rs`, `packages/core/src/wasm/external-inputs.ts`
- Tests: `tests/unit/parser/parse.unit.test.ts`, `tests/e2e/fixtures/external-source.*`

4. Rows, blank-line handling, row-level modifiers

- Status: `implemented`
- Code: `packages/core-rust/src/semantic.rs` (`tokens`, `native_directive`)
- Tests: `tests/unit/parser/parse.unit.test.ts`, `tests/e2e/fixtures/comments-blanklines.*`

5. Header rows and column metadata/modifiers

- Status: `implemented`
- Code: `packages/core-rust/src/semantic.rs` (`header_cell`, `update_columns`)
- Tests: `tests/unit/parser/parse.unit.test.ts`, `tests/e2e/fixtures/header-rebinding.*`

5a. Column default formulas (`@defaults | ... |`)

- Status: `implemented`
- Code: `packages/core-rust/src/semantic.rs`, `document.rs`
- Tests: `tests/unit/parser/parse.unit.test.ts`, `tests/it/evaluator/evaluate.test.ts`, `tests/it/renderer/render.test.ts`

5b. Persisted layout controls and aliases (`[columns:fit]`, `[rows:wrap]`, `[width:...]`, `[height:...]`, `@tone`, `@width`, `@height`)

- Status: `implemented`
- Code: `packages/core-rust/src/semantic.rs`, `render.rs`, `document.rs`, `command.rs`; CSS adapters in `packages/core/src/shared/layout.ts`
- Tests: `tests/unit/parser/parse.unit.test.ts`, `tests/unit/formatter/format.unit.test.ts`, `tests/it/renderer/render.test.ts`, `tests/unit/editor-core/editorCore.unit.test.ts`, `tests/unit/editor-react/CelloVisualEditor.unit.test.tsx`

5c. Saved views, filters and stable sorting

- Status: `implemented`
- Code: `packages/core-rust/src/views.rs`
- Tests: `tests/unit/shared/table-view.test.ts`, `tests/browser/playground.smoke.spec.ts`

6. Formula parsing + evaluation engine integration

- Status: `implemented`
- Code: `packages/core-rust/src/formula.rs`, `packages/core/src/evaluator/native.ts`, `engine.ts`
- Tests: `tests/unit/evaluator/evaluate.unit.test.ts`, `tests/it/evaluator/evaluate.test.ts`

7. Named column refs (`SUM(Price)`, `SUM(Sheet!Price)`, slices, `!!`)

- Status: `implemented`
- Code: `packages/core-rust/src/formula.rs`
- Tests: `tests/unit/evaluator/formula.unit.test.ts`

8. Row-name dot refs (`Sheet!row_name.Column`)

- Status: `out of scope`
- Code: row-name prefixes are not part of the AST or formula translation layer
- Tests: parser regression covers unsupported row prefixes

9. Merges (`<`, `^`)

- Status: `implemented`
- Code: `packages/core-rust/src/semantic.rs` (`row_geometry`), canonical visual projection
- Tests: `tests/unit/parser/parse.unit.test.ts`, `tests/it/renderer/render.test.ts`
- Note: orphan merge tokens degrade tolerantly; the specification do not assign them a diagnostic.

10. Modifiers precedence (column + row + cell)

- Status: `implemented`
- Code: `packages/core-rust/src/semantic.rs` (`effective_modifiers`, column -> row -> cell)
- Tests: `tests/e2e/fixtures/types-precedence.*`, `tests/e2e/fixtures/row-name-modifiers.*`

11. Modifier coverage in renderer

- Status: `implemented`
- Code: `packages/core-rust/src/render.rs`, `semantic.rs`
- Note: `[hidden]` is metadata for tooling; the 1.0 specification do not define render-time hiding.

12. Inline formatting (`*`, `_`, `~~`, `#`, `##`)

- Status: `implemented`
- Code: `packages/core-rust/src/render.rs`
- Tests: `tests/it/renderer/render.test.ts`, `tests/e2e/fixtures/native-bylaws.*`

13. Diagnostics and strict mode

- Status: `implemented`
- Code: `packages/core-rust/src/semantic.rs`, `document.rs`, `formula.rs`, `render.rs`; `packages/core/src/runtime.ts` and `evaluator/engine.ts`
- Tests: parser/evaluator unit + integration tests
- Note: parser strict mode throws on `error` diagnostics only; warnings do not throw
