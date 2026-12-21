# Editor Packages

Cello publishes optional editor integration entry points from the main npm package.

## `@nachoggodino/cello/editor-core`

Use `editor-core` when building a visual editor, structured editor, or language-server-like integration that needs to preserve source text while applying workbook edits.

It provides:

- Source-preserving editor document and workbook models
- A revisioned framework-independent session shared by source, preview, and visual views
- Independent bounded source and visual histories with foreign-mode invalidation
- Supported document commands for workbook, sheet, row, column, cell, and modifier edits
- A versioned envelope for persisted or automated commands
- Verified source-patch execution for writing command changes back to `.cel`
- Typed result and history contracts for host integrations

Initialize the native editor runtime with the packaged WASM bytes (see
[PUBLIC_API.md](./PUBLIC_API.md)). Create one session shared across all views:

```ts
import { createEditorRuntime } from "@nachoggodino/cello/editor-core";

const editor = await createEditorRuntime(bytes);
const { session, dispose } = editor.createEditorSession({
  source,
  sourceLayout: "compact"
});

session.subscribe(() => save(session.getSnapshot().source));
session.execute(
  {
    type: "update-cell",
    address: { sheetIndex: 0, rowIndex: 0, colIndex: 0 },
    source: "Revenue",
    mode: "content"
  },
  { expectedRevision: session.getSnapshot().revision }
);
// Call dispose() when the host closes the session; it is terminal.
```

Native commands are atomic, and revisions preserve source provenance. Lazy native queries must not be used after disposal; already materialized presentation data is ordinary JavaScript data.
Use the versioned persisted-command envelope for automation and replay.

The session revision changes only when source changes. Active-sheet and selected-layout
updates publish a new snapshot without inventing a source revision. Source edits clear
visual undo/redo; visual edits clear source undo/redo. View switching and active-sheet
changes do neither.

### Editing sheet structure and numeric formats

Row and column commands use zero-based document indices. Turn off the active view before changing structure.

| Command                       | Fields                                                    | Effect                                                                   |
| ----------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------ |
| `add-row`, `add-column`       | `sheetIndex`, optional `afterRowIndex` or `afterColIndex` | Insert after the index or append                                         |
| `remove-row`, `remove-column` | `sheetIndex`, `rowIndex` or `colIndex`                    | Delete the selected physical row or column                               |
| `unmerge-cell`                | `address`                                                 | Split the containing merge and keep its top-left value                   |
| `set-unit`                    | `target`, `value`                                         | Choose €, $, £ or %. The empty string clears the local unit              |
| `set-digits`                  | `target`, optional `value`                                | Set 0–100 decimal places. Omit the value to restore automatic formatting |

Structural commands adjust direct coordinates, ranges and explicit row indices in formulas across native sheets, including defaults. Dollar signs survive structural changes. A deleted coordinate or fully deleted range becomes `#REF!`. Column names remain in the formula even when their column disappears. Dynamic totals keep their authored expressions. Source edits, formatting and file loading never apply these transformations.

Insertions inside a rectangular merge extend it. Deleting its owner moves the authored content to the first surviving cell. Column edits shift saved view rules with their columns. Clearing an override leaves an empty source token so future default changes continue to apply.

## `@nachoggodino/cello/editor-react`

Use `editor-react` when embedding any native Cello view in a React application.

```tsx
import type { EditorSession } from "@nachoggodino/cello/editor-core";
import { CelloHtmlPreview, CelloSourceEditor, CelloVisualEditor, CelloWorkbench } from "@nachoggodino/cello/editor-react";
import "@nachoggodino/cello/editor-react/styles.css";

export function EditorModes({ session }: { session: EditorSession }) {
  return (
    <>
      <CelloSourceEditor session={session} />
      <CelloVisualEditor session={session} />
      <CelloHtmlPreview session={session} />
    </>
  );
}
```

Hosts that want a ready-made tabbed surface can use the optional workbench instead:

```tsx
<CelloWorkbench session={session} defaultActiveView="source" onActiveViewChange={(view) => saveViewPreference(view)} />
```

`activeView` makes the tabs controlled; otherwise `defaultActiveView` initializes
workbench-local tab state. A host can restrict or reorder tabs with `views` and pass
view-specific options through `sourceEditorProps`, `visualEditorProps`, and
`htmlPreviewProps`. Active view remains UI state and never enters the document session,
so switching tabs cannot alter source or undo history.

The shared session also owns transient filter and sort state per sheet. Toggling or selecting a saved `@view` publishes a snapshot without changing the source revision or either undo history. A selected saved view is refreshed from source after edits, undo, and redo; if it is removed, state falls back to the sheet's current default or to all rows. Ad-hoc transient rules remain intact across unrelated source edits. The visual editor keeps original source addresses while navigating and operating on the projected visible row order.

`CelloSourceEditor` provides Cello syntax highlighting, line numbers, search, bracket
matching and closing, indentation, active-line and selection-match highlighting, grouped
typing undo, and Compact and Pretty commands. Its CodeMirror history is disabled:
keyboard and toolbar undo/redo always use the session's source history, so a visual edit
still invalidates source undo exactly once at the shared model boundary.
`CelloHtmlPreview` is read-only, shares the active sheet, and never commits HTML from
a stale revision. The built-in renderer reports evaluation diagnostics in the ready
preview state for that revision. `CelloVisualEditor` accepts the same session and uses its visual
history. Parse options such as `baseDir`, `strict`, and `readExternalSource` are
configured once on the session and reused by both visual evaluation and preview
rendering.

