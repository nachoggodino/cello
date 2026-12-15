import { evaluateEditorWorkbookSource } from "../../native-core.js";
import { createTestSession } from "../../native-editor.js";
import { describe, expect, it } from "vitest";
import type { EditorWorkbook } from "@cello/editor-core";
import {
  addColumn,
  addRow,
  addSheet,
  applyWorkbookPatch,
  composeCellSource,
  createEditorDocument,
  DEFAULT_SHEET_NAME,
  ensureColumnHeaderRow,
  formatEditorDocument,
  getCellAddressKey,
  getCellAt,
  getCellContentText,
  getCellFormattedDisplayText,
  getCellModifierSourceText,
  getCellSourceText,
  getCellStyle,
  getCellToneClass,
  getColumnWidthValue,
  getColumnName,
  getDefaultCellAt,
  getInheritedModifierGroups,
  getRowHeightValue,
  getRowAt,
  getScopedColorValue,
  getSelectedCell,
  getVisibleColumnCount,
  getVisibleRowCount,
  getVisualCellSpan,
  getVisualCellStyle,
  getVisualCellContentStyle,
  hasScopedModifier,
  getVisualColumnWidth,
  isRowWrap,
  isMergeToken,
  mergeCell,
  parseCellSource,
  rejectExternalSource,
  removeSheet,
  renameSheet,
  setCellColorModifier,
  setCellToneModifier,
  setColumnWidth,
  setColumnColorModifier,
  setRowHeight,
  setRowColorModifier,
  setRowToneModifier,
  setSheetColumnsMode,
  setSheetRowsMode,
  toggleCellModifier,
  toggleColumnFit,
  toggleColumnModifier,
  toggleRowModifier,
  toggleRowWrap,
  updateCellContentSource,
  updateDefaultCellSource,
  updateCellRaw,
  updateCellSource
} from "@cello/editor-core";
import { createEditorWorkbook, emitWorkbookForTest } from "./workbook.js";

