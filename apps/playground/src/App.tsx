import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { EditorSession } from "@cello/editor-core";
import { CelloWorkbench, useEditorSession } from "@cello/editor-react";
import type { CelloWorkbenchView } from "@cello/editor-react";
import { ToolbarIcon } from "../../../packages/editor-react/src/workbenchToolbarIcons";
import { CopyButton } from "../../../packages/editor-react/src/workbenchPanes";
import { useClipboardStatus } from "../../../packages/editor-react/src/useClipboardStatus";
import "@cello/editor-react/styles.css";
import logoUrl from "./assets/cello-logo.svg?url";
import { examples, getExample } from "./examples";
import { bylawsUrl, githubUrl } from "./playgroundConfig";
import { loadStoredState, saveStoredState } from "./playgroundState";
import type { StoredState } from "./playgroundState";
import { syntaxExamples } from "./syntaxReference";
import { LandingShowcase } from "./LandingShowcase";

type PlaygroundPage = "home" | "editor";

function getPageFromHash(hash: string): PlaygroundPage {
  return ["#editor", "#playground", "#editor/visual"].includes(hash) ? "editor" : "home";
}

export function App({ session, initialState }: { session: EditorSession; initialState: StoredState }) {
  const snapshot = useEditorSession(session);
  const [page, setPage] = useState(() => getPageFromHash(window.location.hash));
  const [view, setView] = useState<CelloWorkbenchView>(window.location.hash === "#editor/visual" ? "visual" : "split");
  const [selectedExampleId, setSelectedExampleId] = useState(initialState.exampleId);
  const [localFileName, setLocalFileName] = useState<string | null>(null);
  const [syntaxOpen, setSyntaxOpen] = useState(false);
  const [fileError, setFileError] = useState("");
  const { copiedTarget, copyText } = useClipboardStatus();

  useEffect(() => {
    // Local files are intentionally not saved in browser storage.
    if (!localFileName) saveStoredState(window.localStorage, { exampleId: selectedExampleId, source: snapshot.source });
  }, [localFileName, selectedExampleId, snapshot.source]);

  useEffect(() => {
    const handleHashChange = () => {
      setPage(getPageFromHash(window.location.hash));
      if (window.location.hash === "#editor/visual") setView("visual");
    };
    window.addEventListener("hashchange", handleHashChange);
    return () => {
      window.removeEventListener("hashchange", handleHashChange);
    };
  }, []);

  const navigate = (nextPage: PlaygroundPage) => {
    setPage(nextPage);
    window.location.hash = nextPage === "editor" ? "editor" : "";
  };

  const chooseExample = (exampleId: string) => {
    const next = getExample(exampleId);
    setSelectedExampleId(next.id);
    setLocalFileName(null);
    session.replaceExternalSource(next.source);
  };

  const openExamples = () => {
    if (localFileName) {
      const stored = loadStoredState(window.localStorage);
      setSelectedExampleId(stored.exampleId);
      setLocalFileName(null);
      session.replaceExternalSource(stored.source);
    }
    setView("split");
    navigate("editor");
  };

  const openFile = async (file: File) => {
    setFileError("");
    if (!file.name.toLowerCase().endsWith(".cel")) {
      setFileError("Choose a .cel file.");
      return;
    }
    try {
      const source = await file.text();
      setLocalFileName(file.name);
      session.replaceExternalSource(source);
      setView("split");
      navigate("editor");
    } catch {
      setFileError("Could not read the file.");
    }
  };

  return (
    <div className="appShell workbenchApp" data-rust-engine="ready">
      <header className="topbar">
        <div className="brand">
          <button
            type="button"
            className="brandHome"
            aria-label="Cello home"
            onClick={() => {
              navigate("home");
            }}
          >
            <span className="brandLogo" style={{ "--logo-url": `url("${logoUrl}")` } as CSSProperties} />
          </button>
          <p className="landingSubtitle">plain text, lightweight and llm friendly spreadsheets</p>
        </div>
        <nav className="topbarNav" aria-label="Playground navigation">
          {page === "editor" && !localFileName ? (
            <div className="exampleNav">
              <ExampleSelector selectedExampleId={selectedExampleId} onChooseExample={chooseExample} />
              <button
                type="button"
                className="glassButton iconButton"
                aria-label="Reset example"
                title="Reset example"
                onClick={() => {
                  chooseExample(selectedExampleId);
                }}
              >
                <ToolbarIcon name="reset" />
              </button>
            </div>
          ) : (
            <button type="button" className="glassButton iconTextButton topbarNavButton" onClick={openExamples}>
              <ToolbarIcon name="file" />
              <span>Examples</span>
            </button>
          )}
          <button
            type="button"
            className={`glassButton iconTextButton topbarNavButton ${syntaxOpen ? "active" : ""}`}
            onClick={() => {
              setSyntaxOpen((open) => !open);
            }}
            aria-expanded={syntaxOpen}
          >
            <ToolbarIcon name="book" />
            <span>Syntax</span>
          </button>
          <a className="glassButton iconTextButton topbarNavButton" href={bylawsUrl} target="_blank" rel="noreferrer">
            <ToolbarIcon name="external" />
            <span>BYLAWS</span>
          </a>
          <a className="glassButton iconTextButton topbarNavButton" href={githubUrl} target="_blank" rel="noreferrer">
            <ToolbarIcon name="github" />
            <span>GitHub</span>
          </a>
        </nav>
      </header>

      <main className="playgroundMain">
        {page === "home" ? (
          <Landing
            onOpenFile={(file) => void openFile(file)}
            onExamples={openExamples}
            onShowcase={() => {
              chooseExample("regional-plan");
              setView("split");
              navigate("editor");
            }}
            error={fileError}
          />
        ) : (
          <CelloWorkbench
            session={session}
            fileName={localFileName ?? getExample(selectedExampleId).fileName}
            activeView={view}
            onActiveViewChange={setView}
            htmlPreviewProps={{ debounceMs: 400 }}
          />
        )}
        {syntaxOpen && (
          <aside className="syntaxPanel open mobileVisible" aria-label="Syntax reference">
            <SyntaxPanel
              onClose={() => {
                setSyntaxOpen(false);
              }}
              onCopy={(value, label) => void copyText(value, label)}
              copiedTarget={copiedTarget}
            />
          </aside>
        )}
      </main>

      <footer className="siteFooter">
        <span>BYLAWS-first syntax for durable plain text spreadsheets.</span>
        <span>Render live, copy HTML, keep the source reviewable.</span>
        <a href={bylawsUrl} target="_blank" rel="noreferrer">
          Read the BYLAWS
        </a>
      </footer>
    </div>
  );
}

