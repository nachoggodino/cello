<!-- cello-spec-sha256: d2e5c6b3a898932215f69c37eb52a2b3fc9455827485e0fabcd7bde6e4f96342 -->

# Cello Authoring Reference

This is the compact installed reference for day-to-day Cello authoring. For canonical syntax details and edge cases, read [SPEC.md](SPEC.md). For formula selection and syntax, read [hyperformula-functions.md](hyperformula-functions.md).

## Minimal Structure

```cel
@sheet Budget
@header | Service | Amount[€][2d] |
| Hosting | 20 |
[bold] | Total | =SUM(Amount) |
```

A workbook (`.cel` or `.cello`) contains one or more sheets. A sheet starts with `@sheet Name [format]`. If no sheet is declared, the file is one anonymous native Cello sheet.

Sheet names are case-sensitive. Sheet content continues until the next `@sheet`.

## Sheet Formats

| Format              | Use                                               |
| ------------------- | ------------------------------------------------- |
| Native, no modifier | Formulas, formatting, headers, merges, dashboards |
| `[csv]` or `[,]`    | Comma-separated source data                       |
| `[tsv]` or `[\t]`   | Tab-separated source data                         |
| `[excel]` or `[;]`  | Semicolon-separated source data                   |
| `[markdown]`        | Pasted Markdown tables                            |
| `[json]`            | Flat arrays of objects                            |
| `[x:noheader]`      | Delimited input where the first row is data       |

External source (requires the referenced CSV to exist):

```text
@sheet Sales [csv]
-> ./exports/sales.csv
```

The `->` line must appear immediately after `@sheet` and before row content. External inputs are local read-only raw data; neither Cello files nor URLs are supported. Imported values are literal even when they resemble formulas.

## Native Rows

Native rows are pipe-separated:

```cel
| Product | Price | Quantity |
| Apple | 1.20 | 5 |
```

Native rows start with a pipe, optionally preceded by row modifiers. Trailing pipes are optional but recommended. Blank lines do not consume row numbers. Headers do consume row numbers.

## Headers

```cel
@header | Product | Price[€][2d] | Quantity[0d] | Total[€][2d] |
| Apple | 1.20 | 5 | =Price*Quantity |
```

Headers apply from the next data row downward. A later `@header` replaces active column names from that point. Column letters are still available.

## Saved Views

Use column-aligned `@view` declarations for reusable filters and sorting:

```cel
@header | City | Amount | Product |
@view Madrid sales | @where *mad* | @sort asc | |
@view Large orders [default] | | @where >100 @sort desc | |
| Madrid | 120 | Apple |
| Bilbao | 80 | Pear |
```

Filters across columns combine with AND. Text matching is case-insensitive and supports `*`; numeric comparisons use `>`, `>=`, `<`, or `<=`; exact matches use `=value`; blank checks use `is:blank` or `is:notblank`. A view may sort one column with `@sort asc` or `@sort desc`. Views do not consume data row numbers, change source order, or change which rows formulas reference. A sheet has at most one default view. Do not filter or sort a vertically merged sheet.

Use `@whereq "expression"` with a JSON string when the expression contains a literal pipe or rule keyword. For example, `@whereq "Madrid | Bilbao"` stays in a single rule cell. Ordinary `@where` filters continue to treat backslashes as literal characters.

## Defaults

Use `@defaults` for empty cells that should receive a column formula or literal fallback:

```cel
@header   | Product | Price[€][2d] | Quantity[0d] | Total[€][2d] |
@defaults |         |              |              | =Price*Quantity |
| Apple | 1.20 | 5 | |
| Pear | 0.90 | 3 | |
```

Defaults that start with `=` are formulas. Defaults that do not start with `=` are literal values, so use `"Pending"` or `0` directly. Defaults do not render and do not consume row numbers. Explicit values and explicit formulas win.

## Types

| Type        | Example             |
| ----------- | ------------------- |
| Number      | `42`, `3.14`        |
| Date        | `2026-01-15`        |
| Boolean     | `TRUE`, `FALSE`     |
| Text        | `North`, `pending`  |
| Forced text | `"00123"`, `"TRUE"` |

## Formulas

| Pattern                | Meaning                                                    |
| ---------------------- | ---------------------------------------------------------- |
| `=B2*C2`               | Coordinate reference                                       |
| `=Price*Quantity`      | Same-row named column reference                            |
| `=SUM(Total)`          | Sum previous rows in current sheet                         |
| `=SUM(Total[*])`       | Sum full named column (avoid including the formula itself) |
| `=SUM(Total[2:5])`     | Sum row slice                                              |
| `=Total[2]`            | Single row in named column                                 |
| `=Sales!B4`            | Cross-sheet coordinate                                     |
| `=Sales!Total[2]`      | Cross-sheet named row                                      |
| `=SUM(Sales!Total[*])` | Cross-sheet named full column                              |
| `=SUM(!!Amount)`       | Named column on first sheet                                |

In scalar formulas, a bare column name means the current row. In aggregate formulas, a bare column name means previous rows above the formula row.

Explicit row selectors include header rows in the physical numbering. Use `COUNT` for numeric cells and `COUNTA` for non-empty text or mixed cells. See [hyperformula-functions.md](hyperformula-functions.md) for a curated function reference. Named-reference translation is intentionally narrow in the current implementation. If a complex formula does not resolve as intended, use explicit A1 coordinates.

## Modifiers

| Modifier                                                                                   | Meaning                                                               |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| `[€]`, `[$]`, `[£]`                                                                        | Currency display                                                      |
| `[%]`                                                                                      | Percent display                                                       |
| `[0d]`, `[1d]`, `[2d]`                                                                     | Decimal places                                                        |
| `[bold]`, `[italic]`, `[strike]`                                                           | Text emphasis                                                         |
| `[#rrggbb]`, `[colorname]`, `[color:value]`                                                | Text color                                                            |
| `[bg:#rrggbb]`, `[bg:colorname]`                                                           | Background color                                                      |
| `[#bg:#rrggbb:#rrggbb]`                                                                    | Background and text shorthand                                         |
| `[tone:ok]`, `[tone:warn]`, `[tone:error]`, `[tone:info]`, `[tone:muted]`, `[tone:accent]` | Semantic tone                                                         |
| `[hidden]`                                                                                 | Hidden metadata for tooling; current renderer does not hide cells yet |

Scopes:

```cel
@header | Status | Amount[€][2d] |
| Late[tone:error] | 1200 |
[bold] | Total | =SUM(Amount)[$][2d] |
```

Precedence is `cell > row > column`.

## Merges And Inline Formatting

Merge tokens:

```cel
| ## Quarterly Report | < | < | 2026 |
| Region | City | Owner | Revenue |
| North | Madrid | Ana | 1200 |
| ^ | Bilbao | Luis | 900 |
```

`<` merges with the visible cell on the left. `^` merges with the visible cell above. Merge tokens must be alone in the cell.

Inline formatting:

| Syntax     | Meaning                    |
| ---------- | -------------------------- |
| `*text*`   | Bold                       |
| `_text_`   | Italic                     |
| `~~text~~` | Strikethrough              |
| `# text`   | Heading-style cell         |
| `## text`  | Larger heading-style cell  |
| `### text` | Smaller heading-style cell |

## Comments And Reserved Tokens

Comments start with `//` and are valid outside rows only.

Reserved tokens: `@sheet`, `[format]`, `->`, `|`, `@header`, `@defaults`, `@view`, `@where`, `@whereq`, `@sort`, `=`, `!`, `!!`, `[n:m]`, `[*]`, `<`, `^`, `//`, and `"..."`.
