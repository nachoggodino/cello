import { describe, expect, it } from "vitest";
import { EDITOR_COMMAND_SCHEMA_VERSION, createPersistedEditorCommand, parsePersistedEditorCommand } from "../../../packages/editor-core/src/index.js";

describe("persisted editor commands", () => {
  it("roundtrips the current stable schema", () => {
    const envelope = createPersistedEditorCommand({
      type: "update-cell",
      address: { sheetIndex: 0, rowIndex: 1, colIndex: 2 },
      source: "42",
      mode: "content"
    });

    expect(envelope.schemaVersion).toBe(EDITOR_COMMAND_SCHEMA_VERSION);
    expect(parsePersistedEditorCommand(JSON.parse(JSON.stringify(envelope)))).toEqual({
      ok: true,
      value: envelope
    });
  });

  it("accepts nested atomic batches", () => {
    const result = parsePersistedEditorCommand({
      schemaVersion: 1,
      command: {
        type: "batch",
        commands: [{ type: "add-sheet" }, { type: "rename-sheet", sheetIndex: 0, name: "Report" }]
      }
    });

    expect(result.ok).toBe(true);
  });

  it("roundtrips optional fields and named view column rules", () => {
    const envelope = createPersistedEditorCommand({
      type: "batch",
      commands: [
        { type: "set-sheet-columns", sheetIndex: 0 },
        { type: "update-default", sheetIndex: 0, colIndex: 1, source: "pending" },
        { type: "save-view", sheetIndex: 0, name: "Open", columns: [{}, { filter: "=open", sort: "asc" }] }
      ]
    });
    expect(parsePersistedEditorCommand(JSON.parse(JSON.stringify(envelope)))).toEqual({ ok: true, value: envelope });
  });

  it("rejects cyclic batches instead of recursing indefinitely", () => {
    const batch: { type: "batch"; commands: unknown[] } = { type: "batch", commands: [] };
    batch.commands.push(batch);
    expect(parsePersistedEditorCommand({ schemaVersion: 1, command: batch })).toMatchObject({ ok: false, error: { code: "invalid-command" } });
  });

  it("rejects unsupported schema versions clearly", () => {
    expect(parsePersistedEditorCommand({ schemaVersion: 2, command: { type: "add-sheet" } })).toEqual({
      ok: false,
      error: {
        code: "unsupported-version",
        message: "Unsupported editor command schema version: 2."
      }
    });
  });

  it.each([
    [{ command: { type: "add-sheet" } }, "invalid-envelope"],
    [{ schemaVersion: 1, command: { type: "unknown" } }, "invalid-command"],
    [{ schemaVersion: 1, command: { type: "update-cell", address: null, source: "x", mode: "content" } }, "invalid-command"],
    [{ schemaVersion: 1, command: { type: "batch", commands: [] } }, "invalid-command"],
    [{ schemaVersion: 1, command: { type: "add-sheet", extra: true } }, "invalid-command"],
    [{ schemaVersion: 1, command: { type: "save-view", sheetIndex: 0, name: "Open", columns: [{ sort: "sideways" }] } }, "invalid-command"],
    [{ schemaVersion: 1, command: { type: "fill-range", source: "x", range: { sheetIndex: 0, startRow: 2, endRow: 1, startCol: 0, endCol: 0 } } }, "invalid-command"]
  ])("rejects malformed input %#", (input, code) => {
    const result = parsePersistedEditorCommand(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(code);
  });
});
