import { ToolbarIcon } from "../../../packages/editor-react/src/workbenchToolbarIcons";

const deals = [
  ["North", "Atlas", "Closed", "€2,520"],
  ["South", "Beacon", "Closed", "€2,310"],
  ["East", "Cinder", "Proposed", "€1,440"],
  ["West", "Delta", "Closed", "€2,240"],
  ["North", "Echo", "Won", "€2,730"],
  ["South", "Flux", "Closed", "€2,340"],
  ["East", "Grove", "At risk", "€1,680"]
] as const;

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

function SampleSource() {
  return (
    <div className="landingSampleSource">
      <span>feature_showcase.cel</span>
      <pre>
        <code>
          <span className="landingCodeDirective">@sheet Deals</span>
          {"\n"}
          <span className="landingCodeDirective">@header</span>
          {" | Region | Product | Owner | Stage | Units[0d] | Price[€][2d] | Revenue[€][2d] |\n"}
          <span className="landingCodeDirective">@defaults</span>
          {" | | | | Closed[tone:ok] | | | "}
          <span className="landingCodeFormula">=Units*Price</span>
          {" |\n"}
          {"| North"}
          <span className="landingCodeModifier">[bg:#dbeafe][#1d4ed8]</span>
          {" | Atlas | Ana | | 18 | 140 | |\n"}
          {"| South"}
          <span className="landingCodeModifier">[bg:#dcfce7][#166534]</span>
          {" | Beacon | Bea | | 11 | 210 | |\n"}
          {"| East"}
          <span className="landingCodeModifier">[bg:#fef3c7][#92400e]</span>
          {" | Cinder | Chen | Proposed[tone:info] | 8 | 180 | |"}
        </code>
      </pre>
    </div>
  );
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
          {deals.map(([region, product, stage, revenue]) => (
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
              <td className="landingNumber">{revenue}</td>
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
      <div className="landingSampleFormula">
        <span>Deals!B3</span>
        <span>North</span>
      </div>
      <div className="landingSampleSheets">
        <span>Deals</span>
        <span>Summary</span>
        <span>Pipeline</span>
      </div>
      <table>
        <thead>
          <tr>
            {["", "A", "B", "C", "D"].map((column) => (
              <th key={column}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">1</th>
            <th>Week</th>
            <th>Region</th>
            <th>Product</th>
            <th>Owner</th>
          </tr>
          <tr className="landingSampleBanner">
            <th scope="row">2</th>
            <td colSpan={4}>Commercial showcase</td>
          </tr>
          <SampleEditorRows />
        </tbody>
      </table>
    </div>
  );
}

function SampleEditorRows() {
  const owners = ["Ana", "Bea", "Chen", "Diego", "Eva", "Faye", "Gus"];
  return deals.map(([region, product], index) => (
    <tr key={product}>
      <th scope="row">{index + 3}</th>
      <td>{Math.floor(index / 4) + 1}</td>
      <td data-region={region} className={index === 0 ? "landingSelectedCell" : undefined}>
        {region}
      </td>
      <td>{product}</td>
      <td>{owners[index]}</td>
    </tr>
  ));
}
