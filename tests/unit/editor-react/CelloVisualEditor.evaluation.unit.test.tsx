// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CelloVisualEditor } from "@cello/editor-react";
import { createEditorRuntime } from "../../../packages/editor-core/src/native-runtime.js";
import { readFileSync } from "node:fs";
const runtime = await createEditorRuntime(readFileSync("dist/core/src/cello-core.wasm"));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = undefined;
  }
  document.body.replaceChildren();
});

describe("CelloVisualEditor evaluation failures", () => {
  it("keeps the editor shell available when computed value loading fails", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    const { session, dispose } = runtime.createEditorSession({ source: "@sheet Report\n| =1+1 |" });
    vi.spyOn(session, "getSemanticEvaluation").mockReturnValue(Promise.reject(new Error("Evaluation failed")));
    act(() => {
      root?.render(<CelloVisualEditor session={session} />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(document.querySelector("main.celloVisualEditorShell")).toBeTruthy();
    expect(document.querySelector("[aria-label='Visual spreadsheet editor']")).toBeTruthy();
    dispose();
  });
});
