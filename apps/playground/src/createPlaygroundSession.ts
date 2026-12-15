import { createNativeSession } from "../../../packages/editor-core/src/native-session.js";
import type { EditorSession } from "@cello/editor-core";
import type { RustCommandBackend } from "./rustFormatter";
import type { StoredState } from "./playgroundState";

/** Create the sole session after the canonical engine has loaded, outside
 * React's strict-mode render lifecycle. */
export function createPlaygroundSession(backend: RustCommandBackend, initialState: StoredState): EditorSession {
  return createNativeSession(
    {
      source: initialState.source,
      readExternalSource(path) {
        throw new Error(`External file sources are not available in the browser playground: ${path}`);
      }
    },
    { ...observeCommands(backend), ...observeQueries(backend), ...observeLifecycle(backend) }
  );
}

function observeCommands(backend: RustCommandBackend) {
  return {
      tryVerifiedScalar: (...args: Parameters<RustCommandBackend["tryVerifiedScalar"]>) => {
        const source = backend.tryVerifiedScalar(...args);
        if (source !== undefined) window.dispatchEvent(new Event("cello:rust-verified-scalar"));
        return source;
      },
      tryCommand: (...args: Parameters<RustCommandBackend["tryCommand"]>) => backend.tryCommand(...args),
      commandFailure: () => backend.commandFailure(),
      tryFormat: (...args: Parameters<RustCommandBackend["tryFormat"]>) => {
        const source = backend.tryFormat(...args);
        if (source !== undefined) window.dispatchEvent(new Event("cello:rust-format"));
        return source;
      },
      tryDescribe: (source: string, retainInputs?: boolean) => {
        const retained = backend.tryDescribe(source, retainInputs);
        if (!retained) return undefined;
        window.dispatchEvent(new Event("cello:rust-summary"));
        return {
          ...retained,
          materializeWorkbook: () => {
            const workbook = retained.materializeWorkbook();
            window.dispatchEvent(new Event("cello:rust-visual-projection"));
            return workbook;
          },
          materialize: () => {
            const parsed = retained.materialize();
            window.dispatchEvent(new Event("cello:rust-parse"));
            return parsed;
          }
        };
      },
  };
}

function observeQueries(backend: RustCommandBackend) {
  return {
      tryParse: (source: string) => {
        const parsed = backend.tryParse(source);
        if (parsed) window.dispatchEvent(new Event("cello:rust-parse"));
        return parsed;
      },
      tryCalculation: (source: string) => {
        const input = backend.tryCalculation(source);
        if (input) window.dispatchEvent(new Event("cello:rust-calculation"));
        return input;
      },
      tryProject: (...args: Parameters<RustCommandBackend["tryProject"]>) => {
        const projection = backend.tryProject(...args);
        if (projection) window.dispatchEvent(new Event("cello:rust-projection"));
        return projection;
      },
      tryRender: (...args: Parameters<RustCommandBackend["tryRender"]>) => {
        const html = backend.tryRender(...args);
        if (html !== undefined) window.dispatchEvent(new Event("cello:rust-render"));
        return html;
      },
  };
}

function observeLifecycle(backend: RustCommandBackend) {
  return {
      filterValid: (source: string) => backend.filterValid(source),
      createHistory: (limit: number) => {
        const history = backend.createHistory(limit);
        if (history) window.dispatchEvent(new Event("cello:rust-history"));
        return history;
      },
      dispose: () => {
        backend.dispose();
      },
      onAccepted: () => {
        window.dispatchEvent(new Event("cello:rust-command"));
      }
  };
}
