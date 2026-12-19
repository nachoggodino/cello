# CLI Reference

Both `.cel` and `.cello` workbook paths are accepted; `.cel` is the primary extension. Formatting in place preserves the original filename.

Install with `npm install @nachoggodino/cello` on Node.js 24 or later. Run the local executable with `npx cello` or use `cello` inside an npm script. The compiled engine ships with the package.

```sh
npx cello validate trials.cel
npx cello evaluate trials.cel
npx cello render trials.cel -o trials.html
```

Use the [sample workbook](../README.md#a-reproducible-example) to try these commands. Relative imports resolve from the workbook directory. External sheets are read-only.

## Commands

- `cello parse <file.cel>`
  - Prints parsed AST as JSON.

- `cello --version`
  - Prints the package version.

- `cello evaluate <file.cel>`
  - Parses and evaluates formulas, prints resulting AST as JSON.

- `cello format <file.cel> [--check] [-o out.cel]`
  - Pretty-prints native Cello pipe tables with padded cells.
  - Rewrites the input file in place by default.
  - `-o` / `--out` writes formatted output to another path instead.
  - `--check` exits `0` when the file is already formatted and `1` when formatting would change it.

- `cello validate <file.cel>`
  - Parses and evaluates workbook diagnostics.
  - Prints `{ "valid": boolean, "diagnostics": [...] }` as JSON using the stable contract in [PUBLIC_API.md](./PUBLIC_API.md).
  - Exits `0` when `valid` is true, including when there are only warnings. Errors cause exit `1`.

- `cello render <file.cel> [-o out.html] [--no-eval] [--format document|fragment]`
  - Renders workbook to self-contained HTML.
  - `--format document` is the default full HTML document.
  - `--format fragment` emits an embeddable chunk without `html`, `head`, or `body` wrappers.
  - Use `--no-eval` to render formula text without evaluating formulas.
  - If `-o/--out` is provided, writes to file and prints `Wrote <absolute-path>`.
  - Otherwise prints HTML to stdout.

- `cello serve <file.cel> [--port 4321] [--host 127.0.0.1] [--open] [--no-eval]`
  - Serves a live HTML preview for a workbook.
  - Prints a local URL containing the served file name.
  - Auto-reloads the browser view when the source file changes.
  - Keeps the process warm so repeated renders reuse loaded dependencies.
  - Does not open a browser unless `--open` is provided.

- `cello help [command]`
  - Prints basic CLI help, or command-specific help for `parse`, `evaluate`, `format`, `validate`, `render`, or `serve`.

Use `validate` for a pass/fail check. `parse` and `evaluate` can print a workbook containing diagnostics and exit successfully. The [runtime options](PUBLIC_API.md#diagnostics) `strict` and `warningsAsErrors` are library options.

## Exit codes

- `0`: success
- `1`: invalid arguments, failed validation, formatting drift under `--check` or runtime failure

## Build/run notes

- Build first: `npm run build`
- Direct run example: `node dist/cli/src/cli.js render docs/examples/basic.cel -o out.html`
