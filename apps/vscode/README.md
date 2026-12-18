# Cello

Cello brings first-class `.cel` workbook support to Visual Studio Code: syntax highlighting, document formatting, file icons, and live HTML previews for plain-text spreadsheets.

Cello is a readable text format for spreadsheets with sheets, formulas, references, modifiers, merges, and rendered HTML output. This extension keeps the source file editable while showing the same workbook as an interactive preview beside it.

## Features

- Syntax highlighting for Cello sheet declarations, table rows, formulas, references, modifiers, comments, imported data, and inline formatting.
- Live syntax and formula diagnostics in the Problems panel.
- Live rendered preview with sheet tabs, formulas, merges, colors, tones, defaults, and coordinate chrome.
- Side-by-side preview command for Markdown-style editing workflows.
- Optional **Cello Workbench** custom text editor with Source, Source + Preview, Preview and Visual editor views. The default editor remains VS Code's text editor.
- Dark and light theme-aware preview styling inside VS Code webviews.
- Document formatting through VS Code's standard **Format Document** command and **Cello: Format Document**.
- Workspace-relative external source support for imports such as `-> ./data/sales.csv`.
- `.cel` language registration and file icon association.

## Commands

- **Cello: Open Preview**
- **Cello: Open Preview to the Side**
- **Cello: Format Document**
- **Cello: Collapse Document**
- **Cello: Open Workbench** (also available from Open With…)

You can also use VS Code's built-in **Format Document** command for `.cel` files.

The Workbench edits the same VS Code text document; use Save to persist it. The source and visual views share one Rust-backed session. If the underlying document changes during an unacknowledged edit, the Workbench stops synchronization rather than overwriting either version. Copy or export the draft before reloading the document. A rejected or failed save is reported by VS Code; review the document and retry. Export dialogs do not block document synchronization.

## External Sources

Preview rendering supports workspace-relative external sources:

```cel
@sheet Sales [csv]
-> ./data/sales.csv
```

External files are resolved from the containing workspace folder. Reads outside that preview root are blocked. The Workbench receives only the external inputs requested by the canonical Rust parser through the same resolver. Inputs refresh on document edits and when opening the Workbench. Unchanged files are reused after checking their filesystem metadata and are not resent for acknowledged edits; individual Workbench imports are limited to 10 MiB. The CLI resolves relative imports from the workbook directory, so check the base directory when opening a nested workbook.

## Settings

- `cello.preview.debounceMs`: delay before refreshing the live preview after edits. Default: `250`.

## License

GPL-3.0-only. The packaged extension includes the complete license and notice.

## Requirements

The extension bundles the renderer and WebAssembly module built from the same checkout. No separate CLI or Rust installation is required.

## Learn More

- [Cello on GitHub](https://github.com/nachoggodino/cello)
- [Syntax guide](https://github.com/nachoggodino/cello/blob/main/docs/SYNTAX.md)
- [Cello BYLAWS](https://github.com/nachoggodino/cello/blob/main/BYLAWS.md)
- [Cello Playground](https://playcello.app)
