import { createRoot } from "react-dom/client";
import { createEditorRuntime } from "../../../packages/editor-core/src/native-runtime.js";
import { CelloWorkbench } from "../../../packages/editor-react/src/index.js";
import type { CelloWorkbenchView } from "../../../packages/editor-react/src/index.js";
import type { EditorSession } from "../../../packages/editor-core/src/session-model.js";
import type { ClientMessage, DocumentSnapshot } from "../src/workbenchProtocol.js";
import { DocumentSync } from "./documentSync.js";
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
  window.addEventListener("message", (event: MessageEvent<DocumentSnapshot>) => {
    if (!event.data || event.data.type !== "snapshot") return;
    if (controller) controller.receive(event.data);
    else controller = new WorkbenchHost(runtime, event.data);
  });
  window.addEventListener("pagehide", () => controller?.dispose());
  window.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" && controller) {
      event.preventDefault();
      event.stopPropagation();
      controller.save();
    }
  }, true);
  api.postMessage({ type: "ready" });
}

type Runtime = Awaited<ReturnType<typeof createEditorRuntime>>;

class WorkbenchHost {
  private readonly sync: DocumentSync;
  private session: EditorSession;
  private release: () => void;
  private unsubscribe: () => void;
  private inputKey: string;
  private view: CelloWorkbenchView = "visual";
  private updating = false;

  constructor(private readonly runtime: Runtime, initial: DocumentSnapshot) {
    this.sync = new DocumentSync(initial, (message) => {
      api.postMessage(message);
    });
    this.inputKey = JSON.stringify(initial.inputs);
    const state = this.createSession(initial, initial.source);
    this.session = state.session;
    this.release = state.dispose;
    this.unsubscribe = this.listen();
    this.render();
  }

  receive(next: DocumentSnapshot): void {
    const local = this.session.getSnapshot().source;
    const result = this.sync.receive(next, local);
    if (result === "conflict") {
      this.render();
      return;
    }
    if (this.sync.snapshot !== next) return;
    const source = result === "replace" ? next.source : local;
    this.updateSession(next, source);
    this.sync.flush(this.session.getSnapshot().source);
    this.render();
  }

  save(): void {
    this.sync.requestSave(this.session.getSnapshot().source);
  }

  dispose(): void {
    this.unsubscribe();
    this.release();
  }

  private createSession(snapshot: DocumentSnapshot, source: string) {
    const inputs = new Map(snapshot.inputs.map((input) => [input.path, input]));
    return this.runtime.createEditorSession({
      source,
      readExternalSource(path) {
        const input = inputs.get(path);
        if (input?.text !== undefined) return input.text;
        throw new Error(input?.error ?? `External source is not available: ${path}`);
      }
    });
  }

  private listen(): () => void {
    return this.session.subscribe(() => {
      if (!this.updating) this.sync.flush(this.session.getSnapshot().source);
    });
  }

  private updateSession(snapshot: DocumentSnapshot, source: string): void {
    const key = JSON.stringify(snapshot.inputs);
    this.updating = true;
    try {
      if (key !== this.inputKey) {
        const next = this.createSession(snapshot, source);
        this.dispose();
        this.session = next.session;
        this.release = next.dispose;
        this.unsubscribe = this.listen();
        this.inputKey = key;
      } else {
        this.session.replaceExternalSource(source);
      }
    } finally {
      this.updating = false;
    }
  }

  private reload(): void {
    const snapshot = this.sync.reload();
    this.updateSession(snapshot, snapshot.source);
    this.render();
  }

  private render(): void {
    root.render(
      <div className="workbenchHost">
        {this.sync.conflict && (
          <div className="workbenchConflict" role="alert">
            The document changed before your edit was accepted. Your draft is still here. Copy or export it before reloading.
            <button type="button" onClick={() => { this.reload(); }}>Discard draft and reload</button>
          </div>
        )}
        <CelloWorkbench session={this.session} fileName={this.sync.snapshot.fileName} activeView={this.view} onExport={(format, content) => {
          api.postMessage({ type: "export", format, content });
        }} onActiveViewChange={(view) => {
          this.view = view;
          this.render();
        }} />
      </div>
    );
  }
}

void start(element.dataset.wasm ?? "").catch((error: unknown) => {
  root.render(<p role="alert">{error instanceof Error ? error.message : String(error)}</p>);
});
