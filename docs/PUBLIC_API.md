# Public API

Cello publishes explicit ESM entry points and one stylesheet. Other paths are internal.

## Core

`@nachoggodino/cello` exports `createCelloRuntime(bytes: BufferSource)` and
`DIAGNOSTIC_CODES`, plus the AST, diagnostics and option types. Initialize the
runtime once using the packaged `@nachoggodino/cello/cello-core.wasm` asset:

```ts
import { readFile } from "node:fs/promises";
import { createCelloRuntime } from "@nachoggodino/cello";

const bytes = await readFile(new URL(import.meta.resolve("@nachoggodino/cello/cello-core.wasm")));
const runtime = await createCelloRuntime(bytes);
const workbook = runtime.parse("@sheet S\n| 1 |");
```

All methods take source text as their first argument. Reuse the initialized runtime across workbooks.

| Method                                       | Result                                                                                                     |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `parse(source)`                              | A workbook AST with diagnostics                                                                            |
| `parseDocument(source)`                      | The workbook and source mapping information                                                                |
| `formatSource(source, { layout: "pretty" })` | Aligned source text. The default layout is `"compact"`.                                                    |
| `await evaluate(source)`                     | A workbook with computed formula values                                                                    |
| `await validate(source)`                     | An object with `valid` and `diagnostics`                                                                   |
| `prepareValidation(source)`                  | Immediate diagnostics, `requiresEvaluation` and a `finish()` method returning the final validation promise |
| `await render(source)`                       | A standalone HTML document, or a fragment with `{ format: "fragment" }`                                    |

HyperFormula evaluates references translated by the Rust core. Retain the original text for editing. The AST alone cannot reconstruct every comment, spacing choice or malformed fragment.

Browser hosts can fetch the same asset using their bundler's asset URL
mechanism. For example, Vite can expose the binary as a URL.

```ts
import { createCelloRuntime } from "@nachoggodino/cello";
import wasmUrl from "@nachoggodino/cello/cello-core.wasm?url";

const response = await fetch(wasmUrl);
if (!response.ok) throw new Error(`WASM request failed (${response.status})`);
const runtime = await createCelloRuntime(await response.arrayBuffer());
```

The host controls all file and network access.

## Node adapter

`@nachoggodino/cello/node` exposes
`createNodeExternalSourceOptions(rootDirectory, options?)`. Pass its result to
runtime methods when granting filesystem access. The adapter verifies real
paths and rejects traversal and symlink escapes. External sheets are read-only.

## Editor core

`@nachoggodino/cello/editor-core` exports `createEditorRuntime(bytes)`,
`EDITOR_COMMAND_SCHEMA_VERSION`, `createPersistedEditorCommand`, and
`parsePersistedEditorCommand`, with editor session and command types.

```ts
import { createEditorRuntime } from "@nachoggodino/cello/editor-core";

const source = "@sheet S\n| 1 |";
const editor = await createEditorRuntime(bytes);
const { session, dispose } = editor.createEditorSession({ source });
try {
  const result = session.execute(
    {
      type: "update-cell",
      address: { sheetIndex: 0, rowIndex: 0, colIndex: 0 },
      source: "42",
      mode: "content"
    },
    { expectedRevision: session.getSnapshot().revision }
  );
  if (result.ok) console.log(result.source);
} finally {
  dispose();
}
```

Commands and compound batches are atomic. A rejected command cannot be
applied by an alternative semantic engine. Sessions own native revisions and
history. The persisted envelope is `{ schemaVersion: 1, command }`; its
parser rejects malformed objects, cycles, unknown commands and unsupported
versions.

### Command replay

The schema version identifies the command shape. Fit and Wrap toggle the effective setting, including inherited defaults. Replaying a toggle on a different starting layout can produce a different result. Keep the original source and command order when replaying a session.

## React editor

`@nachoggodino/cello/editor-react` exports `CelloSourceEditor`,
`CelloVisualEditor`, `CelloHtmlPreview`, `CelloWorkbench` and
`useEditorSession`. Pass the same native editor session to each view.
Styles are opt-in through `@nachoggodino/cello/editor-react/styles.css`.

## Diagnostics

Every diagnostic has:

- stable `code`;
- canonical `severity` (`warning` or `error`);
- `stage` and `category`;
- human-readable `message`;
- optional `primary` source location, external provenance, structured
  `context`, and related locations.

The deprecated `level` field mirrors `severity`. Use `severity` in new code. Message
wording may improve without changing the meaning of a code. Tolerant parsing
returns diagnostics and continues where safe. `strict: true` throws when a
parse or evaluation error prevents the requested result. Validation returns the
same structured diagnostics, and `warningsAsErrors` affects `valid` without
changing diagnostic severity. Use `structuralOnly: true` to skip calculation during validation.

The CLI's `parse`, `evaluate`, and `validate` commands emit JSON containing
this contract. Exit code `0` means success; `1` means invalid arguments,
validation failure, formatting changes required by `--check`, or runtime
failure.
