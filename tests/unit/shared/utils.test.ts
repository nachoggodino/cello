import { describe, expect, it } from "vitest";
import { columnLetter, escapeHtml } from "../../../packages/core/src/shared/utils.js";
import { parse } from "../../native-core.js";

describe("host utilities", () => {
  it("computes spreadsheet column letters", () => {
    expect([1, 26, 27, 52, 53].map(columnLetter)).toEqual(["A", "Z", "AA", "AZ", "BA"]);
  });

  it("escapes HTML special characters", () => {
    expect(escapeHtml(`a&b<c>"'`)).toBe("a&amp;b&lt;c&gt;&quot;&#39;");
  });
});

describe("native lexical semantics", () => {
  it("infers scalar types without discarding quoted text", () => {
    const cells = parse('|42|TRUE|FALSE|2026-05-08|"123"|hello||').sheets[0].rows[0].cells;
    expect(cells.map((c) => [c.inferredType, c.value])).toEqual([
      ["number", 42],
      ["boolean", true],
      ["boolean", false],
      ["date", "2026-05-08"],
      ["text", "123"],
      ["text", "hello"],
      ["empty", null]
    ]);
  });

  it("interprets modifiers at their valid scope", () => {
    const cells = parse("|value[bold][bg:red]|=1[rebeccapurple]|=1[height:3]|=1[width:24]|=1[wrap]|=1[fit]|").sheets[0].rows[0].cells;
    expect(cells[0].modifiers).toEqual([
      { raw: "bold", key: "bold" },
      { raw: "bg:red", key: "bg", value: "red" }
    ]);
    expect(cells[1].modifiers).toEqual([{ raw: "rebeccapurple", key: "rebeccapurple" }]);
    expect(cells.slice(2).map((c) => c.formula)).toEqual(["=1[height:3]", "=1[width:24]", "=1[wrap]", "=1[fit]"]);
  });

  it("parses supported foreign formats and quoted delimiters", () => {
    const ast = parse(
      '@sheet C [csv:noheader]\nA,"B,C",D\n@sheet T [\\t:noheader]\nA\tB\n@sheet M [markdown]\n| A |\n|---|\n| B |\n@sheet J [json:$.items]\n[]\n@sheet S [;:noheader]\n"A""B";C'
    );
    expect(ast.sheets.map((s) => s.format)).toEqual([
      { kind: "delimited", delimiter: ",", noHeader: true, alias: "csv" },
      { kind: "delimited", delimiter: "\t", noHeader: true },
      { kind: "markdown" },
      { kind: "json", path: "$.items" },
      { kind: "delimited", delimiter: ";", noHeader: true }
    ]);
    expect(ast.sheets[0].rows[0].cells.map((c) => c.value)).toEqual(["A", "B,C", "D"]);
    expect(ast.sheets[4].rows[0].cells.map((c) => c.value)).toEqual(['A"B', "C"]);
  });
});
