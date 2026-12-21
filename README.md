<div align="center">
  <img src="apps/playground/public/cello-logo-simple.svg" width="92" alt="" />
  <h1>Cello</h1>
  <p><strong>Markdown for spreadsheets.</strong></p>
  <p>
    <a href="https://www.npmjs.com/package/@nachoggodino/cello"><img alt="Latest npm release" src="https://img.shields.io/npm/v/@nachoggodino/cello?style=flat-square&amp;color=e7662f" /></a>
    <a href="https://github.com/nachoggodino/cello/actions/workflows/ci.yml"><img alt="CI on main" src="https://github.com/nachoggodino/cello/actions/workflows/ci.yml/badge.svg?branch=main" /></a>
    <a href="#command-line"><img alt="Node.js 24 or later" src="https://img.shields.io/badge/Node.js-24%2B-42745b?style=flat-square" /></a>
    <a href="LICENSE"><img alt="GPL-3.0-only" src="https://img.shields.io/badge/license-GPL--3.0--only-586985?style=flat-square" /></a>
  </p>
  <p><strong><a href="https://playcello.app/#example/infrastructure">Try an example</a></strong> · <a href="docs/SYNTAX.md">Syntax guide</a> · <a href="docs/SPEC.md">Specification</a> · <a href="BYLAWS.md">Bylaws</a></p>
</div>

**Write spreadsheets as plain text. Review changes in Git. Edit visually. Share anywhere.**

Cello stores data, formulas and presentation in a plain-text file (`.cel`, or equivalently `.cello`). You can review a calculation in a Git diff, edit the same workbook in a grid and publish an interactive HTML report that opens offline.

[![The Playground showcase displays the Deals sheet as source, a rendered table and a visual editor with the revenue formula selected.](docs/assets/workbook.png)](https://playcello.app)

_Three views of the [same workbook](docs/examples/feature_showcase.cel). The first deal has 18 units at €140 each. The editor shows `=Units*Price` and the preview shows €2,520._

## Review a spreadsheet in a pull request

In [Infrastructure](https://playcello.app/#example/infrastructure), one change to the monthly bill increases the annual total from 456 to 516.

```diff
- | Vercel | 20 | =Monthly*12 |
+ | Vercel | 25 | =Monthly*12 |
```

[Open the Playground](https://playcello.app) · [Install for VS Code](https://marketplace.visualstudio.com/items?itemName=nachoggodino.cello-vscode) · [View the source](docs/examples/infrastructure.cel)

In Visual, inserting or deleting rows and columns updates positional references across sheets. Named references keep their names. Editing Source leaves formulas exactly as written. See the [editor API](docs/EDITOR_PACKAGES.md) for the same operations in code.

## A reproducible example

Save the following as `trials.cel`. Each row gives the mass in grams and volume in millilitres of one sample.

```cel
@sheet Trials
@header | Sample | Mass | Volume | Density[2d] |
| A | 12 | 4 | =Mass/Volume |
| B | 15 | 6 | =Mass/Volume |
[bold] | Pooled | =SUM(Mass) | =SUM(Volume) | =Mass/Volume |
```

| Sample     |   Mass | Volume |  Density |
| ---------- | -----: | -----: | -------: |
| A          |     12 |      4 |     3.00 |
| B          |     15 |      6 |     2.50 |
| **Pooled** | **27** | **10** | **2.70** |

A bare column name in `=Mass/Volume` selects the current row. In `=SUM(Mass)` it selects the preceding data rows. The last row therefore computes the pooled density, 27 / 10 = **2.70 g/mL**. The [syntax guide](docs/SYNTAX.md) compares it with the arithmetic mean, **2.75 g/mL**.

## Command line

Install the [published package](https://www.npmjs.com/package/@nachoggodino/cello) with Node.js 24 or later. The CLI includes the compiled engine.

```sh
npm install @nachoggodino/cello
npx cello validate trials.cel
npx cello render trials.cel -o trials.html
npx cello serve trials.cel --open
```

For a single run without installing locally, use `npx --package=@nachoggodino/cello cello validate trials.cel`. The [CLI reference](docs/CLI.md) covers JSON output, formatting, live preview and exit codes.

## Cello with AI agents

Give an Agent Skills-compatible assistant the [official Cello skill](packages/cello-skill/SKILL.md) to create and repair spreadsheets, convert raw tables into workbooks, and review formulas and saved views using the bundled specification.

Install it from GitHub with the [Agent Skills CLI](https://github.com/vercel-labs/skills):

```sh
npx skills add https://github.com/nachoggodino/cello/tree/main/packages/cello-skill --skill cello
```

Or copy the entire [skill directory](https://github.com/nachoggodino/cello/tree/main/packages/cello-skill) into your agent's skills directory as `cello`, keeping its references together. Invoke `$cello` in agents that support explicit skill invocation, for example:

- `$cello Turn this CSV into a monthly budget with a summary sheet and totals.`
- `$cello Review forecast.cello for incorrect formulas and repair them without changing its layout.`
- `$cello Create a sortable report of these orders and render it to standalone HTML.`

Check generated workbooks with `npx --package=@nachoggodino/cello cello validate report.cel` and inspect results with `cello evaluate` or `cello render` using the same installed CLI. See the [skill](packages/cello-skill/SKILL.md) for precise commands.

## Working with larger files

| Task                                   | Approach                                                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Keep inputs separate from calculations | Embed CSV, TSV, Markdown or flat JSON in one sheet and reference its columns from another. [KPI example](docs/examples/advanced_kpi.cel)   |
| Inspect a subset of rows               | Save a filter and sort order with `@view`. Switching views preserves source order. [Views](docs/SYNTAX.md#filtered-views)                  |
| Share a report                         | Render sheet tabs, merged cells, number formats and colours to a standalone HTML file. [Layout example](docs/examples/layout_controls.cel) |
| Edit in VS Code                        | Open a preview beside the text editor or use the [Cello Workbench](https://github.com/nachoggodino/cello/tree/main/apps/vscode).           |

## JavaScript and TypeScript

This example requires `@nachoggodino/cello` 0.3.0 or later.

Initialize the Rust engine once with the bundled WebAssembly module. The runtime accepts source text and delegates formula evaluation to HyperFormula. Save this Node.js example as `report.mjs` beside `trials.cel`.

```js
import { readFile, writeFile } from "node:fs/promises";
import { createCelloRuntime } from "@nachoggodino/cello";

const wasm = new URL(import.meta.resolve("@nachoggodino/cello/cello-core.wasm"));
const runtime = await createCelloRuntime(await readFile(wasm));
const source = await readFile("trials.cel", "utf8");
const { valid, diagnostics } = await runtime.validate(source);

if (diagnostics.length) console.error(diagnostics);
if (valid) await writeFile("trials.html", await runtime.render(source));
else process.exitCode = 1;
```

The [public API](docs/PUBLIC_API.md) includes parsing, evaluation, source formatting, validation and rendering. The [editor packages](docs/EDITOR_PACKAGES.md) expose a shared session for React source, preview and visual editing. File access is explicit through the [Node adapter](docs/PUBLIC_API.md#node-adapter).

## Project

- [Documentation](docs/README.md) · [Format principles](BYLAWS.md) · [Implementation coverage](docs/COMPLIANCE.md)
- [Architecture](docs/ARCHITECTURE.md) · [Contributing](https://github.com/nachoggodino/cello/blob/main/CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

The reference implementation uses [GPL-3.0-only](LICENSE), including HyperFormula under its GPLv3 option. See [NOTICE](NOTICE) for third-party attribution.
