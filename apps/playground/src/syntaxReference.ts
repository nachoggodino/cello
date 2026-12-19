export interface SyntaxExample {
  title: string;
  description: string;
  code: string;
}

export const syntaxExamples: SyntaxExample[] = [
  {
    title: "Workbooks, sheets and rows",
    description:
      "Use .cel or .cello. Each @sheet starts a new, case-sensitive sheet; omit it for one anonymous native sheet. Start native rows with a pipe; the closing pipe is optional. Pipes separate cells, and blank lines do not count as rows. Columns use A, B, … AA; rows start at 1. // starts a comment outside a row.",
    code: `// A two-sheet workbook
@sheet Budget
| Hosting | 20 |

| Storage | 5 |
@sheet Notes
| Review | Friday`
  },
  {
    title: "Headers and column names",
    description:
      "@header names columns for subsequent rows. Headers count as rows and can be repeated to redefine the names. Named and A1 references coexist. Header modifiers apply to the entire column.",
    code: `@header | Item | Qty | Price[€][2d] |
| Bow | 2 | 80 |
@header | Item | Units | Cost[€] |
| String | 4 | 12 |`
  },
  {
    title: "Value types",
    description:
      "Numbers, ISO dates (YYYY-MM-DD), TRUE/FALSE, text and empty cells are inferred automatically. Double quotes force text, even for formula-like or numeric values. Repeated spaces in an unquoted cell collapse on render.",
    code: `| 42 | 3.14 | 2026-01-15 | TRUE |
| FALSE | North | "00123" | |
| "TRUE" | "=1+2" | "2026-01-15" | |`
  },
  {
    title: "Column defaults",
    description: "@defaults is a non-rendered row aligned with the active header. It supplies literal or formula values to empty cells; explicit values or formulas always win.",
    code: `@header | Status | Qty | Price | Total |
@defaults | Pending | | | =Qty*Price |
| | 2 | 80 | |
| Done | 4 | 22 | 99 |`
  },
  {
    title: "Formulas and same-row references",
    description:
      "Start an unquoted value with =. Mix A1 coordinates and named columns, arithmetic, comparisons and HyperFormula functions. A bare column in scalar context refers to the current row; SUM, AVERAGE and similar range arguments refer to previous data rows.",
    code: `@header | Qty | Price | Total | Check |
| 2 | 80 | =Qty*Price | =IF(C2>100,"High","Low") |
| 4 | 22 | =A3*B3 | =IF(Total>100,"High","Low") |
[bold] | | | =SUM(Total) | =AVERAGE(Price) |`
  },
  {
    title: "Ranges and row selectors",
    description:
      "A1:B3 is a coordinate range. Name[n] selects a physical row; Name[n:m] selects an inclusive range. Name[*] forces the complete data column (avoid including the formula itself). COUNT counts numbers; COUNTA counts non-empty values.",
    code: `@header | Amount | Pick | Slice | Full |
| 10 | =Amount[3] | =SUM(Amount[2:3]) | =SUM(Amount[*]) |
| 20 | =SUM(A2:A3) | =COUNT(Amount[*]) | =COUNTA(Amount[*]) |`
  },
  {
    title: "Cross-sheet references",
    description:
      "Use Sheet!Column or Sheet!A1 for another sheet. A bare cross-sheet aggregate uses that sheet's data column. Explicit row/range selectors work across sheets; !! refers to the first sheet. Sheet names are case-sensitive.",
    code: `@sheet Sales
@header | Region | Amount |
| Madrid | 120 |
| Bilbao | 80 |
@sheet Summary
| All sales | =SUM(Sales!Amount) |
| Full column | =SUM(Sales!Amount[*]) |
| Madrid | =Sales!Amount[2] |
| First coordinate | =Sales!B2 |
| First sheet | =SUM(!!Amount) |
| Range | =SUM(Sales!Amount[2:3]) |`
  },
  {
    title: "Saved views, filters and sorting",
    description:
      "@view cells correspond to columns; [default] selects the initial view. @where accepts case-insensitive contains or * wildcards, exact =value, >, >=, <, <=, is:blank and is:notblank. Combine filters with AND and at most one @sort asc/desc. Use @whereq with a JSON string for pipes or rule keywords. Views do not change source order or formulas; vertical merges cannot be filtered or sorted.",
    code: `@header | City | Amount | Note |
@view Madrid | @where Mad | | |
@view Large orders [default] | @where *mad* | @where >=100 @sort desc | |
@view Small | | @where <100 @sort asc | |
@view Exact | @where =Bilbao | @where <=80 | |
@view Positive | | @where >0 | @where is:notblank |
@view Missing | | | @where is:blank |
@view Combined | @whereq "Madrid | Bilbao" | | |
| Madrid | 120 | Paid |
| Bilbao | 80 | |
| Madrid | 50 | Pending |`
  },
  {
    title: "Horizontal and vertical merges",
    description:
      "A cell containing only < extends the cell on its left; ^ extends the cell above. Merge tokens must appear alone, without modifiers. Use them for grouped rows and multi-column titles.",
    code: `| ## Quarterly report | < | < |
| Group A | Madrid | 120 |
| ^ | Bilbao | 80 |
| Group B | Valencia | 90 |`
  },
  {
    title: "Inline text formatting",
    description:
      "*text* is bold, _text_ italic and ~~text~~ struck through. #, ## and ### give the whole cell a heading style (## is the largest); do not combine heading markers with other inline formatting.",
    code: `| *Bold* | _Italic_ | ~~Cancelled~~ |
| # Heading | ## Main heading | ### Subheading |`
  },
  {
    title: "Cell, row and column modifiers",
    description:
      "Append [modifier] directly to a cell, put modifiers before the first pipe to style a row, or apply them to a column header. Cell overrides row, which overrides column. Use [bold], [italic], [strike] and [hidden] (metadata only; not visually hidden).",
    code: `@header | Status[italic] | Value[bold] | Internal[hidden] |
| Ready[bold] | 2 | ID |
[bold] | Total | 2[italic] | |
| Cancelled[strike] | 0 | |`
  },
  {
    title: "Currency, percent and decimals",
    description: "Use [€], [$] or [£] for currency, [%] for a percentage (0.25 displays as 25%), and [Nd] for N decimal places. Formats apply to numbers and formula results.",
    code: `@header | Euros[€][2d] | Dollars[$][0d] | Pounds[£] | Rate[%][1d] |
| 12.5 | 20 | 8 | 0.25 |
| =A2*2 | 30[$][2d] | 16 | 0.5 |`
  },
  {
    title: "Text and background colors",
    description:
      "Use [#rrggbb], [colorname] or [color:value] for text; [bg:value] for the background. [#bg:background:text] combines two hex colors. Colors accept hex or standard CSS named colors.",
    code: `| Red[red] | Blue[#2563eb] | Slate[color:#334155] |
| Warm[bg:gold] | Highlight[bg:#fff9c4] | Dark[#bg:#1f2937:#ffffff] |`
  },
  {
    title: "Semantic tones",
    description:
      "Use [tone:ok], [tone:warn], [tone:error], [tone:info], [tone:muted] and [tone:accent] for success, caution, failure, information, secondary text and primary emphasis.",
    code: `| Ready[tone:ok] | Review[tone:warn] | Failed[tone:error] |
| Note[tone:info] | Archived[tone:muted] | Focus[tone:accent] |`
  },
  {
    title: "Sheet layout and column widths",
    description:
      "Set native sheet defaults with [columns:normal/fit] and [rows:wrap/ellipsis] (normal and wrap are defaults). Header [width:...] overrides the sheet: xshort, short, normal, large, xlarge, xxlarge are 3, 6, 12, 36, 60, 120ch. Use bare numbers (ch), explicit ch or px, or [fit] to size to content.",
    code: `@sheet Compact [columns:normal][rows:ellipsis]
@header | ID[width:xshort] | Title[width:large] | Note[fit] |
| 1 | Task | Longer content |
@sheet FitBoard [columns:fit][rows:wrap]
@header | Item[width:18] | Qty[width:6ch] | Price[width:80px] |
| Bow | 2 | 80 |`
  },
  {
    title: "Row display and height",
    description:
      "Row-prefix [wrap] wraps content and [ellipsis] clips overflow. [height:auto] uses automatic height; a bare number limits lines (presets 1, 2, 5), or specify px. A row override takes precedence over the sheet default.",
    code: `@header | Status | Note |
[wrap][height:auto] | Ready | Automatic height |
[wrap][height:3] | Review | At most three lines |
[ellipsis][height:1] | Done | Compact row |
[wrap][height:48px] | In progress | Pixel height |`
  },
  {
    title: "Named presentation aliases",
    description:
      "@tone, @width and @height declare workbook-wide reusable settings. Refer to them with [tone:name], [width:name] and [height:name]; bare names are not valid aliases. Names are scoped to their own namespace.",
    code: `@tone notes [color:#334155][bg:#f8fafc]
@width description [width:large]
@height note [height:3]
@sheet Roadmap
@header | Status | Description[width:description] |
[height:note] | Ready[tone:notes] | Reusable style |`
  },
  {
    title: "Delimited imports (CSV, TSV and more)",
    description:
      "Declare [csv] or [,], [tsv] or [\\t], [excel] or [;], or any single-character delimiter such as [|]. The first row is a header unless you add :noheader. Quoted fields and doubled quotes are supported; multiline quoted fields are not. All imported values are literal data.",
    code: `@sheet Sales [csv]
Item,Qty
"Bow, large",2
"Strings ""A""",4
@sheet Export [tsv]
Item\tQty
Bow\t2
@sheet Europe [excel]
Item;Qty
Bow;2
@sheet Raw [|:noheader]
Bow|2
Strings|4`
  },
  {
    title: "Markdown and JSON imports",
    description:
      "[markdown] reads a Markdown table; its separator is ignored. [json] accepts a flat array of objects. The first object's keys become headers; missing fields or null become empty. Nested structures are unsupported. Imported formulas and markup-like tokens remain literal.",
    code: `@sheet Inventory [markdown]
| Item | Qty |
| --- | --- |
| Bow | 2 |
@sheet Data [json]
[
  {"item": "Bow", "qty": 2, "active": true},
  {"item": "=1+2", "qty": null}
]`
  },
  {
    title: "External data files",
    description:
      "Put -> path immediately after an explicitly imported sheet declaration. A capable host (CLI or VS Code) reads a matching local raw-data file inside its allowed root; the sheet is read-only. URLs, other Cello files or paths outside the root are unsupported. For this example, create sales.csv with the header Item,Qty and a row Bow,2. The Playground has no external file access.",
    code: `@sheet Sales [csv]
-> ./sales.csv`
  }
];
