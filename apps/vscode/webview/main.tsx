import { createRoot } from "react-dom/client";
import { createEditorRuntime } from "../../../packages/editor-core/src/native-runtime.js";
import { hydrateSnapshot } from "../src/workbenchProtocol.js";
import type { ClientMessage, DocumentSnapshot } from "../src/workbenchProtocol.js";
import { WorkbenchHost } from "./workbenchHost.js";
import "../../../packages/editor-react/src/styles.css";
import "./workbench.css";

declare function acquireVsCodeApi(): { postMessage(message: ClientMessage): void };

const api = acquireVsCodeApi();
const element = document.getElementById("root");
if (!element) throw new Error("Missing Cello Workbench root.");
const root = createRoot(element);
root.render(<p role="status">Loading Cello…</p>);

async function start(wasmUrl: string) {
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error("Could not load the Cello engine.");
  const runtime = await createEditorRuntime(await response.arrayBuffer());
  let controller: WorkbenchHost | undefined;
  let previous: (DocumentSnapshot & { inputsVersion: number }) | undefined;
  window.addEventListener("message", (event: MessageEvent<unknown>) => {
    const next = hydrateSnapshot(event.data, previous);
    if (!next || (previous && next.version < previous.version)) return;
    previous = next;
    if (controller) controller.receive(next);
    else
      controller = new WorkbenchHost(runtime, next, root, (message) => {
        api.postMessage(message.type === "edit" && previous ? { ...message, inputsVersion: previous.inputsVersion } : message);
      });
  });
  window.addEventListener("pagehide", () => {
    controller?.dispose();
  });
  window.addEventListener(
    "keydown",
    (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" && controller) {
        event.preventDefault();
        event.stopPropagation();
        controller.save();
      }
    },
    true
  );
  api.postMessage({ type: "ready" });
}

void start(element.dataset.wasm ?? "").catch((error: unknown) => {
  root.render(<p role="alert">{error instanceof Error ? error.message : String(error)}</p>);
});
