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

The runtime exposes `parse`, `parseDocument`, `formatSource`, `evaluate`,
`validate`, `prepareValidation` and `render`. All accept source text;
evaluation is performed by HyperFormula using native-translated references.
Browser hosts can fetch the same asset using their bundler's asset URL
mechanism. Cello never loads files or performs a network request implicitly.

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

`level` mirrors `severity` for 1.x compatibility and is deprecated. Message
wording may improve without changing the meaning of a code. Tolerant parsing
returns diagnostics and continues where safe. `strict: true` throws when a
parse or evaluation error prevents the requested result. Validation returns the
same structured diagnostics, and `warningsAsErrors` affects `valid` without
changing diagnostic severity.

The CLI's `parse`, `evaluate`, and `validate` commands emit JSON containing
this contract. Exit code `0` means success; `1` means invalid arguments,
validation failure, formatting changes required by `--check`, or runtime
failure.
