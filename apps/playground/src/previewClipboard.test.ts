// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { buildActiveSheetClipboardPayload } from "../../../packages/editor-react/src/previewClipboard.js";

describe("preview clipboard", () => {
  it("preserves table content and merged cells but removes presentation indexes", () => {
    const preview = new DOMParser().parseFromString(
      `
      <section class="cello-sheet active" data-sheet="Report">
        <table>
          <colgroup>
            <col style="width:36px">
            <col style="width:100px">
            <col style="width:120px">
          </colgroup>
          <thead>
            <tr>
              <th class="cello-corner-index"></th>
              <th class="cello-column-index">A</th>
              <th class="cello-column-index">B</th>
            </tr>
          </thead>
          <tbody>
            <tr><th class="cello-row-index" scope="row">1</th><th>Name</th><th>Amount</th></tr>
            <tr><th class="cello-row-index" scope="row">2</th><td colspan="2">Ada &amp; Kay</td></tr>
          </tbody>
        </table>
      </section>
    `,
      "text/html"
    );
    const payload = buildActiveSheetClipboardPayload(preview);

    expect(payload?.plainText).toBe("Name\tAmount\nAda & Kay");
    expect(payload?.html).toContain('<td colspan="2">Ada &amp; Kay</td>');
    expect(payload?.html).not.toMatch(/cello-(?:corner|column|row)-index|width:36px/);
    expect(payload?.html).toContain("width:100px");
    expect(payload?.html).toContain("width:120px");
  });

  it("uses the iframe's live row order, visibility, and styles", () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const preview = frame.contentDocument!;
      preview.head.innerHTML = "<style>td { color: rgb(12, 34, 56); }</style>";
      preview.body.innerHTML = `
        <section class="cello-sheet" data-sheet="Other">
          <table><tbody><tr><td>Other tab</td></tr></tbody></table>
        </section>
        <section class="cello-sheet active" data-sheet="Report">
          <table><tbody>
            <tr><th class="cello-row-index">1</th><td>Madrid</td><td>120</td></tr>
            <tr><th class="cello-row-index">2</th><td>Bilbao</td><td>80</td></tr>
            <tr><th class="cello-row-index">3</th><td>Valencia</td><td>140</td></tr>
          </tbody></table>
        </section>`;
      const body = preview.querySelector(".active")!.querySelector("tbody")!;
      const [madrid, bilbao, valencia] = Array.from(body.rows);
      expect(body.parentElement).not.toBeInstanceOf(HTMLTableElement);

      bilbao!.hidden = true;
      body.insertBefore(valencia!, madrid!);
      const payload = buildActiveSheetClipboardPayload(preview);
      expect(payload?.plainText).toBe("Valencia\t140\nMadrid\t120");
      expect(payload?.html).toContain("color: rgb(12, 34, 56)");
      expect(payload?.html).toContain("Madrid");
      expect(payload?.html).not.toMatch(/Bilbao|Other tab|cello-row-index/);
      expect(body.rows).toHaveLength(3);
      madrid!.hidden = true;
      valencia!.hidden = true;
      expect(buildActiveSheetClipboardPayload(preview)).toBeNull();
    } finally {
      frame.remove();
    }
  });
});
