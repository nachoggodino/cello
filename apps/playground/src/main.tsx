import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createPlaygroundSession } from "./createPlaygroundSession";
import { linkedExample } from "./examples";
import { loadStoredState } from "./playgroundState";
import "./styles.css";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("The playground root element is missing.");
}

const root = createRoot(rootElement);
root.render(<p role="status">Loading Cello…</p>);

async function bootstrap() {
  const { loadRustCommandBackend } = await import("./rustFormatter");
  const backend = await loadRustCommandBackend();
  try {
    const example = linkedExample(window.location.hash);
    const initialState = example ? { exampleId: example.id, source: example.source } : loadStoredState(window.localStorage);
    const session = createPlaygroundSession(backend, initialState);
    root.render(
      <StrictMode>
        <App session={session} initialState={initialState} />
      </StrictMode>
    );
    window.addEventListener("pagehide", (event) => {
      if (!event.persisted) backend.dispose();
    });
  } catch (error) {
    backend.dispose();
    throw error;
  }
}
void bootstrap().catch(() => {
  root.render(<p role="alert">Could not initialize the Cello engine. Reload the page to try again.</p>);
});
