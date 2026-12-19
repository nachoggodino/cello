# Writing a Cello workbook

A Cello file is plain text. Use `.cel` by default; `.cello` is an equivalent extension. Paste the examples into the [Playground](https://playcello.app) or save them in a text editor. This guide builds a small table of measurements, then shows how to reuse the same data in another sheet.

[Rows](#rows-and-headers) · [Formulas](#formulas-and-ranges) · [Views](#filtered-views) · [Layout](#layout-and-merges) · [Imports](#imported-data) · [Reference](SPEC.md)

## Rows and headers

```cel
@sheet Trials
@header | Sample | Mass | Volume | Density[2d] |
| A | 12 | 4 | =Mass/Volume |
| B | 15 | 6 | =Mass/Volume |
```

Each pipe separates two cells. The header occupies row 1 and gives names to columns. Sample A has a mass of 12 g and a volume of 4 mL. Its density is **3.00 g/mL**. Sample B gives **2.50 g/mL**. The `[2d]` modifier controls display precision.

- Omit `@sheet Trials` for a single anonymous sheet. A new `@sheet` starts another sheet.
- Use `//` on its own line for a comment. Comments and blank lines consume no row numbers.
- Write `"00123"` to preserve an identifier as text. Unquoted numbers, ISO dates and `TRUE` or `FALSE` have inferred types.
- Another `@header` changes the names available to subsequent rows.

## Formulas and ranges

Replace the first example with this equivalent calculation. A default fills each empty Density cell. An explicit value or formula takes precedence.

```cel
@sheet Trials
@header   | Sample | Mass | Volume | Density[2d] |
@defaults |        |      |        | =Mass/Volume |
| A | 12 | 4 | |
| B | 15 | 6 | |

@sheet Summary
@header | Statistic | Density[2d] |
| Mean | =AVERAGE(Trials!Density[*]) |
| Pooled | =SUM(Trials!Mass[*])/SUM(Trials!Volume[*]) |
```

The mean weights both samples equally and gives **2.75**. Pooling divides the total mass by total volume and gives **2.70**. Keeping the expressions visible makes that distinction reviewable.

| Expression             | Interpretation                                                      |
| ---------------------- | ------------------------------------------------------------------- |
| `=B2/C2`               | Divide two cells by coordinate.                                     |
| `=Mass/Volume`         | Use the current row on the same sheet.                              |
| `=SUM(Mass)`           | Sum preceding data rows on this sheet. A footer excludes itself.    |
| `=SUM(Mass[2:3])`      | Sum the inclusive range from row 2 to row 3.                        |
| `=Trials!Mass[2]`      | Read row 2 on Trials.                                               |
| `=SUM(Trials!Mass[*])` | Include the full data column, even rows below the current position. |
| `=SUM(!!Mass)`         | Refer to the first sheet in the file.                               |

Place full-column totals on another sheet or outside the summed column to avoid a circular reference.

## Filtered views

Insert this line under the Trials header to display the samples with mass at least 12 g, ordered by decreasing density.

```cel
@view By density [default] | | @where >=12 | | @sort desc |
```

Each rule lines up with a column. Blank rule cells skip columns. Filters combine with AND. A view has at most one sort key. Use `@where *lab*` for a text pattern, `@where is:blank` for missing values or `@whereq "A | B"` for a literal pipe.

The declaration is saved in the file. Switching views leaves source rows and formula addresses intact. Sheets with vertical merges do not support sorting or filtering.

## Layout and merges

```cel
@tone note [color:#334155][bg:#f8fafc]
@sheet Notes [columns:fit][rows:wrap]
@header | Sample | Observation[width:large] |
[bold] | ## Run 1 | < |
| A | Stable[tone:ok] |
| ^ | Repeat measurement[tone:note] |
```

- A lone `<` extends the cell on the left. A lone `^` extends the one above.
- Set column styles in the header, row styles before the first pipe and cell styles after a value. Cell styles override row styles, which override column styles.
- Use `[€][2d]` for currency, `[%]` for percentages and `[bg:#fff9c4]` for a background. Inline `*bold*`, `_italic_` and `~~strikethrough~~` apply within text.
- Set width on a header with `[fit]` or `[width:24ch]`. Set row height with `[height:3]`. Reuse named settings with `@tone`, `@width` and `@height`.

## Imported data

```cel
@sheet Measurements [csv]
sample,mass,volume
A,12,4
B,15,6

@sheet Results
@header | Metric | Value |
| Total mass | =SUM(Measurements!mass[*]) |
```

The first line supplies column names. Use `[csv:noheader]` when the first row contains data. Other input formats include `[tsv]`, `[excel]` for semicolon-separated text, single-character delimiters, `[markdown]` tables and `[json]` arrays of flat objects. Imported values are literal. Put formulas in a native sheet.

To read a separate file, replace the Measurements sheet and its data with these two lines.

```cel
@sheet Measurements [csv]
-> ./measurements.csv
```

The file is read-only. The CLI resolves the path relative to the workbook. Library callers must [grant access explicitly](PUBLIC_API.md#node-adapter).

## Check the result

After [installation](../README.md#command-line), run `npx cello validate trials.cel`. An error makes validation fail. A warning alone allows a successful exit. Run `npx cello render trials.cel -o trials.html` to inspect the result offline.

Explore [more examples](examples/feature_showcase.cel) or consult the [format specification](SPEC.md) for precise rules.
