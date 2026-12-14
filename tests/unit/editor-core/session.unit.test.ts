import { describe, expect, it, vi } from "vitest";
import { createEditorSession } from "../../../packages/editor-core/src/session.js";
import { parse, parseDocument } from "../../../packages/core/src/parser/parse.js";
import { evaluateNativeSemanticWorkbook } from "../../../packages/editor-core/src/semantic-evaluation.js";
import { host } from "../../native-core.js";

describe("editor session", () => {
  it("publishes verified scalar changes without materializing either revision", () => {
    const materialize = vi.fn((source: string) => parseDocument(source));
    const tryVerifiedScalar = vi.fn(() => "@sheet S\n| 8 | 2 |\n| 3 | 4 |");
    const session = createEditorSession({
      source: "@sheet S\n| 1 | 2 |\n| 3 | 4 |",
      experimentalBackend: {
        tryCommand: () => undefined, tryVerifiedScalar,
        tryDescribe(source) {
          const ast = parse(source);
          return {
            summary: { sheets: ast.sheets.map(({ name, views }) => ({ name, views })), diagnostics: ast.diagnostics, hasExternalSources: false },
            materialize: () => materialize(source)
          };
        }
      }
    });
    const initial = session.getSnapshot().document;
    expect(Object.keys(initial)).not.toContain("sourceMap");
    expect(Object.keys(initial)).not.toContain("workbook");
    expect(materialize).not.toHaveBeenCalled();
    const first = initial.workbook;
    expect(materialize).toHaveBeenCalledTimes(1);
    const command = { type: "update-cell", address: { sheetIndex: 0, rowIndex: 0, colIndex: 0 }, source: "8", mode: "content" } as const;
    expect(session.execute(command).ok).toBe(true);
    const second = session.getSnapshot().document.workbook;
    expect(materialize).toHaveBeenCalledTimes(1);
    expect(second.sheets[0]?.rows[0]?.cells[0]?.raw).toBe("8");
    expect(second.sheets[0]?.rows[1]).toBe(first.sheets[0]?.rows[1]);
    expect(first.sheets[0]?.rows[0]?.cells[0]?.raw).toBe("1");
  });

  it("never executes a rejected native command through the reference reducer", () => {
    const source = "@sheet S\n| 1 |";
    const tryCommand = vi.fn(() => undefined);
    const session = createEditorSession({
      source,
      experimentalBackend: {
        tryCommand,
        tryDescribe(text) {
          const ast = parse(text);
          return {
            summary: { sheets: ast.sheets.map(({ name, views }) => ({ name, views })), diagnostics: ast.diagnostics, hasExternalSources: false },
            materialize: () => parseDocument(text)
          };
        }
      }
    });
    const before = session.getSnapshot();
    expect(session.execute({ type: "add-row", sheetIndex: 0 }).ok).toBe(false);
    expect(session.execute({ type: "batch", commands: [{ type: "add-sheet" }] }).ok).toBe(false);
    expect(tryCommand).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot()).toBe(before);
  });

  it("uses retained metadata without loading row data and materializes old snapshots independently", () => {
    const materialize = vi.fn((source: string) => parseDocument(source));
    const session = createEditorSession({
      source: "@sheet S\n@view All [default] | @sort desc |\n| A |",
      experimentalBackend: {
        tryCommand: () => undefined,
        tryDescribe(source) {
          const ast = parse(source);
          return {
            summary: { sheets: ast.sheets.map(({ name, views }) => ({ name, views })), diagnostics: ast.diagnostics, hasExternalSources: false },
            materialize: () => materialize(source)
          };
        }
      }
    });
    const first = session.getSnapshot();
    session.setSource("@sheet S\n@view All [default] | @sort asc |\n| B |\n@sheet T\n| C |");
    expect(session.setActiveSheetName("T")).toBe(true);
    expect(session.getSnapshot().tableViews.S).toMatchObject({ enabled: true, columns: [{ sort: "asc" }] });
    expect(session.getSnapshot().document.diagnostics).toEqual([]);
    expect(materialize).not.toHaveBeenCalled();
    expect(first.document.workbook.sheets[0]?.rows[0]?.cells[0]?.raw).toBe("A");
    expect(first.document.sourceMap.sheets).toHaveLength(1);
    expect(materialize).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().document.workbook.sheets[0]?.rows[0]?.cells[0]?.raw).toBe("B");
    expect(materialize).toHaveBeenCalledTimes(2);
  });

  it("shares only calculation results per semantic revision and invalidates them on backend refresh", async () => {
    const tryCalculation = vi.fn((source: string) => {const document=host.open(source);try{return document.calculation();}finally{document.close();}});
    const session = createEditorSession({
      source: "@sheet S\n| =1+1 |",
      experimentalBackend: { tryCalculation, tryParse: source => parseDocument(source), tryCommand: () => undefined }
    });
    const first = session.getSemanticEvaluation?.(0, evaluateNativeSemanticWorkbook);
    expect(first).toBeDefined();
    expect(session.getSemanticEvaluation?.(0, evaluateNativeSemanticWorkbook)).toBe(first);
    expect(await first).toEqual({ values: { "0:0:0": 2 }, diagnostics: [], ambiguous: false });
    session.setSourceLayout("pretty");
    expect(session.getSemanticEvaluation?.(0, evaluateNativeSemanticWorkbook)).toBe(first);
    expect(tryCalculation).toHaveBeenCalledTimes(1);

    session.setSource("@sheet S\n| =2+2 |");
    expect(session.getSemanticEvaluation?.(0, evaluateNativeSemanticWorkbook)).toBeUndefined();
    const second = session.getSemanticEvaluation?.(1, evaluateNativeSemanticWorkbook);
    expect(second).not.toBe(first);
    expect(await second).toEqual({ values: { "0:0:0": 4 }, diagnostics: [], ambiguous: false });
    session.refreshBackend?.();
    expect(session.getSemanticEvaluation?.(1, evaluateNativeSemanticWorkbook)).not.toBe(second);
    expect(tryCalculation).toHaveBeenCalledTimes(3);
  });

  it("protects the structure of every active view, including batches and range edits", () => {
    const source = "@sheet One\n| ok |\n@sheet Two\n@view Small [default] | @where <5 |\n| 8 | B |\n| 2 | C |";
    const session = createEditorSession({ source });
    const address = { sheetIndex: 1, rowIndex: 0, colIndex: 1 };
    const range = { sheetIndex: 1, startRow: 0, endRow: 0, startCol: 1, endCol: 1 };
    expect(session.execute({ type: "batch", commands: [{ type: "add-row", sheetIndex: 1 }] }).ok).toBe(false);
    expect(session.execute({ type: "add-column", sheetIndex: 1 }).ok).toBe(false);
    expect(session.execute({ type: "merge-cell", address, direction: "left" }).ok).toBe(false);
    expect(session.execute({ type: "paste-matrix", start: address, matrix: [["A", "B"]] }).ok).toBe(false);
    expect(session.execute({ type: "fill-range", range, source: "<" }).ok).toBe(false);
    expect(session.getSnapshot()).toMatchObject({ source, revision: 0 });
    expect(session.execute({ type: "update-cell", address, mode: "content", source: "new" }).ok).toBe(true);
    session.setSheetTableViewState("Two", { enabled: false, columns: [] });
    expect(session.execute({ type: "add-column", sheetIndex: 1 }).ok).toBe(true);
  });
  it("publishes immutable revision snapshots to subscribers", () => {
    const session = createEditorSession({ source: "@sheet Report\n| A |" });
    const initial = session.getSnapshot();
    const listener = vi.fn();
    const unsubscribe = session.subscribe(listener);

    const result = session.setSource("@sheet Report\n| B |");

    expect(result.ok).toBe(true);
    expect(initial).toMatchObject({ revision: 0, source: "@sheet Report\n| A |" });
    expect(session.getSnapshot()).toMatchObject({
      revision: 1,
      source: "@sheet Report\n| B |",
      activeSheetName: "Report"
    });
    expect(listener).toHaveBeenCalledOnce();

    unsubscribe();
    session.setActiveSheetName("Report");
    expect(listener).toHaveBeenCalledOnce();
  });

  it("keeps source undo and redo independent and clears visual history on source edits", () => {
    const session = createEditorSession({ source: "@sheet Report\n| A |" });
    const visualResult = session.execute({
      type: "update-cell",
      address: { sheetIndex: 0, rowIndex: 0, colIndex: 0 },
      source: "B",
      mode: "content"
    });

    expect(visualResult.ok).toBe(true);
    expect(session.getSnapshot().histories.visual).toMatchObject({ canUndo: true, undoDepth: 1 });

    session.setSource("@sheet Report\n| BC |");

    expect(session.getSnapshot().histories).toEqual({
      source: { canUndo: true, canRedo: false, undoDepth: 1, redoDepth: 0 },
      visual: { canUndo: false, canRedo: false, undoDepth: 0, redoDepth: 0 }
    });
    expect(session.undo("source")).toBe(true);
    expect(session.getSnapshot().source).toBe("@sheet Report\n|B|");
    expect(session.redo("source")).toBe(true);
    expect(session.getSnapshot().source).toBe("@sheet Report\n| BC |");
  });

  it("clears source history when a visual command changes content", () => {
    const session = createEditorSession({ source: "@sheet Report\n| A |" });
    session.setSource("@sheet Report\n| Typed |");

    session.execute({
      type: "update-cell",
      address: { sheetIndex: 0, rowIndex: 0, colIndex: 0 },
      source: "Visual",
      mode: "content"
    });

    expect(session.getSnapshot().histories.source.canUndo).toBe(false);
    expect(session.getSnapshot().histories.visual.canUndo).toBe(true);
    expect(session.undo("visual")).toBe(true);
    expect(session.getSnapshot().source).toBe("@sheet Report\n| Typed |");
  });

  it("merges source changes only within the same explicit typing group", () => {
    const session = createEditorSession({ source: "| A |" });

    session.setSource("| AB |", { history: "merge", historyGroup: "typing-1" });
    session.setSource("| ABC |", { history: "merge", historyGroup: "typing-1" });
    session.setSource("| ABCD |", { history: "merge", historyGroup: "typing-2" });

    expect(session.getSnapshot().histories.source.undoDepth).toBe(2);
    expect(session.undo("source")).toBe(true);
    expect(session.getSnapshot().source).toBe("| ABC |");
    expect(session.undo("source")).toBe(true);
    expect(session.getSnapshot().source).toBe("| A |");
  });

  it("rejects commands for stale revisions without changing source", () => {
    const session = createEditorSession({ source: "| A |" });
    const revision = session.getSnapshot().revision;
    session.setSource("| B |");

    const result = session.execute(
      {
        type: "update-cell",
        address: { sheetIndex: 0, rowIndex: 0, colIndex: 0 },
        source: "stale",
        mode: "content"
      },
      { expectedRevision: revision }
    );

    expect(result).toMatchObject({
      ok: false,
      reason: "stale-revision",
      document: { source: "| B |" }
    });
  });

  it("rejects stale source writes and enforces the configured history limit", () => {
    const session = createEditorSession({ source: "| A |", historyLimit: 1 });

    const stale = session.setSource("| stale |", { expectedRevision: 4 });
    expect(stale).toMatchObject({
      ok: false,
      reason: "stale-revision",
      snapshot: { source: "| A |" }
    });

    session.setSource("| B |");
    session.setSource("| C |");
    expect(session.undo("source")).toBe(true);
    expect(session.getSnapshot().source).toBe("| B |");
    expect(session.undo("source")).toBe(false);
  });

  it("shares active sheet without changing revision or histories", () => {
    const session = createEditorSession({
      source: "@sheet One\n| A |\n\n@sheet Two\n| B |"
    });

    expect(session.setActiveSheetName("Two")).toBe(true);
    expect(session.getSnapshot()).toMatchObject({
      revision: 0,
      activeSheetName: "Two",
      histories: {
        source: { undoDepth: 0 },
        visual: { undoDepth: 0 }
      }
    });

    session.execute({ type: "remove-sheet", sheetIndex: 1 });
    expect(session.getSnapshot().activeSheetName).toBe("One");
  });

  it("clears both histories when a host replaces the external source", () => {
    const session = createEditorSession({ source: "| A |" });
    session.setSource("| B |");
    session.replaceExternalSource("| External |");

    expect(session.getSnapshot()).toMatchObject({
      source: "| External |",
      histories: {
        source: { canUndo: false, canRedo: false },
        visual: { canUndo: false, canRedo: false }
      }
    });
  });

  it("defaults to compact and enforces the selected layout on later visual edits", () => {
    const session = createEditorSession({
      source: "@sheet Report\n| A | 1 |\n| Longer | 22 |"
    });

    expect(session.getSnapshot().sourceLayout).toBe("compact");
    const formatted = session.format("pretty");
    expect(formatted.ok).toBe(true);
    expect(session.getSnapshot().sourceLayout).toBe("pretty");

    session.execute({
      type: "update-cell",
      address: { sheetIndex: 0, rowIndex: 0, colIndex: 1 },
      source: "100",
      mode: "content"
    });

    expect(session.getSnapshot().source).toBe("@sheet Report\n| A      | 100 |\n| Longer | 22  |");
  });

  it("publishes layout selection without creating a source revision", () => {
    const session = createEditorSession({ source: "| A |" });
    const listener = vi.fn();
    session.subscribe(listener);

    session.setSourceLayout("pretty");
    session.setSourceLayout("pretty");

    expect(session.getSnapshot()).toMatchObject({
      revision: 0,
      sourceLayout: "pretty"
    });
    expect(listener).toHaveBeenCalledOnce();
  });

  it("stores transient table view state without editing source or history", () => {
    const source = "@sheet Sales\n@view Madrid [default] | @where mad | @sort desc |\n| Madrid | 2 |\n| Bilbao | 1 |";
    const session = createEditorSession({ source });
    const initial = session.getSnapshot();

    expect(initial.tableViews.Sales).toEqual({
      enabled: true,
      selectedSavedView: "Madrid",
      columns: [{ filter: "mad" }, { sort: "desc" }]
    });
    expect(
      session.setSheetTableViewState("Sales", {
        enabled: true,
        columns: [{ filter: "bil" }, { sort: "asc" }]
      })
    ).toBe(true);

    expect(session.getSnapshot()).toMatchObject({ revision: 0, source });
    expect(session.getSnapshot().histories).toEqual(initial.histories);
    expect(session.getSnapshot().tableViews.Sales).toEqual({
      enabled: true,
      columns: [{ filter: "bil" }, { sort: "asc" }]
    });
  });

  it("refreshes a selected saved view from source edits and undo", () => {
    const initial = "@sheet Sales\n@view Madrid [default] | @where mad |\n| Madrid |";
    const changed = "@sheet Sales\n@view Madrid [default] | @where bil |\n| Bilbao |";
    const session = createEditorSession({ source: initial });

    session.setSource(changed);
    expect(session.getSnapshot().tableViews.Sales).toEqual({
      enabled: true,
      selectedSavedView: "Madrid",
      columns: [{ filter: "bil" }]
    });

    expect(session.undo("source")).toBe(true);
    expect(session.getSnapshot().tableViews.Sales).toEqual({
      enabled: true,
      selectedSavedView: "Madrid",
      columns: [{ filter: "mad" }]
    });
  });

  it("falls back to the current default when a selected saved view is removed", () => {
    const session = createEditorSession({
      source: "@sheet Sales\n@view Madrid [default] | @where mad |\n@view Bilbao | @where bil |\n| Madrid |"
    });
    session.setSheetTableViewState("Sales", {
      enabled: true,
      selectedSavedView: "Bilbao",
      columns: [{ filter: "bil" }]
    });

    session.setSource("@sheet Sales\n@view Madrid [default] | @where mad |\n| Madrid |");

    expect(session.getSnapshot().tableViews.Sales).toEqual({
      enabled: true,
      selectedSavedView: "Madrid",
      columns: [{ filter: "mad" }]
    });
  });

  it("initializes views for sheets whose names match object prototype properties", () => {
    const session = createEditorSession({ source: "@sheet Sales\n| Madrid |" });
    expect(session.setSource("@sheet Sales\n| Madrid |\n@sheet constructor\n@view All [default] | @sort asc |\n| Bilbao |").ok).toBe(true);
    expect(session.getSnapshot().tableViews["constructor"]).toEqual({
      enabled: true,
      selectedSavedView: "All",
      columns: [{ sort: "asc" }]
    });
  });

  it("preserves ad-hoc table rules across unrelated source edits", () => {
    const session = createEditorSession({ source: "@sheet Sales\n| Madrid |" });
    session.setSheetTableViewState("Sales", { enabled: true, columns: [{ filter: "mad" }] });

    session.setSource("@sheet Sales\n| Madrid | 1 |");

    expect(session.getSnapshot().tableViews.Sales).toEqual({
      enabled: true,
      columns: [{ filter: "mad" }]
    });
  });
});
