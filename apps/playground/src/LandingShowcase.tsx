import { ToolbarIcon } from "../../../packages/editor-react/src/workbenchToolbarIcons";

const deals = [
  ["North", "Atlas", "Ana", "Closed", 18, 140, 2520],
  ["South", "Beacon", "Bea", "Closed", 11, 210, 2310],
  ["East", "Cinder", "Chen", "Proposed", 8, 180, 1440],
  ["West", "Delta", "Diego", "Closed", 14, 160, 2240],
  ["North", "Echo", "Eva", "Won", 21, 130, 2730],
  ["South", "Flux", "Faye", "Closed", 9, 260, 2340],
  ["East", "Grove", "Gus", "At risk", 7, 240, 1680],
  ["West", "Halo", "Hana", "Closed", 16, 175, 2800]
] as const;

const features = [
  ["Plain text by design", "Readable .cel files, easy to diff, version and share."],
  ["Spreadsheet essentials", "Formulas, multiple sheets, formatting and saved views."],
  ["Open and portable", "Edit visually or in source, and export standalone HTML."]
];

export function LandingShowcase({ onOpen }: { onOpen: () => void }) {
  return (
    <section className="landingShowcase" aria-label="Discover Cello">
      <div className="landingExample">
        <div className="landingExampleHeader">
          <div>
            <span className="landingEyebrow">From text to spreadsheet</span>
            <h2>One file. Two ways to work.</h2>
          </div>
          <button type="button" className="glassButton iconTextButton" onClick={onOpen} title="Open Feature Showcase example">
            <ToolbarIcon name="external" />
            <span>Try this example</span>
          </button>
        </div>
        <div className="landingSamplePreview">
          <div className="landingSampleSheets">
            {["Deals", "Summary", "Pipeline", "Scorecard", "Benchmarks"].map((name) => (
              <span key={name}>{name}</span>
            ))}
          </div>
          <div className="landingTableScroll">
            <SampleTable />
          </div>
        </div>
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
      </div>
      <div className="landingFeatures">
        {features.map(([title, description]) => (
          <article key={title}>
            <h3>{title}</h3>
            <p>{description}</p>
          </article>
        ))}
      </div>
    </section>
  );
}

function SampleTable() {
  const euros = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR", maximumFractionDigits: 2, minimumFractionDigits: 2 });
  return (
    <table>
      <thead>
        <tr>
          {["Region", "Product", "Owner", "Stage", "Units", "Price", "Revenue"].map((column) => (
            <th key={column}>{column}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr className="landingSampleBanner">
          <th colSpan={7}>Commercial showcase</th>
        </tr>
        {deals.map(([region, product, owner, stage, units, price, revenue]) => (
          <tr key={product}>
            <th scope="row" data-region={region}>
              {region}
            </th>
            <td>{product}</td>
            <td>{owner}</td>
            <td>
              <span className="landingStage" data-stage={stage}>
                {stage}
              </span>
            </td>
            <td className="landingNumber">{units}</td>
            <td className="landingNumber">{euros.format(price)}</td>
            <td className="landingNumber">{euros.format(revenue)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