describe("editor core", () => {
  it("loads native Cello sheets and updates editable cells", () => {
    const workbook = createEditorWorkbook("@sheet Report\n@header | Name | Amount |\n| Ada | 5 |\n| Total | =SUM(Amount) |");
    const updated = updateCellRaw(workbook, { sheetIndex: 0, rowIndex: 1, colIndex: 1 }, "7");

    expect(emitWorkbookForTest(updated)).toContain("@header | Name | Amount");
    expect(emitWorkbookForTest(updated)).toContain("| Ada | 7");
    expect(emitWorkbookForTest(updated)).toContain("| Total | =SUM(Amount)");
  });

  it("loads and edits persisted layout controls", () => {
    const workbook = createEditorWorkbook("@sheet Report [columns:fit][rows:wrap]\n@header | Name | Notes[width:large] |\n[wrap][height:3] | Ada | Long note |");
    const sheet = workbook.sheets[0];

    expect(sheet?.layout).toEqual({ columns: "fit", rows: "wrap" });
    expect(getColumnWidthValue(sheet, 1)).toBe("large");
    expect(isRowWrap(sheet, 1)).toBe(true);
    expect(getRowHeightValue(sheet, 1)).toBe("3");

    const header = ensureColumnHeaderRow(workbook, 0);
    const updated = setSheetRowsMode(
      setSheetColumnsMode(
        setRowHeight(
          toggleRowWrap(setColumnWidth(toggleColumnFit(header.workbook, 0, header.headerRowIndex, 0), 0, header.headerRowIndex, 1, "24"), {
            sheetIndex: 0,
            rowIndex: 1,
            colIndex: 0
          }),
          { sheetIndex: 0, rowIndex: 1, colIndex: 0 },
          "5"
        ),
        0,
        "normal"
      ),
      0,
      "ellipsis"
    );

    expect(getVisualColumnWidth(updated, updated.sheets[0], 0).kind).toBe("fixed");
    expect(emitWorkbookForTest(updated)).toContain("@sheet Report");
    expect(emitWorkbookForTest(updated)).not.toContain("[columns:normal]");
    expect(emitWorkbookForTest(updated)).toContain("[rows:ellipsis]");
    expect(emitWorkbookForTest(updated)).toContain("@header | Name[width:normal] | Notes[width:24] |");
    expect(emitWorkbookForTest(updated)).toContain("[ellipsis][height:5] | Ada | Long note |");
  });

  it("loads all workbook sheets into the visual model", () => {
    const workbook = createEditorWorkbook(
      `
@sheet Native
| A |

@sheet Md [markdown]
| label | score |
|------|------:|
| quality | 9 |

@sheet Json [json]
[
  {"team":"A","bugs":2}
]
`.trim()
    );

    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(["Native", "Md", "Json"]);
    expect(workbook.sheets[1]?.rows[0]?.kind).toBe("header");
    expect(workbook.sheets[2]?.rows[0]?.cells[0]?.raw).toBe("team");
    expect(workbook.sheets[2]?.rows[1]?.cells[0]?.raw).toBe("A");
  });

  it("creates a blank sheet for empty source", () => {
    expect(createEditorWorkbook("").sheets).toEqual([{ name: "Sheet1", format: { kind: "cello" }, layout: {}, rows: [], defaults: [], views: [] }]);
  });

  it("uses host-provided parse options for anonymous sheets and external sources", () => {
    const workbook = createEditorWorkbook("@sheet Imported [csv]\n-> data.csv", {
      anonymousSheetName: "Fallback",
      readExternalSource: (path) => {
        expect(path).toBe("data.csv");
        return "name,amount\nAda,5";
      }
    });

    expect(workbook.sheets[0]?.format).toMatchObject({ kind: "delimited", alias: "csv" });
    expect(workbook.sheets[0]?.rows[1]?.cells.map((cell) => cell.raw)).toEqual(["Ada", "5"]);
  });

  it("forwards parser options when creating editable workbooks", () => {
    const workbook = createEditorWorkbook("| Ada |", {
      anonymousSheetName: "Anon",
      baseDir: "/tmp",
      strict: false
    });

    expect(workbook.sheets[0]?.name).toBe("Anon");
  });

  it("does not load external sources without a host resolver", () => {
    expect(emitWorkbookForTest(createEditorWorkbook("@sheet Imported\n-> data.cel"))).toBe("@sheet Imported");
    expect(() => rejectExternalSource("other.cel")).toThrow("other.cel");
  });

  it("writes style modifiers on normal cells", () => {
    const workbook = createEditorWorkbook("@sheet Report\n| Ada | 5 |");
    const selected = { sheetIndex: 0, rowIndex: 0, colIndex: 0 };
    const updated = setCellColorModifier(
      setCellColorModifier(toggleCellModifier(toggleCellModifier(workbook, selected, "bold"), selected, "italic"), selected, "color", "#123456"),
      selected,
      "bg",
      "#abcdef"
    );

    expect(emitWorkbookForTest(updated)).toContain("Ada[bold][italic][color:#123456][bg:#abcdef]");
  });

  it("shows full cell source while keeping display text clean", () => {
    const workbook = createEditorWorkbook('@sheet Report\n| "123"[bold][color:#123456] |');
    const selected = getSelectedCell(workbook, { sheetIndex: 0, rowIndex: 0, colIndex: 0 });

    expect(getCellSourceText(selected)).toBe('"123"[bold][color:#123456]');
    expect(getCellContentText(selected)).toBe('"123"');
    expect(getCellModifierSourceText(selected)).toBe("[bold][color:#123456]");
    expect(composeCellSource(getCellContentText(selected), getCellModifierSourceText(selected))).toBe('"123"[bold][color:#123456]');
    expect(getCellFormattedDisplayText(workbook.sheets[0], 0, 0)).toBe('"123"');
  });

  it("moves recognized trailing content modifiers into reusable cell metadata", () => {
    const workbook = createEditorWorkbook("@sheet Report\n| Ada[italic][color:red] | =A1[bold] |");
    const updatedText = updateCellContentSource(workbook, { sheetIndex: 0, rowIndex: 0, colIndex: 0 }, "Ada Lovelace[bold][color:blue]");
    const updatedFormula = updateCellContentSource(updatedText, { sheetIndex: 0, rowIndex: 0, colIndex: 1 }, "=SUM(A1[1:2])");

    expect(emitWorkbookForTest(updatedFormula)).toBe("@sheet Report\n| Ada Lovelace[italic][bold][color:blue] | =SUM(A1[1:2])[bold] |");
  });

  it("parses source text modifiers and merge tokens", () => {
    expect(parseCellSource("Ada[bold][color:#123456]")).toEqual({
      raw: "Ada",
      modifiers: [
        { raw: "bold", key: "bold" },
        { raw: "color:#123456", key: "color", value: "#123456" }
      ]
    });
    expect(parseCellSource("Total[#bg:#111:#fff]")).toEqual({
      raw: "Total",
      modifiers: [{ raw: "#bg:#111:#fff", key: "bgfg", value: "#111:#fff" }]
    });
    expect(parseCellSource("=A1[bold]")).toEqual({
      raw: "=A1",
      modifiers: [{ raw: "bold", key: "bold" }]
    });
    expect(parseCellSource("=A1[red]")).toEqual({
      raw: "=A1",
      modifiers: [{ raw: "red", key: "red" }]
    });
    expect(parseCellSource("=A1[hello]")).toEqual({ raw: "=A1[hello]", modifiers: [] });
    expect(parseCellSource("=A1[width:24]")).toEqual({ raw: "=A1[width:24]", modifiers: [] });
    expect(parseCellSource("<[bold]")).toEqual({ raw: "<", modifiers: [] });
    expect(parseCellSource("Ada]")).toEqual({ raw: "Ada]", modifiers: [] });
    expect(parseCellSource("Ada[bad[modifier]]")).toEqual({ raw: "Ada[bad[modifier]]", modifiers: [] });
    expect(isMergeToken("^")).toBe(true);
  });

  it("writes merge tokens without style modifiers", () => {
    const workbook = createEditorWorkbook("@sheet Report\n| Ada | 5 |\n| Ops | 2 |");
    const mergedLeft = mergeCell(workbook, { sheetIndex: 0, rowIndex: 0, colIndex: 1 }, "left");
    const mergedUp = mergeCell(mergedLeft, { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, "up");

    expect(emitWorkbookForTest(mergedUp)).toContain("| Ada | < |");
    expect(emitWorkbookForTest(mergedUp)).toContain("| ^ | 2 |");
    expect(mergeCell(workbook, { sheetIndex: 0, rowIndex: 0, colIndex: 0 }, "left")).toBe(workbook);
    expect(mergeCell(workbook, { sheetIndex: 0, rowIndex: 0, colIndex: 0 }, "up")).toBe(workbook);
  });

  it("does not apply cell style modifiers to merge cells", () => {
    const workbook = createEditorWorkbook("@sheet Report\n| Ada | < |");
    const address = { sheetIndex: 0, rowIndex: 0, colIndex: 1 };
    const toggled = toggleCellModifier(workbook, address, "bold");
    const colored = setCellColorModifier(workbook, address, "bg", "#abcdef");
    const toned = setCellToneModifier(workbook, address, "ok");

    expect(getSelectedCell(toggled, address)).toEqual({ raw: "<", modifiers: [] });
    expect(getSelectedCell(colored, address)).toEqual({ raw: "<", modifiers: [] });
    expect(getSelectedCell(toned, address)).toEqual({ raw: "<", modifiers: [] });
  });

  it("adds rows, columns, and sheets", () => {
    const workbook = createEditorWorkbook("@sheet Report\n| Ada | 5 |");
    const updated = addSheet(addColumn(addRow(workbook, 0), 0));

    expect(updated.sheets).toHaveLength(2);
    expect(updated.sheets[0]?.rows.length).toBe(2);
    expect(updated.sheets[0]?.rows[0]?.cells.length).toBe(3);
    expect(emitWorkbookForTest(updated)).toContain("@sheet Sheet2");
  });

  it("inserts rows and columns after the selected cell", () => {
    const workbook = createEditorWorkbook("@sheet Report\n| A | B |\n| C | D |");
    const updated = addColumn(addRow(workbook, 0, 0), 0, 0);

    expect(emitWorkbookForTest(updated)).toBe("@sheet Report\n| A |  | B |\n|  |  |  |\n| C |  | D |");
  });

  it("generates the next available sheet name", () => {
    const workbook = createEditorWorkbook("@sheet Sheet2\n| A |\n\n@sheet Sheet3\n| B |");

    expect(addSheet(workbook).sheets[2]?.name).toBe("Sheet4");
  });

  it("removes sheets but keeps one sheet available", () => {
    const workbook = createEditorWorkbook("@sheet Report\n| Ada | 5 |\n\n@sheet Archive\n| Grace | 7 |");
    const updated = removeSheet(workbook, 0);
    const unchanged = removeSheet(updated, 0);

    expect(updated.sheets.map((sheet) => sheet.name)).toEqual(["Archive"]);
    expect(unchanged.sheets.map((sheet) => sheet.name)).toEqual(["Archive"]);
    expect(removeSheet(workbook, 99)).toBe(workbook);
  });

  it("renames sheets and sanitizes sheet names when serialized", () => {
    const workbook = createEditorWorkbook("@sheet Report\n| Ada |");
    const renamed = renameSheet(workbook, 0, "  New[Name] ");
    const unchanged = renameSheet(workbook, 0, "   ");
    const invalidName: EditorWorkbook = {
      sheets: [{ name: "[]", format: { kind: "cello" }, rows: [], defaults: [], views: [] }]
    };

    expect(renamed.sheets[0]?.name).toBe("New[Name]");
    expect(unchanged.sheets[0]?.name).toBe("Report");
    expect(emitWorkbookForTest(renamed)).toContain("@sheet NewName");
    expect(emitWorkbookForTest(invalidName)).toBe(`@sheet ${DEFAULT_SHEET_NAME}`);
  });

  it("supports row and column scoped modifiers", () => {
    const workbook = createEditorWorkbook("@sheet Report\n| Ada | 5 |");
    const rowAddress = { sheetIndex: 0, rowIndex: 0, colIndex: 0 };
    const rowUpdated = setRowColorModifier(toggleRowModifier(workbook, rowAddress, "bold"), rowAddress, "bg", "#abcdef");
    const resolution = ensureColumnHeaderRow(rowUpdated, 0);
    const columnUpdated = setColumnColorModifier(toggleColumnModifier(resolution.workbook, 0, resolution.headerRowIndex, 1, "italic"), 0, 0, 1, "color", "#123456");

    expect(emitWorkbookForTest(columnUpdated)).toContain("[bold][bg:#abcdef] | Ada | 5 |");
    expect(emitWorkbookForTest(columnUpdated)).toContain("@header |  | [italic][color:#123456] |");
  });

  it("uses existing header rows for column modifiers", () => {
    const workbook = createEditorWorkbook("@sheet Report\n@header | Name | Amount |\n| Ada | 5 |");
    const resolution = ensureColumnHeaderRow(workbook, 0);

    expect(resolution).toMatchObject({ headerRowIndex: 0, rowOffset: 0 });
    expect(resolution.workbook).toBe(workbook);
  });

  it("returns unchanged header resolution when sheet is missing", () => {
    const workbook = createEditorWorkbook("@sheet Report\n| Ada |");

    expect(ensureColumnHeaderRow(workbook, 9)).toEqual({ workbook, headerRowIndex: 0, rowOffset: 0 });
  });

  it("derives display style and scoped toolbar values", () => {
    const workbook = createEditorWorkbook("@sheet Report\n@header | Name[italic][color:#222222] |\n[bold][bg:#abcdef] | Ada[#111111] |");
    const sheet = workbook.sheets[0];
    const address = { sheetIndex: 0, rowIndex: 1, colIndex: 0 };

    expect(getCellStyle(sheet, 1, 0)).toEqual({
      color: "#111111",
      background: "#abcdef",
      fontStyle: "italic",
      fontWeight: 700
    });
    expect(hasScopedModifier(sheet, address, "row", "bold")).toBe(true);
    expect(hasScopedModifier(sheet, address, "column", "italic")).toBe(true);
    expect(getScopedColorValue(sheet, address, "cell", "color", "#000000")).toBe("#000000");
    expect(getScopedColorValue(sheet, address, "row", "color", "#000000")).toBe("#000000");
  });

  it("derives visual display for inline text styles and tones", () => {
    const workbook = createEditorWorkbook("@tone notes [tone:accent]\n@sheet Report\n@header | Name[tone:notes] | State |\n[tone:muted] | ## Total[strike] | ok[tone:ok] |");
    const sheet = workbook.sheets[0];

    expect(getCellFormattedDisplayText(sheet, 1, 0)).toBe("Total");
    expect(getCellStyle(sheet, 1, 0)).toEqual({ fontSize: "1.25rem", fontWeight: 700, textDecoration: "line-through" });
    expect(getCellFormattedDisplayText(createEditorWorkbook("| _Italic_ |").sheets[0], 0, 0)).toBe("Italic");
    expect(
      getCellStyle(
        {
          name: "S",
          format: { kind: "cello" },
          rows: [
            {
              kind: "data",
              modifiers: [],
              cells: [
                { raw: "_Italic_", modifiers: [] },
                { raw: "*Bold*", modifiers: [] }
              ]
            }
          ],
          defaults: [],
          views: []
        },
        0,
        0
      )
    ).toEqual({ fontStyle: "italic" });
    expect(
      getCellStyle(
        {
          name: "S",
          format: { kind: "cello" },
          rows: [
            {
              kind: "data",
              modifiers: [],
              cells: [
                { raw: "_Italic_", modifiers: [] },
                { raw: "*Bold*", modifiers: [] }
              ]
            }
          ],
          defaults: [],
          views: []
        },
        0,
        1
      )
    ).toEqual({ fontWeight: 700 });
    expect(getCellToneClass(sheet, 1, 0, workbook)).toBe("celloVisualTone-accent celloVisualTone-muted");
    expect(getCellToneClass(sheet, 1, 1, workbook)).toBe("celloVisualTone-muted celloVisualTone-ok");
    expect(getCellFormattedDisplayText(createEditorWorkbook("| ~~Done~~ |").sheets[0], 0, 0)).toBe("Done");

    const tonedCell = setCellToneModifier(workbook, { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, "warn");
    const untonedCell = setCellToneModifier(tonedCell, { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, "warn");
    const tonedRow = setRowToneModifier(workbook, { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, "info");
    expect(emitWorkbookForTest(tonedCell)).toContain("## Total[strike][tone:warn]");
    expect(emitWorkbookForTest(untonedCell)).toContain("## Total[strike] |");
    expect(emitWorkbookForTest(tonedRow)).toContain("[tone:info] | ## Total[strike] |");
  });

  it("derives formatted visual display text and layout styles", () => {
    const workbook = createEditorWorkbook("@sheet Report [columns:fit][rows:wrap]\n@header | Amount[€][2d] | Rate[%][1d] |\n| 12.5 | 0.42 |");
    const sheet = workbook.sheets[0];

    expect(getCellFormattedDisplayText(sheet, 1, 0, undefined, workbook)).toBe("€12.50");
    expect(getCellFormattedDisplayText(sheet, 1, 1, undefined, workbook)).toBe("42.0%");
    expect(getVisualCellContentStyle(workbook, sheet, 1)).toEqual({ whiteSpace: "normal", overflowWrap: "anywhere" });
    expect(getVisualCellStyle(workbook, sheet, 1, 0).width).toBe("calc(12ch + 16px)");
  });

  it("uses shared visual layout dimensions before measured fit is applied", () => {
    const workbook = createEditorWorkbook(
      "@sheet Report [columns:fit]\n@header | Amount[€][2d] | Note | Merged |\n[wrap][height:2] | 12.5 | ok | tiny |\n| =SUM(Amount) | longer literal | very very long merged source | < |\n| 7[%] | < | fit |"
    );
    const sheet = workbook.sheets[0];

    expect(getVisualCellStyle(workbook, sheet, 1, 0).width).toBe("calc(12ch + 16px)");
    expect(getVisualCellStyle(workbook, sheet, 1, 2).width).toBe("calc(12ch + 16px)");
    expect(getVisualCellStyle(workbook, sheet, 1, 0).height).toBe("calc(40px + 16px)");
    expect(getVisualCellContentStyle(workbook, sheet, 1)).toEqual({ whiteSpace: "normal", overflowWrap: "anywhere", overflow: "auto" });
  });

  it("computes visual merge spans and hidden continuation cells", () => {
    const workbook = createEditorWorkbook("@sheet Report\n| A | < | < |\n| ^ | < | < |\n| B | C | D |");
    const sheet = workbook.sheets[0];

    expect(getVisualCellSpan(sheet, 0, 0)).toEqual({ hidden: false, colspan: 3, rowspan: 2 });
    expect(getVisualCellSpan(sheet, 0, 1)).toEqual({ hidden: true, colspan: 1, rowspan: 1 });
    expect(getVisualCellSpan(sheet, 1, 0)).toEqual({ hidden: true, colspan: 1, rowspan: 1 });
    expect(getVisualCellSpan(sheet, 2, 1)).toEqual({ hidden: false, colspan: 1, rowspan: 1 });
  });

  it("loads, edits, serializes, and reports default values", () => {
    const workbook = createEditorWorkbook("@sheet Report\n@header | Name[italic] | Amount |\n@defaults | Pending | =Amount*2 |\n| Ada | |");
    const sheet = workbook.sheets[0];

    expect(getDefaultCellAt(sheet, 0).raw).toBe("Pending");
    expect(getInheritedModifierGroups(sheet, 1, 0)).toEqual([
      { scope: "default", modifiers: [{ raw: "default:Pending", key: "default", value: "Pending" }] },
      { scope: "column", modifiers: [{ raw: "italic", key: "italic" }] }
    ]);

    const updated = updateDefaultCellSource(workbook, 0, 1, "=Amount*3");
    expect(emitWorkbookForTest(updated)).toContain("@defaults | Pending | =Amount*3 |");
  });

  it("falls back cleanly when scoped modifiers cannot be found", () => {
    const workbook = createEditorWorkbook("@sheet Report\n| Ada |");
    const address = { sheetIndex: 0, rowIndex: 0, colIndex: 0 };

    expect(getCellStyle(undefined, 0, 0)).toEqual({});
    expect(hasScopedModifier(undefined, address, "column", "italic")).toBe(false);
    expect(hasScopedModifier(workbook.sheets[0], address, "column", "italic")).toBe(false);
    expect(getCellFormattedDisplayText(createEditorWorkbook("| A | < |").sheets[0], 0, 1)).toBe("");
  });

  it("materializes the addressed rectangular table area", () => {
    const workbook = createEditorWorkbook("@sheet Report\n| Ada | 5 |");
    const updated = updateCellSource(workbook, { sheetIndex: 0, rowIndex: 4, colIndex: 3 }, "Tail[color:#111111]");

    expect(emitWorkbookForTest(workbook)).toBe("@sheet Report\n| Ada | 5 |");
    expect(emitWorkbookForTest(updated)).toContain("|  |  |  | Tail[color:#111111] |");
    expect(emitWorkbookForTest(updated)).toContain("|  |  |  |  |");
  });

  it("uses source-defined table bounds", () => {
    const workbook = createEditorWorkbook("@sheet Report\n| Ada |");
    const sheet = workbook.sheets[0];

    expect(getVisibleRowCount(sheet)).toBe(1);
    expect(getVisibleColumnCount(sheet)).toBe(1);
    expect(addRow(workbook, 0).sheets[0]?.rows[1]?.cells).toHaveLength(1);
    expect(getRowAt(undefined, 0).cells).toHaveLength(0);
    expect(getCellAt(undefined, 0, 0)).toEqual({ raw: "", modifiers: [] });
  });

  it("counts trailing default columns as visible editor columns", () => {
    const workbook = createEditorWorkbook("@sheet Report\n@header | Name |\n@defaults | Pending | Review | Done |\n| Ada |");

    expect(getVisibleColumnCount(workbook.sheets[0])).toBe(3);
  });

  it("sanitizes cell pipes when serializing", () => {
    const workbook = createEditorWorkbook("@sheet Report\n| Ada |");
    const updated = updateCellRaw(workbook, { sheetIndex: 0, rowIndex: 0, colIndex: 0 }, "A|B");

    expect(emitWorkbookForTest(updated)).toBe("@sheet Report\n| A B |");
  });

  it("applies source-preserving patches without removing comments or spacing", () => {
    const source = ["// keep this", "@sheet Report", "", "| Ada | 5 |", "// keep this too"].join("\n");
    const document = createEditorDocument(source);
    const nextWorkbook = updateCellSource(document.workbook, { sheetIndex: 0, rowIndex: 0, colIndex: 1 }, "7");
    const result = applyWorkbookPatch(document, nextWorkbook);

    expect(result.ok).toBe(true);
    expect(result.ok ? result.source : "").toBe(["// keep this", "@sheet Report", "", "| Ada | 7 |", "// keep this too"].join("\n"));
  });

  it("executes serializable document commands against source", () => {
    const source = "// keep this\n@sheet Report\n|Ada|5|";
    const session = createTestSession({ source });
    const command = JSON.parse(JSON.stringify({
      type: "update-cell",
      address: { sheetIndex: 0, rowIndex: 0, colIndex: 1 },
      source: "7",
      mode: "content"
    }));
    expect(session.execute(command)).toMatchObject({ ok: true, source: "// keep this\n@sheet Report\n|Ada|7|" });
    expect(session.getSnapshot().revision).toBe(1);
  });

  it("executes a batch as one verified source change", () => {
    const source = "@sheet Report\n@header |Name|Amount|\n|Ada|5|";
    const session = createTestSession({ source });
    const result = session.execute({
      type: "batch",
      commands: [
        { type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 1 }, source: "8", mode: "content" },
        { type: "toggle-modifier", target: { scope: "cell", addresses: [{ sheetIndex: 0, rowIndex: 1, colIndex: 0 }] }, key: "bold" },
        { type: "set-sheet-columns", sheetIndex: 0, mode: "fit" }
      ]
    });
    expect(result.ok).toBe(true);
    const sheet = session.getSnapshot().document.workbook.sheets[0];
    expect(getCellContentText(getCellAt(sheet, 1, 1))).toBe("8");
    expect(getCellStyle(sheet, 1, 0).fontWeight).toBe(700);
    expect(sheet?.layout?.columns).toBe("fit");
    expect(session.getSnapshot().revision).toBe(1);
    expect(session.undo("visual")).toBe(true);
    expect(session.getSnapshot().source).toBe(source);
  });

  it("rejects invalid commands without changing source", () => {
    const source = "@sheet Report\n| A |";
    const session = createTestSession({ source });
    const before = session.getSnapshot();
    expect(session.execute({ type: "update-cell", address: { sheetIndex: 9, rowIndex: 0, colIndex: 0 }, source: "X", mode: "content" })).toMatchObject({
      ok: false,
      reason: "invalid-command",
      document: { source }
    });
    expect(session.getSnapshot()).toBe(before);
  });

  it("rejects a whole batch when any command is invalid", () => {
    const source = "@sheet Report\n| A |";
    const session = createTestSession({ source });
    const before = session.getSnapshot();
    expect(session.execute({
      type: "batch",
      commands: [
        { type: "rename-sheet", sheetIndex: 0, name: "Renamed" },
        { type: "update-cell", address: { sheetIndex: 3, rowIndex: 0, colIndex: 0 }, source: "X", mode: "content" }
      ]
    })).toMatchObject({ ok: false, document: { source } });
    expect(session.getSnapshot()).toBe(before);
  });

  it("validates batch commands against earlier commands in the batch", () => {
    const session = createTestSession({ source: "@sheet Report\n| A |" });
    expect(session.execute({
      type: "batch",
      commands: [{ type: "add-sheet" }, { type: "rename-sheet", sheetIndex: 1, name: "Archive" }]
    }).ok).toBe(true);
    expect(session.getSnapshot().document.workbook.sheets.map(sheet => sheet.name)).toEqual(["Report", "Archive"]);
    expect(session.getSnapshot().revision).toBe(1);
  });

  it("materializes a header for column-scoped commands", () => {
    const session = createTestSession({ source: "|Ada|" });
    expect(session.execute({ type: "set-column-width", sheetIndex: 0, colIndex: 0, value: "24" }).ok).toBe(true);
    const sheet = session.getSnapshot().document.workbook.sheets[0];
    expect(sheet.rows.map(row => row.kind)).toEqual(["header", "data"]);
    expect(getColumnWidthValue(sheet, 0)).toBe("24");
    expect(sheet.rows[1].cells[0].raw).toBe("Ada");
  });

  it("inserts synthesized headers without moving row comments", () => {
    const source = ["// top", "|Ada|5|", "// describes Bob", "| Bob | 9 |"].join("\n");
    const session = createTestSession({ source });
    expect(session.execute({ type: "set-column-width", sheetIndex: 0, colIndex: 0, value: "24" }).ok).toBe(true);
    const next = session.getSnapshot();
    expect(next.source).toContain("// describes Bob\n| Bob | 9 |");
    expect(next.source).toContain("// top");
    const rows = next.document.workbook.sheets[0].rows;
    expect(rows.map(row => row.kind)).toEqual(["header", "data", "data"]);
    expect(rows.slice(1).map(row => row.cells.map(cell => cell.raw))).toEqual([["Ada", "5"], ["Bob", "9"]]);
    expect(session.undo("visual")).toBe(true);
    expect(session.getSnapshot().source).toBe(source);
  });

  it("inserts rows after their source row while preserving following trivia", () => {
    const source = "|Ada|5|\n// describes Bob\n| Bob | 9 |";
    const session = createTestSession({ source });
    expect(session.execute({ type: "add-row", sheetIndex: 0, afterRowIndex: 0 }).ok).toBe(true);
    const next = session.getSnapshot();
    expect(next.source).toContain("// describes Bob\n| Bob | 9 |");
    expect(next.document.workbook.sheets[0].rows.map(row => row.cells.map(cell => cell.raw))).toEqual([["Ada", "5"], ["", ""], ["Bob", "9"]]);
    expect(session.undo("visual")).toBe(true);
    expect(session.getSnapshot().source).toBe(source);
  });

  it("preserves CRLF while inserting structural rows", () => {
    const source = "|Ada|\r\n|Bob|\r\n";
    const session = createTestSession({ source });
    expect(session.execute({ type: "add-row", sheetIndex: 0, afterRowIndex: 0 }).ok).toBe(true);
    const next = session.getSnapshot();
    expect(next.source.replaceAll("\r\n", "")).not.toContain("\n");
    expect(next.document.workbook.sheets[0].rows.map(row => row.cells[0]?.raw)).toEqual(["Ada", "", "Bob"]);
    expect(session.undo("visual")).toBe(true);
    expect(session.getSnapshot().source).toBe(source);
  });

  it("keeps saved view rules aligned when inserting a column", () => {
    const source = "@sheet Sales\n@view Madrid | @where mad | @sort asc |\n|Madrid|120|";
    const session = createTestSession({ source });
    expect(session.execute({ type: "add-column", sheetIndex: 0, afterColIndex: 0 }).ok).toBe(true);
    const sheet = session.getSnapshot().document.workbook.sheets[0];
    expect(sheet.views[0].columns).toEqual([{ filter: "mad" }, {}, { sort: "asc" }]);
    expect(sheet.rows[0].cells.map(cell => cell.raw)).toEqual(["Madrid", "", "120"]);
  });

  it.each([
    "@sheet Sales\n@view Madrid | @where mad |\n|Madrid|",
    "@sheet Sales\n@view Madrid | @where mad |\n@view madrid | @where bil |\n|Madrid|"
  ])("appends a column while preserving saved-view declarations and diagnostics", source => {
    const session = createTestSession({ source });
    const before = session.getSnapshot();
    const codes = before.document.diagnostics.map(diagnostic => diagnostic.code);
    expect(session.execute({ type: "add-column", sheetIndex: 0, afterColIndex: 0 }).ok).toBe(true);
    const next = session.getSnapshot();
    expect(next.document.workbook.sheets[0].rows[0].cells.map(cell => cell.raw)).toEqual(["Madrid", ""]);
    expect(next.document.diagnostics.map(diagnostic => diagnostic.code)).toEqual(codes);
    for (const line of source.split("\n").filter(line => line.startsWith("@view"))) expect(next.source).toContain(line);
  });

  it("preserves anonymous source when adding a sheet", () => {
    const source = "// keep\r\n|  Ada  |\r\n";
    const session = createTestSession({ source });
    expect(session.execute({ type: "add-sheet" }).ok).toBe(true);
    const next = session.getSnapshot();
    expect(next.source).toContain(source);
    expect(next.document.workbook.sheets.map(sheet => sheet.name)).toEqual(["Sheet1", "Sheet2"]);
    expect(next.source.replaceAll("\r\n", "")).not.toContain("\n");
    expect(session.undo("visual")).toBe(true);
    expect(session.getSnapshot().source).toBe(source);
  });

  it("preserves comments when materializing a comments-only implicit sheet", () => {
    const session = createTestSession({ source: "// keep" });
    expect(session.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 0, colIndex: 0 }, source: "Ada", mode: "content" }).ok).toBe(true);
    const next = session.getSnapshot();
    expect(next.source).toContain("// keep");
    expect(next.document.workbook.sheets[0].name).toBe("Sheet1");
    expect(next.document.workbook.sheets[0].rows[0].cells[0].raw).toBe("Ada");
    expect(session.undo("visual")).toBe(true);
    expect(session.getSnapshot().source).toBe("// keep");
  });

  it("fails closed when a cell payload cannot roundtrip", () => {
    const source = "| A |";
    const session = createTestSession({ source });
    const before = session.getSnapshot();
    expect(session.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 0, colIndex: 0 }, source: "A|B", mode: "raw" })).toMatchObject({
      ok: false,
      document: { source }
    });
    expect(session.getSnapshot()).toBe(before);
  });

  it("routes range commands through the verified document boundary", () => {
    const source = "@sheet Report\n|A|B|\n|C|D|";
    const session = createTestSession({ source });
    expect(session.execute({ type: "fill-range", range: { sheetIndex: 0, startRow: 0, endRow: 1, startCol: 0, endCol: 1 }, source: "X" }).ok).toBe(true);
    expect(session.getSnapshot().source).toBe("@sheet Report\n|X|X|\n|X|X|");
    expect(session.execute({ type: "clear-range", range: { sheetIndex: 0, startRow: 0, endRow: 0, startCol: 1, endCol: 1 }, includeModifiers: true }).ok).toBe(true);
    const sheet = session.getSnapshot().document.workbook.sheets[0];
    expect(getCellContentText(getCellAt(sheet, 0, 1))).toBe("");
    expect(getCellContentText(getCellAt(sheet, 1, 0))).toBe("X");
    expect(session.getSnapshot().revision).toBe(2);
    expect(session.undo("visual")).toBe(true);
    expect(session.undo("visual")).toBe(true);
    expect(session.getSnapshot().source).toBe(source);
  });

  it("source-preserves literal edits in an embedded CSV sheet", () => {
    const source = "@sheet RawData [csv]\nname,amount\nAda,5";
    const session = createTestSession({ source });
    expect(session.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, source: "Grace", mode: "content" })).toMatchObject({
      ok: true,
      source: "@sheet RawData [csv]\nname,amount\nGrace,5"
    });
  });

  it("enforces compact layout only on the changed contiguous block", () => {
    const source = ["@sheet Report", "@header | A | B |", "| x | 1 |", "", "| Keep | Wide |"].join("\n");
    const document = createEditorDocument(source);
    const next = updateCellSource(document.workbook, { sheetIndex: 0, rowIndex: 1, colIndex: 1 }, "2");
    const result = applyWorkbookPatch(document, next, { sourceLayout: "compact" });

    expect(result.ok).toBe(true);
    expect(result.ok ? result.source : "").toBe(["@sheet Report", "@header |A|B|", "|x|2|", "", "| Keep | Wide |"].join("\n"));
  });

  it("enforces pretty layout on the changed contiguous block", () => {
    const source = "@sheet Report\n@header |A|Long|\n|x|2|";
    const document = createEditorDocument(source);
    const next = updateCellSource(document.workbook, { sheetIndex: 0, rowIndex: 1, colIndex: 1 }, "3");
    const result = applyWorkbookPatch(document, next, { sourceLayout: "pretty" });

    expect(result.ok).toBe(true);
    expect(result.ok ? result.source : "").toBe("@sheet Report\n@header | A | Long |\n        | x | 3    |");
  });

  it("formats a full editor document with semantic postcondition checks", () => {
    const source = "// keep\n@sheet Report\n@header | A | Longer |\n| x | 2 |";
    const compact = formatEditorDocument(createEditorDocument(source), "compact");
    expect(compact.ok).toBe(true);
    expect(compact.ok ? compact.source : "").toBe("// keep\n@sheet Report\n@header |A|Longer|\n|x|2|");

    const pretty = compact.ok ? formatEditorDocument(compact.document, "pretty") : compact;
    expect(pretty.ok).toBe(true);
    expect(pretty.ok ? pretty.source : "").toBe("// keep\n@sheet Report\n@header | A | Longer |\n        | x | 2      |");
  });

  it("preserves comments when editing an anonymous sheet", () => {
    const source = "// keep this\n\n| A | B |";
    const document = createEditorDocument(source);
    const nextWorkbook = updateCellSource(document.workbook, { sheetIndex: 0, rowIndex: 0, colIndex: 1 }, "X");
    const result = applyWorkbookPatch(document, nextWorkbook);

    expect(result.ok).toBe(true);
    expect(result.ok ? result.source : "").toBe("// keep this\n\n| A | X |");
  });

  it("patches the intended sheet after malformed syntax without source-map drift", () => {
    const source = "@sheet One\n| A |\n@sheet\n| B |\n@sheet Two\n| C |";
    const document = createEditorDocument(source);
    const nextWorkbook = updateCellSource(document.workbook, { sheetIndex: 1, rowIndex: 0, colIndex: 0 }, "X");
    const result = applyWorkbookPatch(document, nextWorkbook);

    expect(document.workbook.sheets).toHaveLength(2);
    expect(document.sourceMap.sheets).toHaveLength(2);
    expect(result.ok).toBe(true);
    expect(result.ok ? result.source : "").toBe("@sheet One\n| A |\n@sheet\n| B |\n@sheet Two\n| X |");
  });

  it("blocks structural edits that would materialize inherited defaults", () => {
    const source = "@sheet Report\n@header | Status | Amount |\n@defaults | Pending | |\n| | 5 |";
    const document = createEditorDocument(source);
    const result = applyWorkbookPatch(document, addColumn(document.workbook, 0));

    expect(result).toMatchObject({
      ok: false,
      reason: "source-provenance-required",
      document: { source }
    });
  });

  it("materializes only the targeted omitted default-derived cell", () => {
    const source = ["@sheet Report", "@header | Name | Status | Total |", "@defaults | | Pending | =1 |", "| Ada | |"].join("\n");
    const document = createEditorDocument(source);
    const nextWorkbook = updateCellSource(document.workbook, { sheetIndex: 0, rowIndex: 1, colIndex: 2 }, "9");
    const result = applyWorkbookPatch(document, nextWorkbook);

    expect(document.sourceMap.sheets[0]?.rows[1]?.cells[1]).toMatchObject({
      sourceKind: "explicit-empty",
      valueOrigin: "default-derived"
    });
    expect(document.sourceMap.sheets[0]?.rows[1]?.cells[2]).toMatchObject({
      sourceKind: "omitted",
      valueOrigin: "default-derived"
    });
    expect(result.ok).toBe(true);
    expect(result.ok ? result.source : "").toBe(["@sheet Report", "@header | Name | Status | Total |", "@defaults | | Pending | =1 |", "| Ada | | 9 |"].join("\n"));
  });

  it("renames only the sheet name and preserves unknown modifiers and line endings", () => {
    const source = "@sheet Report [columns:fit][mystery:keep]\r\n| A |\r\n";
    const document = createEditorDocument(source);
    const result = applyWorkbookPatch(document, renameSheet(document.workbook, 0, "Renamed"));

    expect(result.ok).toBe(true);
    expect(result.ok ? result.source : "").toBe("@sheet Renamed [columns:fit][mystery:keep]\r\n| A |\r\n");
  });

  it("materializes an empty implicit sheet when editing a blank document", () => {
    const document = createEditorDocument("");
    const nextWorkbook = updateCellSource(document.workbook, { sheetIndex: 0, rowIndex: 0, colIndex: 0 }, "Ada");
    const result = applyWorkbookPatch(document, nextWorkbook);

    expect(result.ok).toBe(true);
    expect(result.ok ? result.source : "").toBe("@sheet Sheet1\n| Ada |");
  });

  it("materializes the implicit first sheet when adding a sheet to empty source", () => {
    const document = createEditorDocument("");
    const result = applyWorkbookPatch(document, addSheet(document.workbook));

    expect(result.ok).toBe(true);
    expect(result.ok ? result.source : "").toBe("@sheet Sheet1\n\n@sheet Sheet2");
    expect(result.ok ? result.document.workbook.sheets.map((sheet) => sheet.name) : []).toEqual(["Sheet1", "Sheet2"]);
  });

  it("leaves shorter rows and earlier headers untouched when changing a physical width", () => {
    const source = "@sheet Report\n@header | Id | Name[width:80px] |\n| 1 |\n@header | Key | Title[fit] |\n| 2 | Parser |";
    const session = createTestSession({ source });
    const result = session.execute({ type: "set-column-width", sheetIndex: 0, colIndex: 1, value: "120px" });
    expect(result.ok).toBe(true);
    expect(session.getSnapshot().source).toContain("@header | Id | Name[width:80px] |\n| 1 |");
    expect(getColumnWidthValue(session.getSnapshot().document.workbook.sheets[0], 1)).toBe("120px");
  });

  it("preserves implicit sheets when column controls insert a header", () => {
    const document = createEditorDocument("| Ada |");
    const resolution = ensureColumnHeaderRow(document.workbook, 0);
    const nextWorkbook = setColumnWidth(resolution.workbook, 0, resolution.headerRowIndex, 0, "24");
    const result = applyWorkbookPatch(document, nextWorkbook);

    expect(result.ok).toBe(true);
    expect(result.ok ? result.source : "").toBe("@header | [width:24] |\n| Ada |");
  });

  it("keeps source-map sheets aligned when aliases appear before the first sheet", () => {
    const source = ["@tone notes [color:#334155][bg:#f8fafc]", "@width description [width:large]", "", "@sheet Report", "| Ada | 5 |"].join("\n");
    const document = createEditorDocument(source);
    const nextWorkbook = updateCellSource(document.workbook, { sheetIndex: 0, rowIndex: 0, colIndex: 1 }, "7");
    const result = applyWorkbookPatch(document, nextWorkbook);

    expect(document.sourceMap.sheets).toHaveLength(1);
    expect(result.ok).toBe(true);
    expect(result.ok ? result.source : "").toBe(["@tone notes [color:#334155][bg:#f8fafc]", "@width description [width:large]", "", "@sheet Report", "| Ada | 7 |"].join("\n"));
  });

  it("rejects alias-only mutations instead of returning a false successful patch", () => {
    const document = createEditorDocument("@tone notes [color:#334155]\n\n@sheet Report\n| Ada |");
    const result = applyWorkbookPatch(document, { ...document.workbook, aliases: [] });

    expect(result).toMatchObject({
      ok: false,
      reason: "unsupported-source-region",
      message: "Alias edits cannot be source-preserved in visual mode yet."
    });
  });

  it("patches the intended sheet when comments and aliases sit between sheets", () => {
    const source = ["@tone notes [color:#334155]", "", "@sheet First", "| A | 1 |", "// between sheets", "@width description [width:large]", "", "@sheet Second", "| B | 2 |"].join(
      "\n"
    );
    const document = createEditorDocument(source);
    const nextWorkbook = updateCellSource(document.workbook, { sheetIndex: 1, rowIndex: 0, colIndex: 1 }, "3");
    const result = applyWorkbookPatch(document, nextWorkbook);

    expect(document.sourceMap.sheets).toHaveLength(2);
    expect(result.ok).toBe(true);
    expect(result.ok ? result.source : "").toBe(
      ["@tone notes [color:#334155]", "", "@sheet First", "| A | 1 |", "// between sheets", "@width description [width:large]", "", "@sheet Second", "| B | 3 |"].join("\n")
    );
  });

  it("preserves comments and aliases between sheets when removing a sheet", () => {
    const source = ["@sheet First", "| A | 1 |", "// keep between", "@width description [width:large]", "", "@sheet Second", "| B | 2 |"].join("\n");
    const document = createEditorDocument(source);
    const result = applyWorkbookPatch(document, removeSheet(document.workbook, 0));

    expect(result.ok).toBe(true);
    expect(result.ok ? result.source : "").toBe(["// keep between", "@width description [width:large]", "", "@sheet Second", "| B | 2 |"].join("\n"));
  });

  it("fails controlled instead of normalizing unavailable external source sheets", () => {
    const source = "@sheet Imported\n-> data.cel";
    const document = createEditorDocument(source);
    const nextWorkbook = updateCellSource(document.workbook, { sheetIndex: 0, rowIndex: 0, colIndex: 0 }, "Ada");
    const result = applyWorkbookPatch(document, nextWorkbook);

    expect(document.diagnostics.some((diagnostic) => diagnostic.code === "external-source-unsupported")).toBe(true);
    expect(result).toMatchObject({
      ok: false,
      reason: "external-source-unavailable",
      message: expect.stringContaining("native Cello syntax")
    });
  });

  it("explains source-preserving edit failures for non-native sheets", () => {
    const document = createEditorDocument("@sheet RawData [csv]\nname,amount\nAda,5");
    const nextWorkbook = toggleCellModifier(document.workbook, { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, "bold");
    const result = applyWorkbookPatch(document, nextWorkbook);

    expect(result).toMatchObject({
      ok: false,
      reason: "unsupported-source-region",
      message: expect.stringContaining("CSV")
    });
  });

  it("converts spreadsheet column indexes to names", () => {
    expect([0, 25, 26, 27, 701, 702].map(getColumnName)).toEqual(["A", "Z", "AA", "AB", "ZZ", "AAA"]);
  });

  it("evaluates formula display values with stable cell address keys", async () => {
    const source = "@sheet Report\n@header | Amount |\n| 5 |\n| 7 |\n| =SUM(Amount) |";
    const values = await evaluateEditorWorkbookSource(source);
    const sheet = createEditorWorkbook(source).sheets[0];
    const totalAddress = { sheetIndex: 0, rowIndex: 3, colIndex: 0 };

    expect(getCellAddressKey(totalAddress)).toBe("0:3:0");
    expect(values[getCellAddressKey(totalAddress)]).toBe(12);
    expect(getCellFormattedDisplayText(sheet, 3, 0, values[getCellAddressKey(totalAddress)])).toBe("12");
    expect(getCellFormattedDisplayText(sheet, 3, 0)).toBe("=SUM(Amount)");
  });

  it("keeps spreadsheet error values as computed display values", async () => {
    const values = await evaluateEditorWorkbookSource("@sheet Report\n| =MISSING(1) |");

    expect(values["0:0:0"]).toBe("#NAME?");
  });

  it("evaluates formulas with host-provided external sources", async () => {
    const values = await evaluateEditorWorkbookSource("@sheet Imported [csv]\n-> data.csv\n\n@sheet Summary\n@header | Metric | Value |\n| Total | =SUM(Imported!Amount) |", {
      parse: {
        readExternalSource: () => "Amount\n2\n3"
      }
    });

    expect(values["1:1:1"]).toBe(5);
  });
});

