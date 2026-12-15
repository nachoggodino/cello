import { createWasmHost } from "../../core/src/wasm/host.js";
import { createRustCommandBackend } from "./rust-backend.js";
import { createNativeSession } from "./native-session.js";
import type { CreateEditorSessionOptions } from "./session-model.js";

/** An editor host owns its native runtime and explicitly disposes each session. */
export async function createEditorRuntime(bytes: BufferSource) {
  const host = await createWasmHost(bytes);
  return {
    createEditorSession(options: CreateEditorSessionOptions) {
      const backend = createRustCommandBackend(host, {
        ...(options.strict === undefined ? {} : { strict: options.strict }),
        ...(options.anonymousSheetName === undefined ? {} : { anonymousSheetName: options.anonymousSheetName }),
        ...(options.baseDir === undefined ? {} : { baseDir: options.baseDir }),
        ...(options.readExternalSource === undefined ? {} : { readExternalSource: options.readExternalSource })
      });
      try {
        const session = createNativeSession(options, backend);
        return {
          session,
          dispose: () => {
            backend.dispose();
          }
        };
      } catch (error) {
        backend.dispose();
        throw error;
      }
    }
  };
}
