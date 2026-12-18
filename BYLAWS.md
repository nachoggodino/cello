<div align="center">
  <img src="apps/playground/public/cello-logo-bylaws.svg" width="104" alt="" />
  <h1>Cello Bylaws</h1>
  <p>Three principles for a spreadsheet you can read as text.</p>
</div>

## I. Cello is free

Anyone can write, read, share or implement the format without permission, payment or a usage quota. The rules must remain publicly available. The [reference implementation](LICENSE) is licensed separately under GPL-3.0-only.

## II. Cello is a format

A workbook belongs to its author. Its meaning travels with the `.cel` source. A text editor, a spreadsheet editor and a command-line tool can all work with the same file. No particular app, account or hosted service is required.

## III. Cello is light

A small table should take only a few lines. Additional features should earn their place by keeping the source readable, changes easy to review and ordinary workbooks inexpensive to process.

## Rules for the format

1. **Start with a table.** A single sheet needs no declaration. Multiple sheets have explicit names.
2. **Keep calculations visible.** Formulas live alongside the data. A reader can inspect the expression behind a result.
3. **Preserve the source.** Changing a view must leave the underlying rows intact. Formatting and editing are deliberate operations.
4. **Make dependencies explicit.** A workbook declares external inputs. The host decides which files it may read. Imported data stays literal.
5. **Report errors locally.** Identify the failing input or expression and preserve the usable parts of the workbook whenever possible.

---

[Write a workbook](docs/SYNTAX.md) · [Read the specification](docs/SPEC.md) · [Check implementation coverage](docs/COMPLIANCE.md)
