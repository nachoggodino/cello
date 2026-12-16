import { ToolbarIcon } from "../../../packages/editor-react/src/workbenchToolbarIcons";

const exampleSource = "@sheet Regions\n@header | Region | Revenue | Target |\n| Madrid | 7200 | 6900 |\n| Barcelona | 3900 | 4200 |\n| Valencia | 1800 | 1700 |";
const rows = [
  ["Madrid", "7,200", "6,900"],
  ["Barcelona", "3,900", "4,200"],
  ["Valencia", "1,800", "1,700"]
];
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
          <button type="button" className="glassButton iconTextButton" onClick={onOpen} title="Open Regional Plan example">
            <ToolbarIcon name="external" />
            <span>Try this example</span>
          </button>
        </div>
        <div className="landingExamplePanes">
          <div className="landingSampleSource">
            <span>regional_plan.cel · simplified example</span>
            <pre>{exampleSource}</pre>
          </div>
          <div className="landingSamplePreview">
            <span>Regions · preview illustration</span>
            <SampleTable />
          </div>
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
  return (
    <table>
      <thead>
        <tr>
          <th>Region</th>
          <th>Revenue</th>
          <th>Target</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([region, revenue, target]) => (
          <tr key={region}>
            <th scope="row">{region}</th>
            <td>{revenue}</td>
            <td>{target}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
