import infrastructure from "../../../docs/examples/infrastructure.cel?raw";
import advancedKpi from "../../../docs/examples/advanced_kpi.cel?raw";
import basic from "../../../docs/examples/basic.cel?raw";
import featureShowcase from "../../../docs/examples/feature_showcase.cel?raw";

export interface PlaygroundExample {
  id: string;
  fileName: string;
  source: string;
}

const teamScorecard = `
// A compact scorecard for small operating teams

@sheet Scorecard
@header | Signal | Owner | Current | Target | Delta |
@defaults | | | | | =Current-Target |
| Velocity | Nadia | 42 | 38 |
| Bugs | Mateo | 7 | 4 |
| Response time | Ines | 18 | 20 |
[bold] [bg:#fff1e8] | Health | | =SUM(Current) | =SUM(Target) | =SUM(Delta) |

@sheet Decisions
| ## Weekly decisions | < |
| Ship import polish | yes |
| Hold pricing work | no |
| Update BYLAWS examples | yes |
`.trim();

const regionalPlan = `
@sheet Regions
@header | Region | Lead | Revenue[€][0d] | Target[€][0d] | Attainment[%][1d] |
@view Madrid | @where Madrid | | | | |
@view Revenue descending | | | @sort desc | | |
@defaults | | | | | =Revenue/Target |
| Madrid | Ana | 7200 | 6900 |
| Barcelona | Luis | 3900 | 4200 |
| Valencia | Pedro | 1800 | 1700 |

@sheet Summary
@header | Metric | Value |
| Total revenue | =SUM(Regions!Revenue) |
| Total target | =SUM(Regions!Target) |
| Attainment | =SUM(Regions!Revenue)/SUM(Regions!Target) |
`.trim();

export const examples: PlaygroundExample[] = [
  {
    id: "feature-showcase",
    fileName: "feature_showcase.cel",
    source: featureShowcase.trim()
  },
  {
    id: "infrastructure",
    fileName: "infrastructure.cel",
    source: infrastructure.trim()
  },
  {
    id: "advanced-kpi",
    fileName: "advanced_kpi.cel",
    source: advancedKpi.trim()
  },
  {
    id: "team-scorecard",
    fileName: "team_scorecard.cel",
    source: teamScorecard
  },
  {
    id: "regional-plan",
    fileName: "regional_plan.cel",
    source: regionalPlan
  },
  {
    id: "basic",
    fileName: "basic.cel",
    source: basic.trim()
  }
];

export const defaultExampleId = "feature-showcase";

export function getExample(id: string): PlaygroundExample {
  const example = examples.find((candidate) => candidate.id === id);
  if (example) {
    return example;
  }

  const fallback = examples[0];
  if (!fallback) {
    throw new Error("At least one playground example is required.");
  }
  return fallback;
}

export function linkedExample(hash: string): PlaygroundExample | undefined {
  return examples.find((example) => hash === `#example/${example.id}`);
}
