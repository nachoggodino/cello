import { EditorSessionStore } from "./session-store.js";
import type { CreateEditorSessionOptions, EditorSession } from "./session-model.js";
import type { RustCommandBackend } from "./rust-backend.js";

export function createNativeSession(options: CreateEditorSessionOptions, backend: RustCommandBackend & { onAccepted?(): void }): EditorSession {
  return new EditorSessionStore(options, backend);
}
