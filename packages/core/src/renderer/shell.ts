import { CELLO_HEADING_STYLES, CELLO_TONE_COLORS, CELLO_TONE_NAMES } from "../shared/display.js";
import { CELL_LAYOUT_METRICS } from "../shared/layout.js";
import { escapeHtml } from "../shared/utils.js";
import type { RenderOptions } from "../shared/types.js";
import { TABLE_VIEW_STYLES } from "./interactive-assets.js";

/** Host-owned document shell for a trusted, already escaped semantic body. */
export async function wrapWorkbookHtml(workbookHtml: string, options: RenderOptions, embedScript: boolean): Promise<string> {
  const interactive = options.interactive !== false;
  const nonce = options.nonce ?? createNonce();
  const styles = renderStyles(interactive && embedScript);
  const script = interactive && embedScript ? await renderScript(nonce) : "";
  return options.format === "fragment"
    ? `${styles}
  ${workbookHtml}
  ${script}`
    : renderDocument(options.title ?? "Cello Workbook", workbookHtml, styles, script, nonce);
}

function renderDocument(title: string, workbookHtml: string, styles: string, script: string, nonce: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="referrer" content="no-referrer" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: vscode-webview-resource:; style-src 'unsafe-inline'; script-src 'nonce-${escapeHtml(nonce)}'${script ? " 'wasm-unsafe-eval'" : ""}; connect-src 'none'; font-src 'none'; base-uri 'none'; form-action 'none'" />
  <title>${escapeHtml(title)}</title>
  ${styles}
</head>
<body>
  ${workbookHtml}
  ${script}
</body>
</html>`;
}

function renderStyles(interactive: boolean): string {
  return `<style>
    .cello-workbook {
      font-family: Inter, Segoe UI, Arial, sans-serif;
      color: #111827;
      --cello-cell-padding-inline: ${CELL_LAYOUT_METRICS.paddingInlinePx}px;
      --cello-cell-padding-block: ${CELL_LAYOUT_METRICS.paddingBlockPx}px;
      --cello-line-height: ${CELL_LAYOUT_METRICS.lineHeightPx}px;
      ${renderToneVariables()}
    }
    .cello-tabs { display: flex; gap: 8px; overflow-x: auto; margin-bottom: 12px; }
    .cello-tab { border: 1px solid #d1d5db; background: #ffffff; padding: 6px 10px; border-radius: 6px; cursor: pointer; }
    .cello-tab.active { background: #111827; color: #ffffff; border-color: #111827; }
    .cello-sheet { display: none; }
    .cello-sheet.active { display: block; }
    ${interactive ? TABLE_VIEW_STYLES : ""}
    table { border-collapse: collapse; width: max-content; max-width: none; table-layout: auto; }
    th, td { border: 1px solid #e5e7eb; padding: var(--cello-cell-padding-block) var(--cello-cell-padding-inline); text-align: left; vertical-align: middle; white-space: nowrap; box-sizing: border-box; line-height: var(--cello-line-height); }
    .cello-cell-content { display: block; min-width: 0; }
    tbody .cello-ellipsis .cello-cell-content { contain: inline-size; }
    .cello-ellipsis:not(.cello-line-clamp) .cello-cell-content { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .cello-wrap .cello-cell-content { white-space: normal; overflow-wrap: anywhere; }
    .cello-fixed-height .cello-cell-content { max-height: var(--cello-content-height); overflow: auto; }
    .cello-line-clamp.cello-ellipsis .cello-cell-content { display: -webkit-box; white-space: normal; overflow-wrap: anywhere; line-height: var(--cello-line-height); -webkit-box-orient: vertical; -webkit-line-clamp: var(--cello-line-clamp); overflow: hidden; }
    .cello-fit-measure-row { visibility: collapse; }
    .cello-fit-measure-row th { height: 0; padding-block: 0; border-block: 0; line-height: 0; }
    .cello-fit-measure-row .cello-cell-content { line-height: var(--cello-line-height); }
    th[colspan], th[rowspan], td[colspan], td[rowspan] { text-align: center; vertical-align: middle; }
    th { background: #f3f4f6; font-weight: 600; }
    .cello-corner-index, .cello-column-index, .cello-row-index { background: #f9fafb; color: #6b7280; font-size: 0.75rem; font-weight: 600; text-align: center; }
    .cello-corner-index, .cello-row-index { min-width: 36px; }
    .cello-bold { font-weight: 700; }
    .cello-italic { font-style: italic; }
    .cello-strike { text-decoration: line-through; }
    ${renderHeadingClasses()}
    ${renderToneClasses()}
	  </style>`;
}

function renderToneVariables(): string {
  return CELLO_TONE_NAMES.map(
    (tone) => `--cello-tone-${tone}-color: ${CELLO_TONE_COLORS[tone].color};
      --cello-tone-${tone}-background: ${CELLO_TONE_COLORS[tone].background};`
  ).join("\n      ");
}

function renderToneClasses(): string {
  return CELLO_TONE_NAMES.map((tone) => `.cello-tone-${tone} { color: var(--cello-tone-${tone}-color); background: var(--cello-tone-${tone}-background); }`).join("\n    ");
}

function renderHeadingClasses(): string {
  return CELLO_HEADING_STYLES.map((heading) => `.${heading.className} { font-size: ${heading.fontSize}; font-weight: 700; }`).join("\n    ");
}

function createNonce(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function renderScript(nonce: string): Promise<string> {
  const { WORKBOOK_SCRIPT } = await import("./workbook-script.js");
  return `<script nonce="${escapeHtml(nonce)}">
${WORKBOOK_SCRIPT}
  </script>`;
}

