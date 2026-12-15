import { createTestSession as createEditorSession } from "../../native-editor.js";
import { evaluateEditorWorkbookSource, host } from "../../native-core.js";
import { describe, expect, it } from "vitest";
import { getVisualCellSpan, getCellFormattedDisplayText, hasEditorVerticalMerges } from "../../../packages/editor-core/src/internal.js";

const address = { sheetIndex: 0, rowIndex: 2, colIndex: 1 };

describe("literal table edits", () => {
  it.each([
    ["csv", "item,v\nABC[42],3\n^,4\n<,5"],
    ["tsv", "item\tv\nABC[42]\t3\n^\t4\n<\t5"],
    ["json", '[{"item":"ABC[42]","v":3},{"item":"^","v":4},{"item":"<","v":5}]']
  ])("never treats %s data as Cello syntax", (format, body) => {
    const source = "@sheet D [" + format + "]\n" + body;
    const session = createEditorSession({ source });
    const sheet = session.getSnapshot().document.workbook.sheets[0]!;
    expect(hasEditorVerticalMerges(sheet)).toBe(false);
    expect(getVisualCellSpan(sheet, 2, 0)).toEqual({ hidden: false, colspan: 1, rowspan: 1 });
    expect(getCellFormattedDisplayText(sheet, 2, 0)).toBe("^");
    const document = host.open(source);
    try {
      expect(document.projectCollated(0, [{ filter: "=^" }]).visibleRowIndices).toEqual([0, 2]);
    } finally {
      document.close();
    }
    expect(session.execute({ type: "update-cell", address, mode: "content", source: "8" })).toMatchObject({ ok: true, source: source.replace("4\n", "8\n").replace(":4}", ":8}") });
    expect(session.execute({ type: "paste-matrix", start: address, matrix: [["ABC[bold]"]] }).ok).toBe(true);
    expect(session.getSnapshot().source).toContain("ABC[bold]");
  });

  it.each([
    ["12.50", 17.5],
    ["1e2", 105],
    ["-0", 5]
  ] as const)("preserves JSON numeric edits written as %s in source and totals", async (input, total) => {
    const source = '@sheet D [json]\n[{"id":"0012","qty":5},{"id":"0023","qty":10}]\n@sheet Summary\n| =SUM(D!B2:B3) |';
    const session = createEditorSession({ source });
    expect(session.execute({ type: "update-cell", address, mode: "content", source: input })).toMatchObject({ ok: true, source: source.replace(":10}", ":" + input + "}") });
    const snapshot = session.getSnapshot();
    expect(snapshot.document.workbook.sheets[0]?.rows[2]?.cells[1]?.literalValue).toBe(Number(input));
    expect((await evaluateEditorWorkbookSource(snapshot.source))["1:0:0"]).toBe(total);
    expect(session.undo("visual")).toBe(true);
    expect(session.getSnapshot().source).toBe(source);
  });

  it("rejects a JSON edit that would overflow to infinity", () => {
    const source = '@sheet D [json]\n[{"qty":5}]';
    const session = createEditorSession({ source });
    expect(session.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, mode: "content", source: "1e999" }).ok).toBe(false);
    expect(session.getSnapshot().source).toBe(source);
  });

  it("keeps numeric-looking edits to JSON strings quoted", () => {
    const source = '@sheet D [json]\n[{"id":"original"}]';
    const session = createEditorSession({ source });
    expect(session.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, mode: "content", source: "1e2" })).toMatchObject({
      ok: true,
      source: source.replace("original", "1e2")
    });
  });

  it("only patches the requested JSON scalar, even with heterogeneous records and escaped keys", () => {
    const source = '@sheet D [json]\r\n[{"id":"001","v":3,"ok":true,"x":null},\r\n{"id":"{a}","\\u0076":4,"extra":9876543210987654321}]';
    const session = createEditorSession({ source });
    const document = host.open(session.getSnapshot().source);
    try {
      expect(document.projectCollated(0, [{ filter: ">0" }]).visibleRowIndices).toEqual([0]);
    } finally {
      document.close();
    }
    expect(session.execute({ type: "update-cell", address, mode: "content", source: "8" })).toMatchObject({ ok: true, source: source.replace(":4,", ":8,") });
    expect(session.undo("visual")).toBe(true);
    expect(session.getSnapshot().source).toBe(source);
  });

  it("keeps comments, line endings and unedited CSV rows intact", () => {
    const source = '@sheet D [csv]\r\nitem,v\r\n"ABC",3\r\n// keep\r\n^,4';
    const session = createEditorSession({ source });
    expect(session.execute({ type: "update-cell", address, mode: "content", source: "8" })).toMatchObject({ ok: true, source: source.replace("^,4", "^,8") });
  });

  it("does not rewrite an unclosed delimited row", () => {
    const source = '@sheet D [csv]\nname,v\n"one\ntwo",2';
    const session = createEditorSession({ source });
    expect(session.getSnapshot().document.diagnostics[0]?.code).toBe("foreign-format-error");
    expect(session.execute({ type: "update-cell", address, mode: "content", source: "8" }).ok).toBe(false);
    expect(session.getSnapshot().source).toBe(source);
  });
});