The repository playground uses the shared `CelloWorkbench` with four modes: Source,
Preview, Split (source plus preview), and Visual. The workbench owns the resizable split,
format/collapse actions, copy and download actions, and diagnostics. Hosts supply a
session and optional `fileName` for exports. The host displays the filename. Drag the Split divider or use its arrow keys to resize the panes. Double-click to restore equal widths. Navigation and file-opening policy remain host concerns.
The stylesheet includes the shared workbench theme, independent of playground CSS.
Repository hosts may reuse toolbar primitives through `editor-react/src/host.ts`;
this internal composition entry point is not part of the published API.

All visual editor integrations use a session. Subscribe to its source revisions for
host persistence; there is no separate controlled-source editing engine.

### React editor internals

The React adapter keeps its public component API small while separating internal
responsibilities by change axis:

- `components/` contains toolbar, sheet-tab, grid-row, and reusable control views.
- `hooks/` owns asynchronous visual evaluation and session command dispatch.
- `interactions/` translates grid keyboard and pointer behavior into editor actions.
- `selection.ts` and `derivedSelection.ts` contain React-independent selection logic.
- `fitColumns.ts` and `textPresentation.tsx` isolate DOM measurement and display formatting.
- `types.ts` and `labels.ts` define the public host contract and default copy.

Document command execution, source semantics and bounded history live in Rust.
`editor-core` transports typed commands, exposes revision-bound snapshots and owns transient UI state. React modules subscribe and dispatch without parsing source or computing merge geometry.

### Visual editor interaction model

The visual editor treats each native Cello sheet as a finite table:

- The grid contains the source row count and the maximum source column count.
- Ragged source rows render blank intersections inside that rectangle.
- No viewport padding, append row, or append column is generated.
- Native sheets without an `@header` show one virtual header/default configuration row. These rows are materialized in source only after receiving content or column formatting.
- An untouched empty sheet remains only an `@sheet` declaration in source; adding the first data row creates a one-cell row while keeping the virtual configuration rows available.
- Rows and columns are added only through explicit toolbar commands.

Single click selects a cell and double-click enters pointer editing at the clicked caret position. Printable typing replaces the active cell, while F2 edits the existing value. Left and Right move the caret during pointer editing; replacement editing keeps spreadsheet-style arrow commit-and-move behavior. Enter commits and moves down, Tab commits horizontally, and Escape cancels. Navigation stops at the table boundary and focus returns to the grid after a commit.

Shift-click, Shift+Arrow, and pointer dragging extend a rectangular selection. Row and column identifiers select source-bounded rows and columns. Formatting scope is derived from the selection: ordinary rectangles use cell modifiers, row selections use row modifiers, and column or semantic header selections use column modifiers.

The editor address tag reports cells (`Report!B3`), ranges (`Report!B3:D8`), rows (`Report!3:8`), and columns (`Report!B:D`).

Range and batch commands are atomic and source-preserving. Structural insertions retain
comments, blank lines, original row spacing, and source line endings. If an operation
cannot be expressed as source patches, the editor reports a command failure instead of
serializing and rewriting unrelated source.

`minimumVisibleRows`, `minimumVisibleColumns`, and the `layout` component property were removed because they conflicted with the finite-table model.

## Relationship To Core

The editor packages build on the core parser, evaluator, renderer, formatter, and shared presentation/layout helpers. Core remains the stable API for non-UI workflows:

```ts
import { createCelloRuntime } from "@nachoggodino/cello";
const { evaluate, formatSource, parse, render, validate } = await createCelloRuntime(bytes);
```

Neither core nor editor-core exposes a whole-workbook serializer. Hosts retain source
as the authoritative document and use `formatSource` or editor commands to produce
source-preserving changes.

## Styles

`@nachoggodino/cello/editor-react/styles.css` is a separate export so React hosts can choose where to load it. The npm package smoke test verifies that this stylesheet is included in the published tarball.

### Saving table views

In the visual editor, turn on **Filter & sort**, set the column rules, then choose
**Save as view** and give the view a name. This adds an `@view` to the native
Cello source without changing the table. The preview has its own active filters.
The built-in preview keeps its sheet and filter controls outside the script-disabled
iframe. Standalone HTML still has its own controls.
CSV, TSV and JSON columns can be filtered interactively without changing the
underlying data; saving a named view is available only in native Cello sheets.
Turn off the active view before inserting a row or column or merging cells.
The session also checks this restriction for batches and range edits.

With a filter or sort active, the selected-cell source bar keeps a draft while
you type. Press Enter or leave the field to apply the entire edit before the
row moves or disappears. Escape cancels the draft. Shift+Enter inserts a line
break. With the view off, the bar continues to apply edits as you type.

### Editing imported data

CSV and TSV cell edits preserve other rows, comments and line endings. Quoted
fields spanning multiple lines produce a diagnostic and block visual rewrites.
JSON cell edits patch existing scalar values in place. When editing a number,
finite JSON numbers such as `12.50` and `1e2` retain their spelling in source
and participate in calculations. Editing a string keeps it a string, even
when the new text looks numeric. Unrelated fields retain
their types, spelling and order, including properties outside the first record's
columns. Use source mode to change the JSON structure or add missing properties.
External files remain read-only in the visual editor.
