import { workbookExtension } from "../../../packages/core/src/shared/workbookFile.js";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { EditorSession } from "@cello/editor-core";
import { CelloWorkbench, useEditorSession } from "@cello/editor-react";
import type { CelloWorkbenchView } from "@cello/editor-react";
import { ToolbarIcon, CopyButton, useClipboardStatus } from "../../../packages/editor-react/src/host.js";
import "@cello/editor-react/styles.css";
import logoUrl from "./assets/cello-logo.svg?url";
import { examples, getExample, linkedExample } from "./examples";
import { bylawsUrl, githubUrl, syntaxUrl } from "./playgroundConfig";
import { loadStoredState, saveStoredState } from "./playgroundState";
import type { StoredState } from "./playgroundState";
import { syntaxExamples } from "./syntaxReference";
import { LandingShowcase } from "./LandingShowcase";
import { InfrastructureDemo, InstallLinks } from "./InfrastructureDemo";

type PlaygroundPage = "home" | "editor";

function getPageFromHash(hash: string): PlaygroundPage {
  return linkedExample(hash) || ["#editor", "#playground", "#editor/visual"].includes(hash) ? "editor" : "home";
}

export function App({ session, initialState }: { session: EditorSession; initialState: StoredState }) {
  const snapshot = useEditorSession(session);
  const [page, setPage] = useState(() => getPageFromHash(window.location.hash));
  const [view, setView] = useState<CelloWorkbenchView>(window.location.hash === "#editor/visual" ? "visual" : "split");
  const [selectedExampleId, setSelectedExampleId] = useState(initialState.exampleId);
  const [localFileName, setLocalFileName] = useState<string | null>(null);
  const [syntaxOpen, setSyntaxOpen] = useState(false);
  const syntaxButtonRef = useRef<HTMLButtonElement>(null);
  const [fileError, setFileError] = useState("");
  const { copiedTarget, copyText } = useClipboardStatus();

  useEffect(() => {
    // Local files are intentionally not saved in browser storage.
    if (localFileName) return;
    // Visiting a shared example must not overwrite an existing draft. Once edited,
    // a reload should resume the draft instead of reopening the pristine example.
    const linked = linkedExample(window.location.hash);
    if (linked) {
      if (linked.id !== selectedExampleId || linked.source === snapshot.source) return;
      window.history.replaceState(null, "", "#editor");
    }
    saveStoredState(window.localStorage, { exampleId: selectedExampleId, source: snapshot.source });
  }, [localFileName, selectedExampleId, snapshot.source]);

  useEffect(() => {
    const handleHashChange = () => {
      const example = linkedExample(window.location.hash);
      if (example) {
        setSelectedExampleId(example.id);
        setLocalFileName(null);
        session.replaceExternalSource(example.source);
        setView("split");
      }
      setPage(getPageFromHash(window.location.hash));
      setSyntaxOpen(false);
      if (window.location.hash === "#editor/visual") setView("visual");
    };
    window.addEventListener("hashchange", handleHashChange);
    return () => {
      window.removeEventListener("hashchange", handleHashChange);
    };
  }, [session]);

  const navigate = (nextPage: PlaygroundPage) => {
    setPage(nextPage);
    setSyntaxOpen(false);
    window.location.hash = nextPage === "editor" ? "editor" : "";
  };

  const chooseExample = (exampleId: string) => {
    const next = getExample(exampleId);
    setSyntaxOpen(false);
    window.history.replaceState(null, "", `#example/${next.id}`);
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
    if (!workbookExtension(file.name)) {
      setFileError("Choose a .cel or .cello file.");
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
          <ThemeSwitch />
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
            ref={syntaxButtonRef}
            className={`glassButton iconTextButton topbarNavButton ${syntaxOpen ? "active" : ""}`}
            onClick={() => {
              setSyntaxOpen((open) => !open);
            }}
            aria-expanded={syntaxOpen}
            aria-controls="syntax-reference"
          >
            <ToolbarIcon name="book" />
            <span>Syntax</span>
          </button>
          {(
            [
              { label: "BYLAWS", href: bylawsUrl, icon: "external" },
              { label: "GitHub", href: githubUrl, icon: "github" }
            ] as const
          ).map(({ label, href, icon }) => (
            <a
              key={label}
              className="glassButton iconTextButton topbarNavButton"
              href={href}
              target="_blank"
              rel="noreferrer"
              onClick={() => {
                setSyntaxOpen(false);
              }}
            >
              <ToolbarIcon name={icon} />
              <span>{label}</span>
            </a>
          ))}
        </nav>
      </header>

      <main className={`playgroundMain${syntaxOpen ? " syntaxOpen" : ""}`}>
        {page === "home" ? (
          <Landing onOpenFile={(file) => void openFile(file)} error={fileError} />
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
          <aside id="syntax-reference" className="syntaxPanel" aria-label="Syntax reference">
            <SyntaxPanel
              onClose={() => {
                setSyntaxOpen(false);
                syntaxButtonRef.current?.focus();
              }}
              onCopy={(value, label) => void copyText(value, label)}
              copiedTarget={copiedTarget}
            />
          </aside>
        )}
      </main>

      <SiteFooter />
    </div>
  );
}

function SiteFooter() {
  return (
    <footer className="siteFooter">
      <span>Plain-text spreadsheets with formulas.</span>
      <span>Render live, copy HTML, keep the source reviewable.</span>
      <a href={bylawsUrl} target="_blank" rel="noreferrer">
        Read the BYLAWS
      </a>
    </footer>
  );
}

function Landing({ onOpenFile, error }: { onOpenFile: (file: File) => void; error: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  return (
    <section
      className={`playgroundLanding${dragging ? " dragging" : ""}`}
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
      <div className="landingHero">
        <h1 className="landingTitle">
          Markdown for <span>spreadsheets.</span>
        </h1>
        <p>Write spreadsheets as plain text. Review changes in Git. Edit visually. Share anywhere.</p>
        <div className="landingActions">
          <a className="glassButton iconTextButton primaryAction" href="#example/infrastructure">
            Try an example <span aria-hidden="true">→</span>
          </a>
          <button type="button" className="glassButton iconTextButton" onClick={() => inputRef.current?.click()}>
            <ToolbarIcon name="folder" /> Open a file
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".cel,.cello"
            aria-label="Choose a .cel or .cello file"
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) onOpenFile(file);
              event.currentTarget.value = "";
            }}
          />
        </div>
        <p className="localNotice">Drop a .cel or .cello file anywhere here. Files stay in your browser and are never uploaded.</p>
        {error && <p role="alert">{error}</p>}
      </div>
      <InfrastructureDemo />
      <InstallLinks />
      <LandingShowcase />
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
        <span>{selectedExample.fileName}</span>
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
              <span>{example.fileName}</span>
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
        <h2>Syntax</h2>
        <div className="syntaxHeaderActions">
          <a className="glassButton iconTextButton bylawsButton" href={syntaxUrl} target="_blank" rel="noreferrer" aria-label="Open syntax guide" title="Open syntax guide">
            <span>Guide</span>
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

function SyntaxBlock({
  title,
  description,
  code,
  onCopy,
  copiedTarget
}: {
  title: string;
  description: string;
  code: string;
  onCopy: (value: string, label: string) => void;
  copiedTarget: string;
}) {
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
      <p>{description}</p>
      <pre>
        <code>{code}</code>
      </pre>
    </section>
  );
}

function ThemeSwitch() {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === "dark");
  function toggle() {
    const theme = dark ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    setDark(!dark);
    try {
      localStorage.setItem("cello.theme", theme);
    } catch {
      /* The current tab still has a working theme. */
    }
  }
  return (
    <button
      type="button"
      className="themeSwitch"
      role="switch"
      aria-label="Dark theme"
      aria-checked={dark}
      title={dark ? "Switch to light theme" : "Switch to dark theme"}
      onClick={toggle}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
      </svg>
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M20 15a9 9 0 0 1-11-11A9 9 0 1 0 20 15Z" />
      </svg>
    </button>
  );
}