describe("saving a view from the editor", () => {
  it("reports invalid filter syntax before modifying source", () => {
    const source = "@sheet Sales\n| Apple |";
    const session = createTestSession({ source });
    const before = session.getSnapshot();
    expect(session.execute({ type: "save-view", sheetIndex: 0, name: "Invalid", columns: [{ filter: ">not a number" }] })).toMatchObject({
      ok: false,
      reason: "invalid-command",
      document: { source }
    });
    expect(session.getSnapshot()).toBe(before);
  });

  it.each(["  Madrid  ", "Madrid | Bilbao", '@where "@sort" @whereq', String.raw`C:\work\ | @sort`, "one\ntwo"])(
    "round-trips an unambiguous filter containing source syntax: %j",
    (filter) => {
      const source = "@sheet Sales\r\n@header | Item | Amount |\r\n| Apple | 12 |";
      const session = createTestSession({ source });
      const result = session.execute({ type: "save-view", sheetIndex: 0, name: "Literal", columns: [{ filter, sort: "asc" }] });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.source).toContain(`@view Literal | @whereq ${JSON.stringify(filter)} @sort asc |\r\n`);
      expect(result.document.workbook.sheets[0]?.views[0]?.columns).toEqual([{ filter, sort: "asc" }]);
    }
  );

  it.each([
    ["@header | Item | Amount |\r\n| Apple | 12 |", "@view Big |  | @where >10 |\r\n@header"],
    ["@sheet Sales\n@view Existing | @sort asc |\n// preserve me\n| Apple | 12 |", "@view Existing | @sort asc |\n@view Big |  | @where >10 |\n// preserve me"]
  ])("inserts a separate declaration without rewriting the sheet", (source, expected) => {
    const session = createTestSession({ source });
    const result = session.execute({ type: "save-view", sheetIndex: 0, name: " Big ", columns: [{}, { filter: ">10" }] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toContain(expected);
    expect(result.document.workbook.sheets[0]?.views.at(-1)).toEqual({ name: "Big", default: false, columns: [{}, { filter: ">10" }] });
    expect(session.execute({ type: "save-view", sheetIndex: 0, name: "big", columns: [{ sort: "asc" }] })).toMatchObject({
      ok: false,
      reason: "invalid-command"
    });
  });
});
