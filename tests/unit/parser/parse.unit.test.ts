import { describe, expect, it } from "vitest";
import { parse, parseDocument } from "../../native-core.js";

describe("parse (unit-focused edge cases)", () => {
  it("preserves UTF-8 text, JSON control escapes and signed zero across the ABI", () => {
    const source = '@sheet Data [json]\n[{"text":"😀\\t\\n\\u0000\\"\\\\é","zero":-0,"tiny":1e-300,"large":1e300}]';
    const document = parseDocument(source);
    expect(document.source).toBe(source);
    const cells = document.workbook.sheets[0]?.rows[1]?.cells;
    expect(cells?.map((cell) => cell.value)).toEqual(['😀\t\n\u0000"\\é', -0, 1e-300, 1e300]);
    expect(Object.is(cells?.[1]?.value, -0)).toBe(true);
  });

  it("keeps the workbook-only projection identical with explicit external capabilities and policy", () => {
    const source = "@sheet Data [csv]\n-> data.csv";
    const options = { readExternalSource: () => 'name,count\nAda,42\n"Smith, Jane",7', externalLimits: { maxRows: 10 } };
    expect(parse(source, options)).toEqual(parseDocument(source, options).workbook);
    expect(parse(source, options).sheets[0]?.rows[2]?.cells.map((cell) => cell.value)).toEqual(["Smith, Jane", 7]);
    expect(parse(source, { ...options, externalLimits: { maxRows: 1 } }).diagnostics).toEqual(
      parseDocument(source, { ...options, externalLimits: { maxRows: 1 } }).workbook.diagnostics
    );
  });

  it("reports every duplicate sheet and same-namespace alias declaration", () => {
    const ast = parse(["@tone note [bold]", "@tone note [italic]", "@width note [width:large]", "@sheet Sales", "| 1 |", "@sheet Sales", "| 2 |"].join("\n"));

    expect(ast.diagnostics.filter((diagnostic) => diagnostic.code === "duplicate-sheet-identity")).toEqual([
      expect.objectContaining({ level: "error", line: 4, sheet: "Sales" }),
      expect.objectContaining({ level: "error", line: 6, sheet: "Sales" })
    ]);
    expect(ast.diagnostics.filter((diagnostic) => diagnostic.code === "duplicate-alias-identity")).toEqual([
      expect.objectContaining({ level: "error", line: 1 }),
      expect.objectContaining({ level: "error", line: 2 })
    ]);
  });

  it("keeps sheet names case-sensitive and alias namespaces independent", () => {
    const ast = parse("@tone note [bold]\n@width note [width:large]\n@sheet Sales\n| 1 |\n@sheet sales\n| 2 |");
    expect(ast.diagnostics).toEqual([]);
  });

  it("parses saved table views without consuming row numbers", () => {
    const document = parseDocument(
      [
        "@sheet Sales",
        "@view Madrid sales | @where *mad* | @where >100 @sort desc | |",
        "@view Small orders [default] | | @where <50 | |",
        "@header | City | Amount | Owner |",
        "| Madrid | 120 | Ana |"
      ].join("\n")
    );

    expect(document.workbook.sheets[0]?.views).toEqual([
      {
        name: "Madrid sales",
        default: false,
        columns: [{ filter: "*mad*" }, { filter: ">100", sort: "desc" }, {}]
      },
      {
        name: "Small orders",
        default: true,
        columns: [{}, { filter: "<50" }, {}]
      }
    ]);
    expect(document.workbook.sheets[0]?.rows.map((row) => row.index)).toEqual([1, 2]);
    expect(document.sourceMap.sheets[0]?.views).toHaveLength(2);
  });

  it("parses and maps quoted filters without interpreting their punctuation as syntax", () => {
    const filter = String.raw`C:\work | "@where" @sort desc`;
    const first = `@whereq ${JSON.stringify(filter)} @sort asc`;
    const second = String.raw`@where C:\legacy`;
    const source = `@sheet Report
@view Literals | ${first} | ${second} |
| A | B |`;
    const document = parseDocument(source);
    expect(document.workbook.diagnostics).toEqual([]);
    expect(document.workbook.sheets[0]?.views[0]?.columns).toEqual([{ filter, sort: "asc" }, { filter: String.raw`C:\legacy` }]);
    const cells = document.sourceMap.sheets[0]?.views[0]?.cells;
    expect(cells?.map(({ span }) => source.slice(span.start, span.end))).toEqual([first, second]);
  });

  it("diagnoses malformed quoted filters without dropping a neighboring rule", () => {
    const workbook = parseDocument(String.raw`@view Invalid | @whereq "bad\q | literal" | @where good |`).workbook;
    expect(workbook.sheets[0]?.views[0]?.columns).toEqual([{}, { filter: "good" }]);
    expect(workbook.diagnostics).toEqual([expect.objectContaining({ code: "invalid-view-directive" })]);
  });

  it("diagnoses invalid and ambiguous saved view declarations deterministically", () => {
    const source = ["@sheet Sales", "@view First [default] | @where >large @sort asc | @sort desc |", "@view Second [default] | @where | |", "@view first | @where ok | |"].join(
      "\n"
    );
    const document = parseDocument(source);
    const ast = document.workbook;

    expect(ast.sheets[0]?.views).toEqual([
      { name: "First", default: true, columns: [{ sort: "asc" }, {}] },
      { name: "Second", default: false, columns: [{}, {}] }
    ]);
    expect(ast.diagnostics.map((diagnostic) => diagnostic.message)).toEqual(
      expect.arrayContaining([
        "Invalid @where expression in column A: >large.",
        "Only one @sort is allowed per @view; ignoring the sort in column B.",
        'Only one @view can be [default]; "Second" will remain selectable.',
        "@where in column A requires an expression.",
        "Duplicate @view name: first."
      ])
    );
    expect(document.sourceMap.sheets[0]?.views.map((view) => view.name)).toEqual(["First", "Second"]);
    expect(document.sourceMap.sheets[0]?.sheetSpan.end).toBe(source.length);
  });

  it("builds source locations from the same decisions as tolerant parsing", () => {
    const source = "@sheet One\n| A |\n@sheet\n| B |\n@sheet Two\n| C |";
    const document = parseDocument(source);

    expect(document.workbook.sheets).toHaveLength(2);
    expect(document.sourceMap.sheets).toHaveLength(2);
    expect(document.sourceMap.sheets[0]?.rows).toHaveLength(2);
    expect(document.sourceMap.sheets[1]?.rows).toHaveLength(1);
    expect(document.sourceMap.sheets[1]?.declaration?.line).toBe(5);
  });

  it("keeps CRLF outside source spans while preserving exact offsets", () => {
    const source = "@sheet Report\r\n| Ada | 5 |\r\n";
    const document = parseDocument(source);
    const sheet = document.sourceMap.sheets[0];
    const row = sheet?.rows[0];

    expect(source.slice(sheet?.declaration?.lineSpan.start, sheet?.declaration?.lineSpan.end)).toBe("@sheet Report");
    expect(source.slice(row?.lineSpan.start, row?.lineSpan.end)).toBe("| Ada | 5 |");
    expect(row?.cells.map((cell) => source.slice(cell.span.start, cell.span.end))).toEqual(["Ada", "5"]);
  });

  it("maps CRLF saved-view spans and diagnoses repeated rules and modifiers", () => {
    const source = "@sheet Report\r\n@view Recent [default:value] | @where old @where new @sort asc @sort desc |\r\n| new |\r\n";
    const document = parseDocument(source);
    const location = document.sourceMap.sheets[0]?.views[0];

    expect(document.workbook.sheets[0]?.views[0]).toEqual({
      name: "Recent",
      default: false,
      columns: [{ filter: "new", sort: "desc" }]
    });
    expect(source.slice(location?.lineSpan.start, location?.lineSpan.end)).toBe("@view Recent [default:value] | @where old @where new @sort asc @sort desc |");
    expect(document.workbook.diagnostics.map((diagnostic) => diagnostic.message)).toEqual(
      expect.arrayContaining([
        "Unknown @view modifier: [default:value].",
        "Only one @where is allowed in column A; the last valid value wins.",
        "Only one @sort is allowed in column A; the last valid value wins."
      ])
    );
  });

  it("preserves anonymous-sheet mapping around comments and aliases", () => {
    const source = "// comment\n@tone note [bold]\n\n| A | B |";
    const document = parseDocument(source);

    expect(document.workbook.sheets).toHaveLength(1);
    expect(document.sourceMap.sheets).toHaveLength(1);
    expect(document.sourceMap.sheets[0]?.declaration).toBeUndefined();
    expect(document.sourceMap.sheets[0]?.rows[0]?.line).toBe(4);
  });

  it("records external directives as read-only source locations", () => {
    const source = "@sheet Imported\n-> data.cel";
    const document = parseDocument(source, { readExternalSource: () => "| A |" });
    const sheet = document.sourceMap.sheets[0];

    expect(sheet?.editable).toBe(false);
    expect(sheet?.externalSources).toEqual([
      {
        path: "data.cel",
        line: 2,
        lineSpan: { start: 16, end: 27 }
      }
    ]);
  });

  it("distinguishes explicit, empty, omitted, and default-derived cell provenance", () => {
    const source = ["@sheet Report", "@header | Name | Status | Total | Note |", "@defaults | | Pending | =1 | |", "| Ada | |"].join("\n");
    const document = parseDocument(source);
    const row = document.sourceMap.sheets[0]?.rows[1];

    expect(
      row?.cells.map((cell) => ({
        sourceKind: cell.sourceKind,
        valueOrigin: cell.valueOrigin,
        defaultText: cell.defaultSpan ? source.slice(cell.defaultSpan.start, cell.defaultSpan.end) : undefined
      }))
    ).toEqual([
      { sourceKind: "explicit-value", valueOrigin: "explicit", defaultText: undefined },
      { sourceKind: "explicit-empty", valueOrigin: "default-derived", defaultText: "Pending" },
      { sourceKind: "omitted", valueOrigin: "default-derived", defaultText: "=1" },
      { sourceKind: "omitted", valueOrigin: "absent", defaultText: undefined }
    ]);
  });

  it("ignores blank lines and preserves compact row numbering", () => {
    const ast = parse("@sheet S\n| A |\n\n| B |");
    const sheet = ast.sheets[0];
    expect(sheet.rows[0].index).toBe(1);
    expect(sheet.rows[1]).toMatchObject({ kind: "data", index: 2 });
    expect(sheet.rows).toHaveLength(2);
  });

  it("marks hidden column from header modifier", () => {
    const ast = parse("@sheet S\n@header | Visible | Hidden[hidden] |\n| x | y |");
    const sheet = ast.sheets[0];
    expect(sheet.columns[0]).toMatchObject({ name: "Visible", hidden: false });
    expect(sheet.columns[1]).toMatchObject({ name: "Hidden", hidden: true });
  });

  it("parses row-level modifiers before the first pipe", () => {
    const ast = parse("@sheet S\n[bold][bg:#eee] | A | 1 |");
    const row = ast.sheets[0].rows[0];
    expect(row.modifiers).toHaveLength(2);
    expect(row.modifiers[0].key).toBe("bold");
    expect(row.modifiers[1]).toMatchObject({ key: "bg", value: "#eee" });
  });

  it("parses project aliases and sheet layout modifiers", () => {
    const ast = parse(
      "@tone notes [color:#334155][bg:#f8fafc]\n@width description [width:large]\n@height note [height:3]\n@sheet Roadmap [columns:fit][rows:wrap]\n@header | Status[width:xshort] | Description[width:description] |\n[wrap][height:note] | ok | Long content |"
    );

    expect(ast.aliases).toEqual([
      {
        namespace: "tone",
        name: "notes",
        modifiers: [
          { raw: "color:#334155", key: "color", value: "#334155" },
          { raw: "bg:#f8fafc", key: "bg", value: "#f8fafc" }
        ]
      },
      { namespace: "width", name: "description", modifiers: [{ raw: "width:large", key: "width", value: "large" }] },
      { namespace: "height", name: "note", modifiers: [{ raw: "height:3", key: "height", value: "3" }] }
    ]);
    expect(ast.sheets[0]).toMatchObject({ name: "Roadmap", layout: { columns: "fit", rows: "wrap" } });
    expect(ast.sheets[0].columns[1]?.modifiers).toEqual([{ raw: "width:description", key: "width", value: "description" }]);
    expect(ast.sheets[0].rows[1]?.modifiers).toEqual([
      { raw: "wrap", key: "wrap" },
      { raw: "height:note", key: "height", value: "note" }
    ]);
  });

  it("warns for invalid alias declarations", () => {
    const ast = parse("@tone notes\n@width [width:large]\n@sheet S\n| A |");

    expect(ast.aliases).toHaveLength(0);
    expect(ast.diagnostics.map((diagnostic) => diagnostic.message)).toEqual(["Invalid @tone alias declaration.", "Invalid @width alias declaration."]);
  });

  it("parses sheet format and layout modifiers together", () => {
    const ast = parse("@sheet Data [csv][columns:fit][rows:wrap]\nname,amount\nAda,5");

    expect(ast.sheets[0]?.format).toMatchObject({ kind: "delimited", delimiter: ",", alias: "csv" });
    expect(ast.sheets[0]?.layout).toEqual({ columns: "fit", rows: "wrap" });
  });

  it("does not treat text before the first pipe as a row reference", () => {
    const ast = parse("@sheet S\nrow_1[bold] | A | 1 |");
    const row = ast.sheets[0].rows[0];
    expect(row.modifiers).toHaveLength(0);
    expect(row.cells[0].value).toBe("A");
    expect(ast.diagnostics[0]?.message).toContain("Row references are not supported");
  });

  it("fills empty column cells from column default formulas and literal values", () => {
    const ast = parse('@sheet S\n@header | Status | Qty | Price | Total |\n@defaults | "Pending" | | | =Qty*Price |\n| | 2 | 3 |\n| Done | 4 | 5 | 99 |');
    const sheet = ast.sheets[0];
    const firstDataRow = sheet.rows[1];
    const secondDataRow = sheet.rows[2];

    expect(sheet.rows).toHaveLength(3);
    expect(sheet.columns[0]?.modifiers).toEqual([{ key: "default", value: '"Pending"', raw: 'default:"Pending"' }]);
    expect(sheet.columns[3]?.modifiers).toEqual([{ key: "default", value: "=Qty*Price", raw: "default:=Qty*Price" }]);
    expect(firstDataRow.cells[0]).toMatchObject({ kind: "value", value: "Pending", col: 1 });
    expect(firstDataRow.cells[3]).toMatchObject({ kind: "formula", formula: "=Qty*Price", col: 4 });
    expect(secondDataRow.cells[0]).toMatchObject({ kind: "value", value: "Done", col: 1 });
    expect(secondDataRow.cells[3]).toMatchObject({ kind: "value", value: 99, col: 4 });
  });

  it("parses modifiers attached to formula cells without stripping named row selectors", () => {
    const ast = parse("@sheet S\n| =SUM(A1:A2)[$][2d] | =Orders!Units[2] |");
    const formatted = ast.sheets[0].rows[0].cells[0];
    const singleRowRef = ast.sheets[0].rows[0].cells[1];

    expect(formatted).toMatchObject({ kind: "formula", formula: "=SUM(A1:A2)" });
    expect(formatted.modifiers).toEqual([
      { key: "$", raw: "$" },
      { key: "2d", raw: "2d" }
    ]);
    expect(singleRowRef).toMatchObject({ kind: "formula", formula: "=Orders!Units[2]" });
    expect(singleRowRef.modifiers).toHaveLength(0);
  });

  it("does not treat header, row, or cell default modifiers as generated formulas", () => {
    const ast = parse("@sheet S\n@header | Qty | Price | Total[default:=Qty*Price] |\n[default:=Qty*Price] | 2 | 3 |\n| 4 | 5 | [default:=Qty*Price] |");
    const sheet = ast.sheets[0];

    expect(sheet.columns[2]?.modifiers).toHaveLength(0);
    expect(sheet.rows[1].cells).toHaveLength(2);
    expect(sheet.rows[2].cells[2]).toMatchObject({ kind: "empty" });
    expect(sheet.rows[2].cells[2].formula).toBeUndefined();
  });

  it("parses trailing cell modifiers on formula cells", () => {
    const ast = parse("@sheet S\n| =A1+B1[bold] |");
    const cell = ast.sheets[0].rows[0].cells[0];
    expect(cell.kind).toBe("formula");
    expect(cell.formula).toBe("=A1+B1");
    expect(cell.modifiers).toEqual([{ key: "bold", raw: "bold" }]);
  });

  it("parses bare named color modifiers on formula cells", () => {
    const ast = parse("@sheet S\n| =A1[red] | =B1[color:blue] |");

    expect(ast.sheets[0].rows[0].cells[0]).toMatchObject({
      kind: "formula",
      formula: "=A1",
      modifiers: [{ key: "red", raw: "red" }]
    });
    expect(ast.sheets[0].rows[0].cells[1]).toMatchObject({
      kind: "formula",
      formula: "=B1",
      modifiers: [{ key: "color", value: "blue", raw: "color:blue" }]
    });
    expect(ast.diagnostics).toEqual([]);
  });

  it("keeps unknown trailing formula bracket tokens as formula text without diagnostics", () => {
    const ast = parse("@sheet S\n| =A1[hello] |");
    const cell = ast.sheets[0].rows[0].cells[0];

    expect(cell).toMatchObject({ kind: "formula", formula: "=A1[hello]" });
    expect(cell.modifiers).toEqual([]);
    expect(ast.diagnostics).toEqual([]);
  });

  it("warns for known layout modifiers in trailing formula cell position", () => {
    const ast = parse("@sheet S\n| =A1[width:24] | =B1[height:3] | =C1[wrap] | =D1[fit] |");

    expect(ast.sheets[0].rows[0].cells.map((cell) => cell.formula)).toEqual(["=A1[width:24]", "=B1[height:3]", "=C1[wrap]", "=D1[fit]"]);
    expect(ast.sheets[0].rows[0].cells.flatMap((cell) => cell.modifiers)).toEqual([]);
    expect(ast.diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
      "Formula cell modifier [width:24] is a known Cello modifier, but it is not valid on cells. Keeping it as formula text.",
      "Formula cell modifier [height:3] is a known Cello modifier, but it is not valid on cells. Keeping it as formula text.",
      "Formula cell modifier [wrap] is a known Cello modifier, but it is not valid on cells. Keeping it as formula text.",
      "Formula cell modifier [fit] is a known Cello modifier, but it is not valid on cells. Keeping it as formula text."
    ]);
  });

  it("warns for known layout modifiers in default-applied formula cells", () => {
    const ast = parse("@sheet S\n@header | Total |\n@defaults | =A1[width:24] |\n| |");
    const cell = ast.sheets[0].rows[1].cells[0];

    expect(cell).toMatchObject({ kind: "formula", formula: "=A1[width:24]" });
    expect(cell.modifiers).toEqual([]);
    expect(ast.diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
      "Formula cell modifier [width:24] is a known Cello modifier, but it is not valid on cells. Keeping it as formula text."
    ]);
  });

  it("warns and skips non-row lines in native cello sheets", () => {
    const ast = parse("@sheet S\nnot a row\n| ok |");
    expect(ast.diagnostics).toHaveLength(1);
    expect(ast.diagnostics[0]).toMatchObject({
      level: "warning",
      sheet: "S",
      line: 2
    });
    expect(ast.sheets[0].rows).toHaveLength(1);
  });

  it("supports explicit delimiter formats and noheader flag", () => {
    const ast = parse("@sheet S [;:noheader]\na;1");
    const sheet = ast.sheets[0];
    expect(sheet.format).toMatchObject({ kind: "delimited", delimiter: ";", noHeader: true });
    expect(sheet.rows[0].kind).toBe("data");
    expect(sheet.rows[0].cells[0].value).toBe("a");
  });

  it("gracefully handles orphan merge tokens", () => {
    const ast = parse("@sheet S\n| < |\n| ^ |");
    const sheet = ast.sheets[0];
    expect(sheet.rows[0].cells[0]).toMatchObject({ kind: "merge-left", colspan: 0, rowspan: 0 });
    expect(sheet.rows[1].cells[0]).toMatchObject({ kind: "merge-up", colspan: 0, rowspan: 0 });
  });

  it("rejects nested JSON values outside the flat table model", () => {
    const ast = parse('@sheet J [json]\n[{"a":1,"meta":{"x":2}}]');
    expect(ast.diagnostics).toContainEqual(
      expect.objectContaining({
        level: "error",
        code: "foreign-format-error"
      })
    );
  });

  it("requires an explicit host capability for external files", () => {
    const ast = parse("@sheet Data [csv]\n-> ./data.csv", { baseDir: "/workbook" });
    expect(ast.diagnostics).toContainEqual(
      expect.objectContaining({
        level: "error",
        code: "external-source-error"
      })
    );
    expect(ast.diagnostics[0]?.external).toEqual({ path: "./data.csv" });
    expect(ast.sheets[0].rows).toHaveLength(0);
  });

  it("keeps directive, formula, merge, and modifier-looking external values literal", () => {
    const ast = parse("@sheet Data [csv]\n-> ./data.csv", {
      readExternalSource: () => "kind,value\nformula,=1+1\ndirective,@sheet Pwn\nmerge,<\nmodifier,[bold]"
    });
    const values = ast.sheets[0].rows.slice(1).map((row) => row.cells[1]);

    expect(ast.sheets).toHaveLength(1);
    expect(values.map((cell) => cell.kind)).toEqual(["value", "value", "value", "value"]);
    expect(values.map((cell) => cell.raw)).toEqual(["=1+1", "@sheet Pwn", "<", "[bold]"]);
  });

  it("rejects Cello files, URLs, duplicate sources, and oversized external data", () => {
    const readExternalSource = () => "a\n1";
    for (const source of [
      "@sheet Data [csv]\n-> nested.cel",
      "@sheet Data [csv]\n-> nested.CELLO",
      "@sheet Data [csv]\n-> https://example.test/data.csv",
      "@sheet Data [csv]\n-> one.csv\n-> two.csv"
    ]) {
      expect(parse(source, { readExternalSource }).diagnostics).toContainEqual(expect.objectContaining({ level: "error", code: "external-source-error" }));
    }
    expect(
      parse("@sheet Data [csv]\n-> data.csv", {
        readExternalSource: () => "too large",
        externalLimits: { maxBytes: 2 }
      }).diagnostics
    ).toContainEqual(expect.objectContaining({ level: "error", code: "external-source-error" }));
  });

  it("does not expose partially imported tables when row or cell limits fail", () => {
    const csv = parse("@sheet Data [csv]\n-> data.csv", { externalLimits: { maxCells: 3 }, readExternalSource: () => "a,b\n1,2" });
    expect(csv.diagnostics[0]?.message).toContain("3-cell limit");
    expect(csv.sheets[0]?.rows).toEqual([]);
    const json = parse('@sheet Data [json]\n[{"id":1},{"id":2}]', { externalLimits: { maxRows: 2 } });
    expect(json.diagnostics[0]?.message).toContain("2-row limit");
    expect(json.sheets[0]?.rows).toHaveLength(1);
  });

  it("reports malformed external JSON with owning and external provenance", () => {
    const ast = parse("@sheet Data [json]\n-> ./data.json", {
      readExternalSource: () => '[\n  {"name": "Ada"},\n]'
    });

    expect(ast.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "foreign-format-error",
        line: 2,
        external: expect.objectContaining({ path: "./data.json", line: 3 })
      })
    );
  });

  it("supports an explicit external source loader", () => {
    const ast = parse("@sheet Data [csv]\n-> ./data.csv", {
      baseDir: "/workbook",
      readExternalSource: (path, context) => {
        expect(path).toBe("./data.csv");
        expect(context).toEqual({ baseDir: "/workbook", resolvedPath: "/workbook/data.csv" });
        return "name,amount\nAna,12";
      }
    });

    expect(ast.diagnostics).toHaveLength(0);
    expect(ast.sheets[0].rows[1].cells[0].value).toBe("Ana");
  });
});
