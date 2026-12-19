# Cello (.cel) — Specification v1.0

This document defines the syntax and semantics of the Cello 1.0 file format. Sections 2–15 specify the language. Examples illustrate the rules. Section 17 describes the reference implementation. The npm package follows its own release cycle.

## Table of Contents

1. [Philosophy](#1-philosophy)
2. [File Structure and Sheets](#2-file-structure-and-sheets)
   - [Saved table views](#saved-table-views)
3. [Sheet Input Formats](#3-sheet-input-formats)
4. [Rows](#4-rows)
5. [Columns](#5-columns)
6. [Column Header Rows](#6-column-header-rows)
7. [Row-Level Formatting](#7-row-level-formatting)
   - [Persisted Layout Controls](#71-persisted-layout-controls)
8. [Data Types](#8-data-types)
9. [Formulas](#9-formulas)
10. [Merges](#10-merges)
11. [Inline Text Formatting](#11-inline-text-formatting)
12. [Cell Modifiers](#12-cell-modifiers)
13. [Comments](#13-comments)
14. [Error Handling](#14-error-handling)
15. [Reserved Tokens](#15-reserved-tokens)
16. [Full Example](#16-full-example)
17. [Reference implementation](#17-reference-implementation)

## 1. Philosophy

Cello stores the inputs and expressions for a calculation together as plain text. A workbook can be inspected with a text editor, compared line by line and evaluated by an independent implementation. The Bylaws describe the design principles. This specification resolves questions of syntax and behavior.

## 2. File Structure and Sheets

A Cello file (normally `.cel`, with `.cello` as an equivalent extension) contains one or more **sheets**. Each sheet is declared with `@sheet`:

```cel
@sheet SheetName [format]
```

- `SheetName` is case-sensitive. Identity comparison normalizes Unicode to NFC; duplicate names and ambiguous aliases are errors.
- `[format]` is optional — if omitted, the sheet uses native Cello syntax.
- An optional external source line can be provided immediately after the sheet declaration:
  - `-> ./exports/sales.csv`
  - The declared sheet format still controls parsing.
- Everything between two `@sheet` declarations belongs to the first.
- A file with no `@sheet` is treated as a single anonymous sheet in native Cello format.

### Saved table views

Named views are non-rendered, sheet-scoped declarations. Their pipe cells map positionally to columns:

```cel
@view Madrid sales | @where *mad* | @sort asc | |
@view Large orders [default] | | @where >100 @sort desc | |
```

Each cell accepts `@where expression`, `@sort asc`, `@sort desc`, or both. Filters combine with AND and a view has at most one sort column. Supported filters are deterministic case-insensitive contains, `*` wildcards, numeric `>`, `>=`, `<`, `<=`, exact `=value`, `is:blank`, and `is:notblank`. Numeric comparisons apply only to actual numeric cells; blanks, booleans, and text are not coerced. Sorting is stable with blanks last. Ascending orders numbers, booleans and then text (including dates); descending reverses this order. Header rows stay fixed and repeated headers create independent sections. `[default]` selects the initial interactive view. View declarations do not consume row numbers.

Use `@whereq "expression"` with a JSON string when the expression contains a literal pipe or rule keyword. For example, `@whereq "Madrid | Bilbao"` stays in a single rule cell. Ordinary `@where` filters continue to treat backslashes as literal characters.

Only one view per sheet may be the default. Activating, changing or clearing an interactive view leaves source rows intact. Editing an `@view` declaration changes the source. Filtering and sorting are unavailable on sheets with vertical merges because either operation can split a merge.

### Rendering

Sheets render as **horizontal tabs** at the top of the HTML output. The first sheet is active by default. If tabs overflow a single line, they scroll horizontally.

---

## 3. Sheet Input Formats

The `[format]` modifier on `@sheet` defines how the sheet content is parsed. Imported sheets treat their values as literal data, even when a value resembles a formula, directive, modifier, merge or alias. Edits to embedded sheets retain their declared format. Referenced files are read-only.

### 3.1 Native Cello (default)

No format modifier needed. Full Cello syntax with formulas, modifiers, merges, etc.

```
@sheet Resumen

@header | Métrica | Valor[€][2d] |
| Total ventas | =SUM(Datos!importe) |
```

### 3.2 Delimited formats

Any single character can be used as a delimiter:

```
@sheet Ventas [,]       ← comma-separated (CSV)
@sheet Ventas [csv:noheader]  ← CSV without header row
@sheet Exports [\t]     ← tab-separated (TSV)
@sheet EuroData [;]     ← semicolon-separated (Excel European)
@sheet Custom [|]       ← pipe-separated
```

Named aliases are available as shorthand:

| Alias     | Equivalent | Notes                                                                                      |
| --------- | ---------- | ------------------------------------------------------------------------------------------ |
| `[csv]`   | `[,]`      | Quoted fields and doubled quotes; multiline quoted fields are outside the supported subset |
| `[tsv]`   | `[\t]`     |                                                                                            |
| `[excel]` | `[;]`      | European Excel default                                                                     |

The `noheader` flag is available for all delimited formats:

```
@sheet Datos [csv:noheader]    ← columns assigned letters A, B, C...
@sheet Datos [\t:noheader]
```

By default the first row supplies column names. With `:noheader` it is data, addressable by coordinates starting at `A1`.

### 3.3 Markdown tables

```
@sheet Datos [markdown]

| nombre | edad | ciudad |
|--------|------|--------|
| Ana    | 25   | Madrid |
```

The separator row (`|---|---|`) is ignored. First row is treated as headers. This allows copy-pasting existing Markdown tables directly into a `.cel` file.

### 3.4 JSON

```
@sheet Datos [json]

[
  {"nombre": "Ana", "edad": 25, "ciudad": "Madrid"},
  {"nombre": "Luis", "edad": 32, "ciudad": "Barcelona"}
]
```

- Only flat arrays of objects are supported in v1.0; nested arrays and objects are diagnosed as errors.
- The first object's keys become column headers. Strings, numbers and booleans retain their JSON types. Missing fields and `null` display as empty cells.
- Foreign-format values are always literal data even when they resemble formulas, directives, modifiers, merges, or aliases.
- For complex nested JSON, flatten externally first and paste the result.

### 3.5 External sheet source

You can load a sheet from an external file while keeping the same format declaration:

```
@sheet Ventas [csv]
-> ./exports/ventas.csv
```

Rules:

- `-> path` must immediately follow the sheet declaration and requires an explicitly declared non-Cello raw-data format.
- Core parsing performs no filesystem access by default. A host must provide a read capability, base directory, and real-path-contained allowed root.
- URLs, Cello workbooks (`.cel` or `.cello`), unsupported/mismatched extensions, traversal, symlink escapes, nested arrows, and multiple sources are rejected.
- Reads are bounded by configurable byte, row, column, and cell limits. Failure is an error diagnostic; tolerant parsing continues with the remaining workbook.
- External sheets are read-only. CLI reads happen per invocation; the VS Code host watches dependencies and refreshes on creation, change, or deletion.

---

## 4. Rows

- Every row is a line containing `|` delimiters.
- Rows are **auto-numbered** starting at 1, top to bottom, per sheet.
- A **blank line** does not consume a row number and is not rendered.
- Native rows start with a `|`, optionally preceded by row-level modifier blocks. The trailing `|` is optional but recommended for readability.
- Multiple consecutive spaces inside a cell **collapse to one** on render — use spaces freely to align columns in plain text.

```
| Manzanas  | 1.20  | 50  |   ← renders as "Manzanas", "1.20", "50"
| Peras     | 0.90  | 30  |

| TOTAL     | ...   | ... |   ← row 3 (blank line is ignored)
```

---

## 5. Columns

- Columns are **auto-assigned a letter** (A, B, C... Z, AA, AB...) left to right.
- Column letters are scoped per sheet and reset at each `@sheet`.
- Both letter references and named references are always valid simultaneously.

---

## 6. Column Header Rows

A line that starts with `@header` defines **column names** for all rows below until the next header row:

```
@header | Producto | Precio | Cantidad | Total |
```

- Column names apply from the next data row downward.
- A second header row redefines names from that point on.
- Named references in formulas resolve against the active column header.
- Header rows render as `<th>` elements by default.
- Modifiers `[]` on a column header **apply to all cells in that column**.

```
@header | Producto | Precio[€][2d] | Stock[0d][bg:#fff9c4] | Activo |
```

`[hidden]` is currently parsed into column metadata (`column.hidden`) and can be used by tooling; current renderer does not hide header/cells yet.

```
@header | Producto | Precio[hidden] | Total |
```

---

## 7. Row-Level Formatting

Modifier blocks placed **before the first `|`** apply to every cell in that row. Arbitrary text before the first pipe is not part of the public Cello format.

```
| Manzanas | 1.20 | 50 | =Precio*Cantidad |
| Peras    | 0.90 | 30 | =Precio*Cantidad |
```

- Row modifiers apply to all cells on the row.
- Row-name formula references (for example `Sheet!row_name.Column`) are not supported.
- Rows are referenceable by number.
- Only modifier blocks should appear before the first pipe.

```
[bold][bg:#f5f5f5] | TOTAL | < | < | =SUM(Total) |
```

---

## 7.1 Persisted Layout Controls

Default layout is normal fixed-width columns and auto-height wrapped rows. Native sheet declarations can set sheet defaults:

```
@sheet Compact [columns:normal][rows:ellipsis]
@sheet FitBoard [columns:fit][rows:wrap]
```

Column widths are header modifiers. Values accept presets (`xshort`, `short`, `normal`, `large`, `xlarge`, `xxlarge`), bare numbers as `ch`, explicit `ch`, explicit `px`, aliases, or `[fit]`.

```
@header | Status[width:xshort] | Title[width:normal] | Description[fit] |
```

Each physical column uses the last header that declares that column, including for rows above the first header. Selecting a cell leaves widths and automatic heights unchanged. The visual editor sizes rows from formatted values and measures fitted columns from unmerged cells.

Fit and Wrap toggle the effective mode. When the requested mode matches the sheet default, the editor removes the local override. Width → Default also clears a column width or fit override. Row controls are unavailable on header rows.

Row display controls are row-prefix modifiers. Rows default to `[wrap][height:auto]`; explicit `[height:...]` limits the visible area.

```
[wrap] | ok | Long content |
[wrap][height:3] | yes | Clamped long content |
[ellipsis][height:1] | no | Compact clipped row |
```

Aliases are project-level and namespace-scoped:

```
@tone notes [color:#334155][bg:#f8fafc]
@width description [width:large]
@height note [height:3]
```

They are used as `[tone:notes]`, `[width:description]`, and `[height:note]`; bare alias use is invalid. Precedence is column/row modifier, then sheet default, then renderer/editor default. Height presets are `1`, `2`, `5` and `auto`. A bare height denotes a line count. Explicit pixel heights use `px`. Width presets from `xshort` to `xxlarge` are 3, 6, 12, 36, 60 and 120 `ch` respectively.

---

## 8. Data Types

Types are inferred automatically:

| Type    | Rule                      | Example      |
| ------- | ------------------------- | ------------ |
| Number  | Parseable as numeric      | `42`, `3.14` |
| Date    | Matches `YYYY-MM-DD`      | `2024-01-15` |
| Boolean | Literal `TRUE` or `FALSE` | `TRUE`       |
| Text    | Anything else             | `hello`, `—` |

Force text type with double quotes:

```
| "123" |     ← text, not number
| "TRUE" |    ← text, not boolean
```

---

## 9. Formulas

An unquoted native cell beginning with `=` is a formula. Evaluation is delegated to HyperFormula, with Cello-side translation for supported named column references.

```
| =Precio*Cantidad       |
| =SUM(Total)            |
| =B2*C2                 |
| =IF(Margen>0.2,"✓","✗") |
```

Both **named references** and **coordinate references** are valid and can be mixed freely.

### 9.1 Column range references

```
=Precio               ← current row's Precio cell, current sheet
=SUM(Precio)          ← Precio rows before current formula row, current sheet
=SUM(Precio[*])       ← full Precio data column, current sheet
=SUM(Precio[2:5])     ← rows 2–5 of Precio column
=Precio[2]            ← row 2 of Precio column
=AVERAGE(Margen)      ← Margen rows before current formula row
```

Same-sheet named column references are context-sensitive:

- In scalar context, `Precio` resolves to the current row cell in that column.
- In aggregate/range context on the same sheet, `Precio` resolves from the first data row up to the row before the formula row. On the first data row this range is empty. The same rule applies to each bare column argument, including in `SUM(1, Precio)`. Quoted strings are preserved. This prevents footer totals like `=SUM(Precio)` from including themselves.
- `Precio[*]` forces the full data span of the column, including rows below the formula row.

### 9.2 Cross-sheet references

Use `!` as the separator:

```
=SUM(Ventas!Total)
=SUM(Ventas!Total[*])
=Ventas!Total[2]
=Ventas!B4
=COUNTIF(Datos!edad,25)
```

`!!` is an alias for the first sheet name in the workbook:

```
=SUM(!!amount)
```

Named-reference translation is intentionally narrow. Row-name dot references such
as `Sales!north.Total` and direct file-style formula addressing are not part of
Cello 1.0; use named columns or explicit A1 coordinates instead. HyperFormula's
`COUNT` counts numeric values, while `COUNTA` counts non-empty text and mixed
values.

### 9.3 Formula evaluation order

Dependencies are resolved automatically via topological sort (HyperFormula). Circular references produce calculation errors.

---

## 10. Merges

### 10.1 Horizontal merge

A cell containing only `<` merges with the previous cell (extends rightward):

```
| ## Informe Q1 | <  | <  | valor |   ← spans 3 columns
```

### 10.2 Vertical merge

A cell containing only `^` merges with the cell directly above (extends downward):

```
| Grupo A | val1 |
| ^       | val2 |   ← "Grupo A" spans 2 rows
| ^       | val3 |   ← spans 3 rows
| Grupo B | val4 |
```

### 10.3 Parser resolution

Each merge token must occupy its cell alone, without a value or modifiers. No lookahead required — `<` looks left in the current row, `^` looks up in the previous row at the same column index.

---

## 11. Inline Text Formatting

Markdown-style inline formatting is supported inside cell content:

| Syntax      | Result                     |
| ----------- | -------------------------- |
| `*texto*`   | **bold**                   |
| `_texto_`   | _italic_                   |
| `~~texto~~` | ~~strikethrough~~          |
| `# texto`   | Heading style (`cello-h2`) |
| `## texto`  | Heading style (`cello-h1`) |
| `### texto` | Heading style (`cello-h3`) |

`#`, `##`, and `###` apply to the entire cell and cannot be combined with other inline formatting in the same cell.

---

## 12. Cell Modifiers

Modifiers control formatting and rendering. They appear after a value with no space:

```
celda[bold][bg:red]
```

**Modifier scope and inheritance:**

| Where applied                          | Scope                    |
| -------------------------------------- | ------------------------ |
| Column header `@header \| Col[mod] \|` | All cells in that column |
| Row prefix `[bold] \| Total \|`        | All cells in that row    |
| Individual cell `value[mod]`           | That cell only           |

Individual cell modifiers **override** column and row modifiers on conflict. Row modifiers override column modifiers.

### 12.1 Column defaults

`default` is a column-only behavior declared in a non-rendered `@defaults` row below the active header. Header, row, and cell-level default modifiers are ignored. Defaults that start with `=` are formulas. Defaults that do not start with `=` are parsed as literal values. Explicit row values and formulas always win over the column default.

```
@header   | Status    | Qty | Price | Total[€][2d] |
@defaults | "Pending" |     |       | =Qty*Price   |
|         | 2   | 3   |     |
| Done    | 4   | 5   | 99  |
```

`@defaults` rows update column metadata only. They do not render and do not consume row numbers.

### 12.2 Numeric format

| Modifier | Meaning                                |
| -------- | -------------------------------------- |
| `[€]`    | Prefix with € symbol                   |
| `[$]`    | Prefix with $ symbol                   |
| `[£]`    | Prefix with £ symbol                   |
| `[%]`    | Percentage format                      |
| `[Nd]`   | N decimal places (e.g. `[2d]`, `[0d]`) |

These modifiers are parsed, preserved in AST, and applied by the renderer to numeric cells, including evaluated formula cells such as `=SUM(Amount)[$][2d]`. When used on a column header, they apply to every numeric cell in that column. Row and cell modifiers follow the normal precedence rules, so a row or cell can override column decimal/currency choices. Percent display multiplies numeric values by 100 before appending `%`.

### 12.3 Color

| Syntax                  | Meaning                                |
| ----------------------- | -------------------------------------- |
| `[#rrggbb]`             | Text color (hex)                       |
| `[bg:#rrggbb]`          | Background color (hex)                 |
| `[colorname]`           | Text color (CSS named color)           |
| `[color:value]`         | Text color (hex or CSS named color)    |
| `[bg:colorname]`        | Background color (CSS named color)     |
| `[#bg:#rrggbb:#rrggbb]` | Both colors shorthand: background:text |

Named colors are standard CSS color names (`red`, `blue`, `green`, `orange`, `gold`, etc.).

### 12.4 Style

| Modifier   | Meaning                                                       |
| ---------- | ------------------------------------------------------------- |
| `[bold]`   | Bold text                                                     |
| `[italic]` | Italic text                                                   |
| `[strike]` | Strikethrough                                                 |
| `[hidden]` | Parsed metadata flag (render-time hiding not implemented yet) |

### 12.5 Tone presets

| Modifier        | Meaning                          |
| --------------- | -------------------------------- |
| `[tone:ok]`     | Positive/success emphasis        |
| `[tone:warn]`   | Warning/caution emphasis         |
| `[tone:error]`  | Error/failure emphasis           |
| `[tone:info]`   | Informational emphasis           |
| `[tone:muted]`  | Secondary/de-emphasized emphasis |
| `[tone:accent]` | Primary highlight emphasis       |

Tone presets are rendered as CSS classes (`cello-tone-*`) rather than inline colors so host applications can override them with custom CSS. The built-in renderer defines default foreground/background pairs through CSS variables on `.cello-workbook`.

### 12.6 Combined example

```
@header | Producto | Precio[€][2d] | Margen[%][1d][bg:#e8f5e9] |

| A[tone:accent] | 10 | 0.25 |
| B[tone:ok] | 20 | 0.40 |
[bold][bg:#f0f0f0] | ## TOTAL | =SUM(Precio) | |
```

---

## 13. Comments

Supported **outside rows only**, using `//`. Not supported inside cell values.

```
// Annual sales report — generated by agent on 2024-01-15

@sheet Datos [csv]
// Raw data from CRM export
nombre,edad,importe
Ana,25,120
```

---

## 14. Error Handling

Primary non-strict contract: parsing/evaluation tries to continue and diagnostics accumulate on `workbook.diagnostics`.

| Stage              | Behavior                                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- |
| Parse              | Non-row native lines -> warning diagnostics and skipped                                                              |
| Parse (json sheet) | Invalid or non-flat JSON -> error diagnostic + single fallback text row                                              |
| External source    | Missing capability, unsafe path, unsupported content, or limit violation -> error diagnostic                         |
| Evaluate           | Missing HyperFormula -> warning, formulas left unresolved                                                            |
| Evaluate           | Syntax, unknown-reference, and runtime failures -> distinct error diagnostics; safe cell fallback remains renderable |

**Strict mode:** `strict: true` propagates parse/evaluate throws; warnings alone do not throw. Ordinary `validate()` fails on every error category and succeeds with warnings. `structuralOnly` explicitly skips formula evaluation; `warningsAsErrors` is available for repository-quality gates.

Duplicate sheet names or alias identities are ambiguous. The reference renderer rejects such a workbook even in tolerant mode.

---

## 15. Reserved Tokens

| Token                                 | Meaning                              |
| ------------------------------------- | ------------------------------------ |
| `\|`                                  | Native cell separator                |
| `@defaults`                           | Column defaults                      |
| `@tone`, `@width`, `@height`          | Named presentation settings          |
| `@view`, `@where`, `@whereq`, `@sort` | Saved views and rules                |
| `!!`                                  | First sheet                          |
| `[*]`                                 | Full column span                     |
| `@sheet`                              | Sheet declaration                    |
| `=`                                   | Formula prefix (start of cell value) |
| `<`                                   | Horizontal merge continuation        |
| `^`                                   | Vertical merge continuation          |
| `@header`                             | Column header row marker             |
| `//`                                  | Comment (outside rows only)          |
| `"..."`                               | Force text type                      |
| `!`                                   | Cross-sheet reference separator      |
| `->`                                  | External sheet source line           |
| `[n]`                                 | Single row in column references      |
| `[n:m]`                               | Row range in column references       |
| `[...]`                               | Modifier block                       |

---

## 16. Full Example

```cel
@sheet Data [csv]
region,units,price
North,18,140
South,11,210

@sheet Analysis
@header | Region | Revenue[€][2d] |
| North | =Data!units[2]*Data!price[2] |
| South | =Data!units[3]*Data!price[3] |
[bold] | Total | =SUM(Revenue) |
```

Data includes a header at row 1. The calculated amounts are 2,520 and 2,310. The footer sums those two values to 4,830.

## 17. Reference implementation

The Rust core parses the workbook, resolves names and translates references. HyperFormula evaluates the resulting calculation graph. The public JavaScript API accepts source text. The implementation and package version can change independently of the format version.

### HTML rendering

`format: "document"` is the default and returns a self-contained HTML document (`<!doctype html>`) with `html`, `head`, and `body` wrappers. It includes a restrictive Content Security Policy and a per-render nonce for its optional interaction script. `format: "fragment"` returns inline CSS, the workbook container, and nonce-bearing inline JS for embedding into an appropriately configured parent. All workbook/imported values are context-escaped; raw HTML and unsafe URL execution are unsupported. No external dependencies are required in either format.

Rendered tables include spreadsheet coordinate chrome: a synthetic top row displays column letters (`A`, `B`, `C`...), and a synthetic first column displays semantic row numbers. This chrome is presentation-only; it is not part of the AST or `.cel` source text. Header rows use the same row numbering as formulas, so a header at the top of a sheet is row `1` and the first value row below it is row `2`.

### Source-preserving changes

The AST is a semantic projection and is not a lossless source representation. The public
API therefore does not provide an AST-to-`.cel` serializer. Source-authoritative tools
retain the original text and apply bounded changes through `formatSource` or editor
document commands.

```
source + command → minimal source patch → reparse and verify
```

This preserves comments, unknown or malformed fragments, line endings, spacing outside
the authorized formatting scope, and explicit/omitted/default-derived cell provenance.
Internal syntax emitters may create individual cells, rows, declarations, or entirely
new sheets when a document command has no existing source span to patch.