function Landing({ onOpenFile, onExamples, onShowcase, error }: { onOpenFile: (file: File) => void; onExamples: () => void; onShowcase: () => void; error: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  return (
    <section className="playgroundLanding">
      <span className="landingEyebrow">Welcome to</span>
      <h1 className="landingTitle" aria-label="Cello">
        <span className="brandLogo" style={{ "--logo-url": `url("${logoUrl}")` } as CSSProperties} />
      </h1>
      <p>plain text, lightweight and llm friendly spreadsheets</p>
      <div
        className={`fileDrop ${dragging ? "dragging" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => {
          setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          const file = event.dataTransfer.files[0];
          if (file) onOpenFile(file);
        }}
      >
        <ToolbarIcon name="file" />
        <strong>Drop a .cel file</strong>
        <input
          ref={inputRef}
          type="file"
          accept=".cel"
          aria-label="Choose a .cel file"
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) onOpenFile(file);
            event.currentTarget.value = "";
          }}
        />
        <button
          type="button"
          className="glassButton iconTextButton primaryAction"
          onClick={() => {
            inputRef.current?.click();
          }}
        >
          <ToolbarIcon name="folder" />
          <span>Browse files</span>
        </button>
        {error && <p role="alert">{error}</p>}
      </div>
      <p>
        or{" "}
        <button type="button" className="landingExamples" onClick={onExamples}>
          take a look at our examples
        </button>
      </p>
      <LandingShowcase onOpen={onShowcase} />
    </section>
  );
}

function ExampleSelector({ selectedExampleId, onChooseExample }: { selectedExampleId: string; onChooseExample: (id: string) => void }) {
  const [exampleMenuOpen, setExampleMenuOpen] = useState(false);
  const selectedExample = getExample(selectedExampleId);
  const chooseExampleFromMenu = (id: string) => {
    onChooseExample(id);
    setExampleMenuOpen(false);
  };
  return (
    <div
      className="exampleSelect"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setExampleMenuOpen(false);
        }
      }}
    >
      <button
        type="button"
        className={`exampleSelectButton ${exampleMenuOpen ? "open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={exampleMenuOpen}
        aria-label="Choose example"
        onClick={() => {
          setExampleMenuOpen((open) => !open);
        }}
      >
        <span>{selectedExample.name}</span>
        <ToolbarIcon name="chevron" />
      </button>
      {exampleMenuOpen && (
        <div className="exampleMenu" role="listbox" aria-label="Choose example">
          {examples.map((example) => (
            <button
              key={example.id}
              type="button"
              role="option"
              aria-selected={selectedExampleId === example.id}
              className={selectedExampleId === example.id ? "selected" : ""}
              onClick={() => {
                chooseExampleFromMenu(example.id);
              }}
            >
              <span>{example.name}</span>
              <small>{example.fileName}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SyntaxPanel({ onClose, onCopy, copiedTarget }: { onClose: () => void; onCopy: (value: string, label: string) => void; copiedTarget: string }) {
  return (
    <div className="syntaxContent">
      <div className="syntaxHeader">
        <div>
          <span>BYLAWS reference</span>
          <h2>Syntax sheet</h2>
          <p>Small patterns for authoring readable `.cel` files. The full rules live in the BYLAWS.</p>
        </div>
        <div className="syntaxHeaderActions">
          <a className="glassButton iconTextButton bylawsButton" href={bylawsUrl} target="_blank" rel="noreferrer" aria-label="Open BYLAWS.md" title="Open BYLAWS.md">
            <span>BYLAWS</span>
            <ToolbarIcon name="external" />
          </a>
          <button type="button" className="glassButton iconButton" aria-label="Close syntax" title="Close syntax" onClick={onClose}>
            <ToolbarIcon name="x" />
          </button>
        </div>
      </div>
      {syntaxExamples.map((example) => (
        <SyntaxBlock key={example.title} {...example} onCopy={onCopy} copiedTarget={copiedTarget} />
      ))}
    </div>
  );
}

function SyntaxBlock({ title, code, onCopy, copiedTarget }: { title: string; code: string; onCopy: (value: string, label: string) => void; copiedTarget: string }) {
  const label = `Syntax: ${title}`;
  return (
    <section className="syntaxBlock">
      <div className="syntaxBlockHeader">
        <h3>{title}</h3>
        <CopyButton
          label={label}
          copiedTarget={copiedTarget}
          onCopy={() => {
            onCopy(code, label);
          }}
        />
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </section>
  );
}
