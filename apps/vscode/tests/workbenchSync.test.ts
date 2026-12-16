import { describe, expect, it, vi } from "vitest";
import { DocumentSync } from "../webview/documentSync.js";
import { hydrateSnapshot, isDocumentSnapshot, minimalTextEdit, normalizeSource, parseClientMessage } from "../src/workbenchProtocol.js";
import type { DocumentSnapshot } from "../src/workbenchProtocol.js";

function snapshot(source: string, version: number, extra: Partial<DocumentSnapshot> = {}): DocumentSnapshot {
  return { type: "snapshot", source, version, fileName: "report.cel", inputs: [], ...extra };
}

describe("workbench document synchronization", () => {
  it("serializes edits and saves only the latest accepted source", () => {
    const send = vi.fn();
    const bridge = new DocumentSync(snapshot("A", 1), send);
    bridge.flush("AB");
    bridge.flush("ABC");
    bridge.requestSave("ABC");
    expect(send.mock.calls).toEqual([[{ type: "edit", version: 1, source: "AB", requestId: 1 }]]);
    expect(bridge.receive(snapshot("AB", 2, { requestId: 1 }), "ABC")).toBe("unchanged");
    bridge.flush("ABC");
    expect(send).toHaveBeenLastCalledWith({ type: "edit", version: 2, source: "ABC", requestId: 2 });
    expect(bridge.receive(snapshot("ABC", 3, { requestId: 2 }), "ABC")).toBe("unchanged");
    bridge.flush("ABC");
    expect(send).toHaveBeenLastCalledWith({ type: "save", version: 3 });
  });

  it("accepts native edits, undo and redo when no draft is pending", () => {
    const send = vi.fn();
    const bridge = new DocumentSync(snapshot("A", 1), send);
    expect(bridge.receive(snapshot("B", 2), "A")).toBe("replace");
    expect(bridge.receive(snapshot("A", 3), "B")).toBe("replace");
    expect(bridge.receive(snapshot("B", 4), "A")).toBe("replace");
    expect(bridge.receive(snapshot("old", 2), "B")).toBe("unchanged");
    expect(bridge.snapshot.source).toBe("B");
    expect(send).not.toHaveBeenCalled();
  });

  it("preserves a conflicting draft instead of overwriting native text", () => {
    const send = vi.fn();
    const bridge = new DocumentSync(snapshot("A", 1), send);
    bridge.flush("Draft");
    expect(bridge.receive(snapshot("Native", 2, { requestId: 1, rejected: true }), "Draft")).toBe("conflict");
    expect(bridge.conflict).toBe(true);
    bridge.requestSave("Draft");
    bridge.flush("More draft");
    expect(send).toHaveBeenCalledTimes(1);
    expect(bridge.receive(snapshot("New native", 3), "More draft")).toBe("conflict");
    expect(bridge.reload().source).toBe("New native");
    expect(bridge.conflict).toBe(false);
    bridge.flush("Fresh edit");
    expect(send).toHaveBeenLastCalledWith({ type: "edit", source: "Fresh edit", version: 3, requestId: 2 });
  });

  it("rejects unsolicited revisions while an edit is pending", () => {
    const bridge = new DocumentSync(snapshot("A", 1), vi.fn());
    bridge.flush("B");
    expect(bridge.receive(snapshot("A", 1), "B")).toBe("unchanged");
    expect(bridge.receive(snapshot("C", 2), "B")).toBe("conflict");
    expect(bridge.receive(snapshot("B", 3, { requestId: 1 }), "B")).toBe("conflict");
  });
});

describe("workbench host protocol", () => {
  it("accepts only well-formed document snapshots", () => {
    expect(isDocumentSnapshot(snapshot("A", 1))).toBe(true);
    expect(isDocumentSnapshot(snapshot("A", 1, { inputs: [{ path: "data.csv", text: "A" }] }))).toBe(true);
    expect(isDocumentSnapshot({ type: "snapshot" })).toBe(false);
    expect(isDocumentSnapshot({ ...snapshot("A", 1), inputs: [{ path: 0 }] })).toBe(false);
    expect(isDocumentSnapshot({ ...snapshot("A", 1), rejected: "yes" })).toBe(false);
    expect(isDocumentSnapshot(null)).toBe(false);
  });

  it("reuses external inputs only for the exact advertised version", () => {
    const inputs = [{ path: "data.csv", text: "A" }];
    const first = hydrateSnapshot({ ...snapshot("A", 1, { inputs }), inputsVersion: 1 });
    expect(first?.inputs).toEqual(inputs);
    const delta = { type: "snapshot", source: "B", version: 2, fileName: "report.cel", requestId: 1, inputsVersion: 1 };
    expect(hydrateSnapshot(delta, first)?.inputs).toBe(first?.inputs);
    expect(hydrateSnapshot({ ...delta, inputsVersion: 2 }, first)).toBeUndefined();
    expect(hydrateSnapshot({ ...delta, inputsVersion: 2, inputs: [] }, first)?.inputs).toEqual([]);
  });

  it("validates requests and rejects unknown messages", () => {
    expect(parseClientMessage({ type: "ready" })).toEqual({ type: "ready" });
    expect(parseClientMessage({ type: "edit", version: 3, source: "A", requestId: 1 })).toEqual({ type: "edit", version: 3, source: "A", requestId: 1 });
    expect(parseClientMessage({ type: "save", version: 3 })).toEqual({ type: "save", version: 3 });
    expect(parseClientMessage({ type: "export", format: "html", content: "<p>A</p>" })).toEqual({ type: "export", format: "html", content: "<p>A</p>" });
    for (const invalid of [
      null,
      {},
      { type: "edit", version: -1, source: "A", requestId: 0 },
      { type: "edit", version: 2, source: 0, requestId: 1 },
      { type: "export", format: "exe", content: "x" },
      { type: "save", version: 0.5 },
      { type: "execute", command: "workbench.action.files.save" }
    ]) {
      expect(parseClientMessage(invalid)).toBeUndefined();
    }
  });

  it("emits minimal replacements without splitting surrogate pairs or CRLF", () => {
    for (const [before, after] of [
      ["@sheet A\r\n| 1 |\r\n", "@sheet A\r\n| 2 |\r\n"],
      ["A😀B", "A😁B"],
      ["A\r\nB", "A\nB"],
      ["ABC", "AB"],
      ["AB", "ABC"],
      ["", "A"],
      ["A", ""]
    ]) {
      const edit = minimalTextEdit(before!, after!);
      expect(before!.slice(0, edit.start) + edit.text + before!.slice(edit.end)).toBe(after);
      expect(edit.text).not.toMatch(/^[\udc00-\udfff]|[\ud800-\udbff]$/u);
    }
    expect(minimalTextEdit("| A |", "| B |")).toEqual({ start: 2, end: 3, text: "B" });
    expect(normalizeSource("A\r\nB\rC")).toBe("A\nB\nC");
  });
});
