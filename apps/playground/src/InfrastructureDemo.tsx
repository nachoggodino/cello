import { useEffect, useState } from "react";
import { evaluateCalculation } from "../../../packages/core/src/evaluator/native.js";
import { ToolbarIcon, useClipboardStatus } from "../../../packages/editor-react/src/host.js";
import { getExample } from "./examples";
import { SourceTokens } from "./LandingShowcase";

const { source, fileName } = getExample("infrastructure");
const original = "| Vercel | 20 | =Monthly*12 |";
const proposed = "| Vercel | 25 | =Monthly*12 |";
const revised = source.replace(original, proposed);

async function calculate(text: string) {
  const { loadWasmHost } = await import("./rustFormatter");
  const host = await loadWasmHost();
  const document = host.open(text);
  try {
    const result = await evaluateCalculation(document.calculation(), { strict: true });
    const sheet = result.sheets[0];
    if (!sheet || result.diagnostics.some((issue) => issue.severity === "error")) throw new Error("Invalid demo workbook");
    return sheet.rows.filter((row) => row.kind === "data").map((row) => row.cells.map((cell) => cell.computed ?? cell.value));
  } finally {
    document.close();
  }
}

type DemoRows = Awaited<ReturnType<typeof calculate>>;

function DemoTable({ rows, changed }: { rows: DemoRows; changed: boolean }) {
  return (
    <table aria-label="Infrastructure costs" className={changed ? "costs updated" : "costs"}>
      <thead>
        <tr>
          <th>Service</th>
          <th>Monthly</th>
          <th>Annual</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([service, monthly, annual]) => (
          <tr key={String(service)}>
            <th scope="row">{service}</th>
            <td>{monthly}</td>
            <td>{annual}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ReviewDiff({ changed, onToggle }: { changed: boolean; onToggle: () => void }) {
  return (
    <div className="reviewDiff">
      <div>
        <h2>Review a spreadsheet in a pull request.</h2>
        <p>One line changes. The formulas stay the same.</p>
      </div>
      <pre aria-label="Git diff">
        <del>- {original}</del>
        <ins>+ {proposed}</ins>
      </pre>
      <button className="glassButton iconTextButton" type="button" onClick={onToggle}>
        <ToolbarIcon name={changed ? "reset" : "check"} />
        {changed ? "Undo change" : "Apply change"}
      </button>
    </div>
  );
}

function DemoSource({ changed }: { changed: boolean }) {
  const lines = (changed ? revised : source).split("\n");
  return (
    <div className="demoSource">
      <h2>
        <ToolbarIcon name="file" />
        {fileName}
      </h2>
      <pre>
        <code>
          {lines.map((line, index) => (
            <span key={line} className={line === proposed ? "updatedLine" : ""}>
              <span className="landingCodeNumber" aria-hidden="true">
                {index + 1}
              </span>
              <SourceTokens line={line} />
              {index < lines.length - 1 ? "\n" : ""}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

function useDemoResults() {
  const [results, setResults] = useState<[DemoRows, DemoRows] | "error">();
  useEffect(() => {
    let active = true;
    void Promise.all([calculate(source), calculate(revised)]).then(
      (rows) => {
        if (active) setResults(rows);
      },
      () => {
        if (active) setResults("error");
      }
    );
    return () => {
      active = false;
    };
  }, []);
  return results;
}

export function InfrastructureDemo() {
  const [changed, setChanged] = useState(false);
  const results = useDemoResults();
  return (
    <section className="infrastructureDemo" aria-label="Infrastructure example">
      <DemoSource changed={changed} />
      <div className="demoResult" aria-live="polite">
        <h2>
          <ToolbarIcon name="sheet" />
          Infrastructure
        </h2>
        {results && results !== "error" ? (
          <DemoTable rows={results[changed ? 1 : 0]} changed={changed} />
        ) : (
          <p>{results === "error" ? "Could not calculate the example." : "Calculating…"}</p>
        )}
      </div>
      <ReviewDiff
        changed={changed}
        onToggle={() => {
          setChanged((value) => !value);
        }}
      />
    </section>
  );
}

const installCommand = "npm install @nachoggodino/cello";

export function InstallLinks() {
  const { copyText, copiedTarget, actionMessage } = useClipboardStatus();
  return (
    <div className="installLinks">
      <a className="glassButton iconTextButton" href="https://www.npmjs.com/package/@nachoggodino/cello" target="_blank" rel="noreferrer">
        Install via npm <ToolbarIcon name="external" />
      </a>
      <button className="glassButton iconTextButton" type="button" onClick={() => void copyText(installCommand, "Install command")} aria-label="Copy npm install command">
        <code>{installCommand}</code>
        <ToolbarIcon name={copiedTarget ? "check" : "copy"} />
      </button>
      <a className="glassButton iconTextButton" href="https://marketplace.visualstudio.com/items?itemName=nachoggodino.cello-vscode" target="_blank" rel="noreferrer">
        Install for VS Code <ToolbarIcon name="external" />
      </a>
      <span role="status">{actionMessage}</span>
    </div>
  );
}
