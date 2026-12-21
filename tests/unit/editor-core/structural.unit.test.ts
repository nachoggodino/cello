import { evaluateEditorWorkbookSource } from "../../native-core.js";
import { expect, it } from "vitest";
import { createTestSession } from "../../native-editor.js";

it("restores formula inheritance when clearing an override without copying defaults into data", () => {
  const session = createTestSession({ source: "@sheet Infrastructure\n@header |Service|Monthly|Annual|\n|Vercel|20|=Monthly*12|\n|Neon|15|180|" });
  const update = { type: "update-default", sheetIndex: 0, colIndex: 2, source: "=Monthly*10" } as const;
  expect(session.execute(update)).toMatchObject({ ok: true });
  const range = { sheetIndex: 0, startRow: 1, endRow: 1, startCol: 2, endCol: 2 };
  expect(session.execute({ type: "clear-range", range, includeModifiers: false })).toMatchObject({ ok: true });
  expect(session.getSnapshot().source).toContain("|Vercel|20||");
  expect(session.getSnapshot().document.sourceMap.sheets[0]?.rows[1]?.cells[2]?.valueOrigin).toBe("default-derived");
  expect(session.execute({ ...update, source: "=Monthly*9" }).ok).toBe(true);
  expect(session.getSnapshot().document.workbook.sheets[0]?.rows[1]?.cells[2]?.raw).toBe("=Monthly*9");
});
it("tracks cross-sheet coordinates and ranges, but leaves named totals and literals intact", async () => {
  const source =
    '@sheet Sales\n@header |Item|Price|Total|\n@defaults |||=$B2*2|\n|Apple|3||\n|Pear|4||\n|Total|=SUM(Price)|=SUM(B2:B3)|\n@sheet Report\n|=Sales!B3|=Sales!Price[3]|="B3"|=SUM(!!Price[2:3])|';
  const session = createTestSession({ source });
  const result = session.execute({
    type: "batch",
    commands: [
      { type: "add-row", sheetIndex: 0, afterRowIndex: 1 },
      { type: "add-column", sheetIndex: 0, afterColIndex: 0 }
    ]
  });
  expect(result.ok).toBe(true);
  const edited = session.getSnapshot().source;
  expect(edited).toContain("@defaults ||||=$C2*2|");
  expect(edited).toContain("|Total||=SUM(Price)|=SUM(C2:C4)|");
  expect(edited).toContain('|=Sales!C4|=Sales!Price[4]|="B3"|=SUM(!!Price[2:4])|');
  expect((await evaluateEditorWorkbookSource(edited))["1:0:0"]).toBe(4);
  expect(session.undo("visual")).toBe(true);
  expect(session.getSnapshot().source).toBe(source);
  expect(session.redo("visual")).toBe(true);
  expect(session.getSnapshot().source).toBe(edited);
});
it("shrinks ranges, preserves lost names, and never binds a deleted cell to its neighbour", () => {
  const source = "@sheet Sales\n@header |Item|Price|Qty|\n|A|3|5|\n|B|4|7|\n|C|2|9|\n@sheet Report\n|=Sales!B3|=SUM(Sales!Price[2:4])|=Sales!C4|";
  const session = createTestSession({ source });
  expect(session.execute({ type: "remove-row", sheetIndex: 0, rowIndex: 2 }).ok).toBe(true);
  expect(session.getSnapshot().source).toContain("|=#REF!|=SUM(Sales!Price[2:3])|=Sales!C3|");
  expect(session.execute({ type: "remove-column", sheetIndex: 0, colIndex: 1 }).ok).toBe(true);
  expect(session.getSnapshot().source).toContain("|=#REF!|=SUM(Sales!Price[2:3])|=Sales!B3|");
});
it("expands, promotes and splits a rectangular merge without losing its contents", () => {
  const session = createTestSession({ source: "@sheet S\n|Hello|<|X|\n|^|^|Y|" });
  expect(session.execute({ type: "add-column", sheetIndex: 0, afterColIndex: 0 }).ok).toBe(true);
  expect(session.getSnapshot().source).toContain("|Hello|<|<|X|\n|^|^|^|Y|");
  expect(session.execute({ type: "remove-row", sheetIndex: 0, rowIndex: 0 }).ok).toBe(true);
  expect(session.getSnapshot().source).toContain("|Hello|<|<|Y|");
  expect(session.execute({ type: "unmerge-cell", address: { sheetIndex: 0, rowIndex: 0, colIndex: 1 } }).ok).toBe(true);
  expect(session.getSnapshot().source).toContain("|Hello|||Y|");
});
it("replaces local numeric formats independently on mixed selections", () => {
  const session = createTestSession({ source: "@sheet S\n|1[bold][€][0d]|2[%][1d]|" });
  const target = { scope: "cell" as const, addresses: [0, 1].map((colIndex) => ({ sheetIndex: 0, rowIndex: 0, colIndex })) };
  expect(session.execute({ type: "set-unit", target, value: "$" }).ok).toBe(true);
  expect(session.execute({ type: "set-digits", target, value: 2 }).ok).toBe(true);
  expect(session.getSnapshot().source).toContain("|1[bold][$][2d]|2[$][2d]|");
  expect(session.execute({ type: "set-digits", target }).ok).toBe(true);
  expect(session.getSnapshot().source).toContain("|1[bold][$]|2[$]|");
});
