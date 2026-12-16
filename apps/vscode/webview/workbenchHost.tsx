import type { Root } from "react-dom/client";
import type { createEditorRuntime } from "../../../packages/editor-core/src/native-runtime.js";
import { CelloWorkbench } from "../../../packages/editor-react/src/index.js";
import type { CelloWorkbenchView } from "../../../packages/editor-react/src/index.js";
import type { EditorSession } from "../../../packages/editor-core/src/session-model.js";
import { sameInputs } from "../src/workbenchProtocol.js";
import type { ClientMessage, DocumentSnapshot, ExternalInput } from "../src/workbenchProtocol.js";
import { DocumentSync } from "./documentSync.js";

type Runtime = Awaited<ReturnType<typeof createEditorRuntime>>;

export class WorkbenchHost {
  private readonly sync: DocumentSync;
  private session: EditorSession;
  private release: () => void;
  private unsubscribe: () => void;
  private inputs: ExternalInput[];
  private view: CelloWorkbenchView = "visual";
  private updating = false;

  constructor(
    private readonly runtime: Runtime,
    initial: DocumentSnapshot,
    private readonly root: Root,
    private readonly send: (message: ClientMessage) => void
  ) {
    this.sync = new DocumentSync(initial, (message) => {
      this.send(message);
    });
    this.inputs = initial.inputs;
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
    this.updating = true;
    try {
      if (!sameInputs(this.inputs, snapshot.inputs)) {
        const next = this.createSession(snapshot, source);
        this.dispose();
        this.session = next.session;
        this.release = next.dispose;
        this.unsubscribe = this.listen();
        this.inputs = snapshot.inputs;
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
    this.root.render(
      <div className="workbenchHost">
        {this.sync.conflict && (
          <div className="workbenchConflict" role="alert">
            The document changed before your edit was accepted. Your draft is still here. Copy or export it before reloading.
            <button
              type="button"
              onClick={() => {
                this.reload();
              }}
            >
              Discard draft and reload
            </button>
          </div>
        )}
        <CelloWorkbench
          session={this.session}
          fileName={this.sync.snapshot.fileName}
          activeView={this.view}
          onExport={(format, content) => {
            this.send({ type: "export", format, content });
          }}
          onActiveViewChange={(view) => {
            this.view = view;
            this.render();
          }}
        />
      </div>
    );
  }
}
