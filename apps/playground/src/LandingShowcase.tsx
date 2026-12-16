import showcaseSource from "../../../docs/examples/feature_showcase.cel?raw";
import { ToolbarIcon } from "../../../packages/editor-react/src/host.js";

const deals = [
  ["North", "Atlas", "Closed", 18, 140],
  ["South", "Beacon", "Closed", 11, 210],
  ["East", "Cinder", "Proposed", 8, 180],
  ["West", "Delta", "Closed", 14, 160],
  ["North", "Echo", "Won", 21, 130],
  ["South", "Flux", "Closed", 9, 260],
  ["East", "Grove", "At risk", 7, 240]
] as const;

const revenueFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });

function formatRevenue(units: number, price: number): string {
  return revenueFormat.format(units * price);
}

const features = [
  ["Plain text by design", "Readable .cel files, easy to diff, version and share."],
  ["Spreadsheet essentials", "Formulas, multiple sheets, formatting and saved views."],
  ["Open and portable", "Edit visually or in source, and export standalone HTML."]
];

export function LandingShowcase({ onOpen }: { onOpen: () => void }) {
  return (
    <section className="landingShowcase" aria-label="Discover Cello">
      <LandingFeatures />
      <div className="landingExample">
        <div className="landingExampleHeader">
          <div>
            <span className="landingEyebrow">From text to spreadsheet</span>
            <h2>One file. Three ways to work.</h2>
          </div>
          <button type="button" className="glassButton iconTextButton" onClick={onOpen} title="Open Feature Showcase example">
            <ToolbarIcon name="external" />
            <span>Try this example</span>
          </button>
        </div>
        <div className="landingExamplePanes">
          <section aria-label="Source sample">
            <h3>Source</h3>
            <SampleSource />
          </section>
          <section aria-label="Preview sample">
            <h3>Preview</h3>
            <SamplePreview />
          </section>
          <section aria-label="Visual editor sample">
            <h3>Visual editor</h3>
            <SampleEditor />
          </section>
        </div>
      </div>
    </section>
  );
}

function LandingFeatures() {
  return (
    <div className="landingFeatures">
      {features.map(([title, description]) => (
        <article key={title}>
          <h3>{title}</h3>
          <p>{description}</p>
        </article>
      ))}
    </div>
  );
}

// Show the actual workbook source; the other samples crop the same Deals sheet.
const sourceLines = showcaseSource.split("\n").slice(0, 13);

function SampleSource() {
  return (
    <div className="landingSampleSource">
      <span>feature_showcase.cel · excerpt</span>
      <pre>
        <code>
          {sourceLines.map((line, index) => (
            <span className="landingCodeLine" key={line}>
              <span className="landingCodeNumber" aria-hidden="true">
                {index + 1}
              </span>
              <SourceTokens line={line} />
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

function SourceTokens({ line }: { line: string }) {
  const tokens = line.split(/(\/\/.*|@[a-z]+|\[[^\]]+\]|=[^|]+|##? [^|]+)/g);
  return tokens.map((token, index) => (
    <span key={index} className={sourceTokenClass(token)}>
      {token}
    </span>
  ));
}

function sourceTokenClass(token: string): string | undefined {
  if (token.startsWith("//")) return "landingCodeComment";
  if (token.startsWith("@")) return "landingCodeDirective";
  if (token.startsWith("[")) return "landingCodeModifier";
  if (token.startsWith("=")) return "landingCodeFormula";
  if (token.startsWith("#")) return "landingCodeHeading";
  return undefined;
}

function SamplePreview() {
  return (
    <div className="landingSamplePreview">
      <div className="landingSampleSheets">
        <span>Deals</span>
        <span>Summary</span>
        <span>Pipeline</span>
      </div>
      <table>
        <thead>
          <tr>
            {["Region", "Product", "Stage", "Revenue"].map((column) => (
              <th key={column}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr className="landingSampleBanner">
            <th colSpan={4}>Commercial showcase</th>
          </tr>
          {deals.map(([region, product, stage, units, price]) => (
            <tr key={product}>
              <th scope="row" data-region={region}>
                {region}
              </th>
              <td>{product}</td>
              <td>
                <span className="landingStage" data-stage={stage}>
                  {stage}
                </span>
              </td>
              <td className="landingNumber">{formatRevenue(units, price)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SampleEditor() {
  return (
    <div className="landingSampleEditor">
      <SampleEditorToolbar />
      <table>
        <thead>
          <tr>
            {["", "E", "F", "G", "H"].map((column) => (
              <th key={column} className={column === "H" ? "landingActiveColumn" : undefined}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">1</th>
            <th>Stage</th>
            <th>Units</th>
            <th>Price</th>
            <th>Revenue</th>
          </tr>
          <SampleEditorRows />
        </tbody>
      </table>
    </div>
  );
}

function SampleEditorToolbar() {
  return (
    <>
      <div className="landingSampleFormula">
        <span>Deals!H3</span>
        <span className="landingFormulaText">
          <i>ƒx</i> =Units*Price
        </span>
      </div>
      <div className="landingSampleTools" aria-hidden="true">
        <b>B</b>
        <i>I</i>
        <s>S</s>
        <span>H1</span>
        <span>H2</span>
        <ToolbarIcon name="paint" />
        <ToolbarIcon name="column" />
        <ToolbarIcon name="row" />
      </div>
      <div className="landingSampleSheets">
        <span>Deals</span>
        <span>Summary</span>
        <span>Pipeline</span>
      </div>
    </>
  );
}

function SampleEditorRows() {
  return deals.map(([, product, stage, units, price], index) => (
    <tr key={product}>
      <th scope="row">{index + 3}</th>
      <td>
        <span className="landingStage" data-stage={stage}>
          {stage}
        </span>
      </td>
      <td className="landingNumber landingFormulaOperand">{units}</td>
      <td className="landingNumber landingFormulaOperand">{price}</td>
      {index === 0 ? <SampleEditingCell /> : <td className="landingNumber">{formatRevenue(units, price)}</td>}
    </tr>
  ));
}

function SampleEditingCell() {
  return (
    <td className="landingSelectedCell">
      <span className="landingEditingValue">
        =Units*Price
        <span className="landingEditCaret" aria-hidden="true" />
      </span>
    </td>
  );
}
