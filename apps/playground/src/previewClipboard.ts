export interface ClipboardPayload {
  html: string;
  plainText: string;
}

const clipboardStyleProperties = [
  "background-color",
  "border",
  "border-bottom",
  "border-collapse",
  "border-left",
  "border-right",
  "border-top",
  "color",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "max-width",
  "min-width",
  "padding",
  "text-align",
  "text-decoration",
  "vertical-align",
  "white-space",
  "width"
] as const;

export function buildActiveSheetClipboardPayload(document: Document): ClipboardPayload | null {
  const table = document.querySelector(".cello-sheet.active")?.querySelector("table");
  if (!table) return null;

  const rows = extractCopiedRows(table);
  if (rows.length === 0) return null;

  return {
    html: serializeTableAsClipboardHtml(table),
    plainText: rows.map((row) => row.join("\t")).join("\n")
  };
}

function serializeTableAsClipboardHtml(table: HTMLTableElement): string {
  // cloneNode preserves the tag and the iframe's realm; the parent window's constructor need not match.
  const clone = table.cloneNode(true) as HTMLTableElement;
  inlineClipboardStyles(table, clone);
  stripPresentationChrome(clone);
  return wrapClipboardHtmlDocument(clone.outerHTML);
}

function wrapClipboardHtmlDocument(fragment: string): string {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
</head>
<body>
  <!--StartFragment-->${fragment}<!--EndFragment-->
</body>
</html>`;
}

function inlineClipboardStyles(originalRoot: Element, cloneRoot: Element): void {
  const view = originalRoot.ownerDocument.defaultView;
  if (!view) return;
  const originalElements = [originalRoot, ...Array.from(originalRoot.querySelectorAll("*"))];
  const cloneElements = [cloneRoot, ...Array.from(cloneRoot.querySelectorAll("*"))];

  for (let index = 0; index < originalElements.length; index += 1) {
    const original = originalElements[index];
    const clone = cloneElements[index];
    if (!(original instanceof view.HTMLElement) || !(clone instanceof view.HTMLElement)) {
      continue;
    }

    const computed = view.getComputedStyle(original);

    for (const property of clipboardStyleProperties) {
      const value = computed.getPropertyValue(property);
      if (value) {
        clone.style.setProperty(property, value);
      }
    }
  }
}

function stripPresentationChrome(table: HTMLTableElement): void {
  table.querySelectorAll("tr[hidden], .cello-fit-measure-row").forEach((row) => {
    row.remove();
  });
  table.querySelectorAll(".cello-corner-index, .cello-column-index, .cello-row-index").forEach((node) => {
    node.remove();
  });
  table.querySelector("colgroup col")?.remove();
  table.querySelectorAll("tr").forEach((row) => {
    if (row.children.length === 0) {
      row.remove();
    }
  });
  table.querySelectorAll("thead, tbody").forEach((section) => {
    if (section.children.length === 0) {
      section.remove();
    }
  });
  if (!table.tBodies.length && !table.tHead) {
    const body = table.ownerDocument.createElement("tbody");
    while (table.firstChild) {
      body.appendChild(table.firstChild);
    }
    table.appendChild(body);
  }
}

function extractCopiedRows(table: HTMLTableElement): string[][] {
  return Array.from(table.tBodies.item(0)?.rows ?? [])
    .filter((row) => !row.hidden)
    .map((row) =>
      Array.from(row.cells)
        .filter((cell) => !cell.classList.contains("cello-row-index"))
        .map((cell) => normalizeCellText(cell.textContent))
    )
    .filter((row) => row.length > 0);
}

function normalizeCellText(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\u00a0/g, " ")
    .trim();
}
