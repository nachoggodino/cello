export interface SyntaxExample {
  title: string;
  description: string;
  code: string;
}

export const syntaxExamples: SyntaxExample[] = [
  {
    title: "Workbooks, sheets and rows",
    description: "Native rows start with a pipe. Blank lines are ignored; the final pipe is optional.",
    code: `// .cel / .cello; @sheet optional
@sheet Budget
| Hosting | 20 |

| Storage | 5 |
@sheet Notes
| Review | Friday`
  },
  {
    title: "Headers and column names",
    description: "Headers name columns and can apply styles to all their cells.",
    code: `@header | Item | Qty | Price[€][2d] |
| Bow | 2 | 80 |
@header | Item | Units | Cost[€] |
| String | 4 | 12 |`
  },
  {
    title: "Value types",
    description: "Types are inferred; double quotes force text.",
    code: `| 42 | 3.14 | 2026-01-15 | TRUE |
| FALSE | North | "00123" | |
| "TRUE" | "=1+2" | "2026-01-15" | |`
  },
  {
    title: "Column defaults",
    description: "Defaults fill empty cells with values or formulas.",
    code: `@header | Status | Qty | Price | Total |
@defaults | Pending | | | =Qty*Price |
| | 2 | 80 | |
| Done | 4 | 22 | 99 |`
  },
  {
    title: "Formulas and same-row references",
    description: "Formulas start with =; named aggregates use earlier rows.",
    code: `@header | Qty | Price | Total | Check |
| 2 | 80 | =Qty*Price | =IF(C2>100,"High","Low") |
| 4 | 22 | =A3*B3 | =IF(Total>100,"High","Low") |
[bold] | | | =SUM(Total) | =AVERAGE(Price) |`
  },
  {
    title: "Ranges and row selectors",
    description: "Use [n] for a row, [n:m] for a range, [*] for the full data column.",
    code: `@header | Amount | Pick | Slice | Full |
| 10 | =Amount[3] | =SUM(Amount[2:3]) | =SUM(Amount[*]) |
| 20 | =SUM(A2:A3) | =COUNT(Amount[*]) | =COUNTA(Amount[*]) |`
  },
  {
    title: "Cross-sheet references",
    description: "Use Sheet! for another sheet and !! for the first sheet.",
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
    description: "Filters combine with AND; [default] opens the view initially.",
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
    description: "< merges left; ^ merges up. Use them alone.",
    code: `| ## Quarterly report | < | < |
| Group A | Madrid | 120 |
| ^ | Bilbao | 80 |
| Group B | Valencia | 90 |`
  },
  {
    title: "Inline text formatting",
    description: "Inline emphasis and whole-cell headings.",
    code: `| *Bold* | _Italic_ | ~~Cancelled~~ |
| # Heading | ## Main heading | ### Subheading |`
  },
  {
    title: "Cell, row and column modifiers",
    description: "Cell modifiers override row, then column. [hidden] is metadata only.",
    code: `@header | Status[italic] | Value[bold] | Internal[hidden] |
| Ready[bold] | 2 | ID |
[bold] | Total | 2[italic] | |
| Cancelled[strike] | 0 | |`
  },
  {
    title: "Currency, percent and decimals",
    description: "Format values and formulas; 0.25[%] displays as 25%.",
    code: `@header | Euros[€][2d] | Dollars[$][0d] | Pounds[£] | Rate[%][1d] |
| 12.5 | 20 | 8 | 0.25 |
| =A2*2 | 30[$][2d] | 16 | 0.5 |`
  },
  {
    title: "Text and background colors",
    description: "Use named or hex colors for text and background.",
    code: `| Red[red] | Blue[#2563eb] | Slate[color:#334155] |
| Warm[bg:gold] | Highlight[bg:#fff9c4] | Dark[#bg:#1f2937:#ffffff] |`
  },
  {
    title: "Semantic tones",
    description: "Six semantic tones communicate meaning.",
    code: `| Ready[tone:ok] | Review[tone:warn] | Failed[tone:error] |
| Note[tone:info] | Archived[tone:muted] | Focus[tone:accent] |`
  },
  {
    title: "Sheet layout and column widths",
    description: "Set sheet defaults and override column widths in headers.",
    code: `@sheet Compact [columns:normal][rows:ellipsis]
@header | ID[width:xshort] | Name[width:short] | Title[width:large] | Note[fit] |
| 1 | Task | Longer content | Details |
@sheet FitBoard [columns:fit][rows:wrap]
@header | Item[width:18] | Qty[width:6ch] | Price[width:80px] |
| Bow | 2 | 80 |
@header | Normal[width:normal] | Wide[width:xlarge] | Extra wide[width:xxlarge] |`
  },
  {
    title: "Row display and height",
    description: "Wrap or clip a row, with automatic, line-count or pixel height.",
    code: `@header | Status | Note |
[wrap][height:auto] | Ready | Automatic height |
[wrap][height:3] | Review | At most three lines |
[ellipsis][height:1] | Done | Compact row |
[wrap][height:2] | Review | Two lines |
[wrap][height:5] | Notes | Five lines |
[wrap][height:48px] | In progress | Pixel height |`
  },
  {
    title: "Named presentation aliases",
    description: "Declare and reuse workbook-wide tones, widths and heights.",
    code: `@tone notes [color:#334155][bg:#f8fafc]
@width description [width:large]
@height note [height:3]
@sheet Roadmap
@header | Status | Description[width:description] |
[height:note] | Ready[tone:notes] | Reusable style |`
  },
  {
    title: "Delimited imports (CSV, TSV and more)",
    description: "Imports are literal data; :noheader treats the first row as data.",
    code: `// [csv] = [,], [tsv] = [\\t], [excel] = [;]
@sheet Sales [csv]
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
    description: "Markdown tables and flat JSON arrays of objects; null becomes empty.",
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
    description: "Read-only local import (CLI/VS Code); sales.csv: Item,Qty / Bow,2.",
    code: `@sheet Sales [csv]
-> ./sales.csv`
  }
];
