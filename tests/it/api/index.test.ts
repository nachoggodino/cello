import { describe, expect, it } from "vitest";
import * as cello from "../../../packages/core/src/runtime.js";
import * as editorCore from "../../../packages/editor-core/src/public.js";
import { runtime } from "../../native-core.js";
import * as editorReact from "../../../packages/editor-react/src/index.js";

describe("public API", () => {
  it("matches the exact supported runtime export contract", () => {
    expect(Object.keys(cello).sort()).toEqual(["DIAGNOSTIC_CODES", "createCelloRuntime"]);
    expect(Object.keys(editorCore).sort()).toEqual([
      "EDITOR_COMMAND_SCHEMA_VERSION",
      "createEditorRuntime",
      "createPersistedEditorCommand",
      "parsePersistedEditorCommand"
    ]);
    expect(Object.keys(editorReact).sort()).toEqual(["CelloHtmlPreview", "CelloSourceEditor", "CelloVisualEditor", "CelloWorkbench", "useEditorSession"]);
  });

  it("exports core functions", () => {
    expect(typeof runtime.parse).toBe("function");
    expect(typeof runtime.parseDocument).toBe("function");
    expect(typeof runtime.evaluate).toBe("function");
    expect(typeof runtime.formatSource).toBe("function");
    expect(typeof runtime.render).toBe("function");
    expect(typeof runtime.validate).toBe("function");
    expect("format" in cello).toBe(false);
    expect("serialize" in cello).toBe(false);
  });

  it("validates cello text", async () => {
    await expect(runtime.validate("@sheet S\n| A |")).resolves.toEqual({
      valid: true,
      diagnostics: []
    });
  });
});
