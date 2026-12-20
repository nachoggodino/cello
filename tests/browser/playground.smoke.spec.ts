import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("loads the playground and renders the workbook preview", async ({ page }) => {
  await page.goto("/#editor");

  await expect(page).toHaveTitle(/Cello/);
  await expect(page.getByRole("navigation", { name: "Playground navigation" })).toBeVisible();
  await expect(page.locator('iframe[title="Rendered Cello workbook"]')).toBeVisible();
  await expect(page.frameLocator('iframe[title="Rendered Cello workbook"]').locator(".cello-workbook")).toBeVisible();
});

test("loads CodeMirror lazily and keeps grouped source history separate from visual history", async ({ page }) => {
  const sourceModuleRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("CodeMirrorSourceSurface")) {
      sourceModuleRequests.push(request.url());
    }
  });

  await page.goto("/#editor/visual");
  await expect(page.getByRole("grid", { name: "Visual spreadsheet editor" })).toBeVisible();
  expect(sourceModuleRequests).toEqual([]);

  await navigationButton(page, "Split").click();
  const editor = sourceEditor(page);
  await expect(editor).toBeVisible();
  await expect.poll(() => sourceModuleRequests.length).toBeGreaterThan(0);

  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  const finalLine = editor.locator(".cm-line").last();
  const originalTail = await finalLine.innerText();
  await page.keyboard.type("XY");
  await expect(finalLine).toContainText("XY");

  await page.keyboard.press("ControlOrMeta+z");
  await expect(finalLine).toHaveText(originalTail);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(finalLine).toContainText("XY");

  await page.getByRole("tab", { name: "Visual", exact: true }).click();
  await page.getByRole("gridcell", { name: "A1", exact: true }).click();
  await page.getByRole("textbox", { name: "Selected cell source" }).fill("Visual edit");
  await navigationButton(page, "Split").click();
  await expect(editor).toContainText("Visual edit");

  await editor.click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toContainText("Visual edit");
});

test("rejects stale preview work and exposes invalid source in source and visual modes", async ({ page }) => {
  await page.goto("/#editor");
  const editor = sourceEditor(page);
  await editor.fill("@sheet Rapid\n| Old |");
  await editor.fill("@sheet Rapid\n| Latest |");

  const preview = page.frameLocator('iframe[title="Rendered Cello workbook"]');
  await expect(preview.locator(".cello-workbook")).toContainText("Latest");
  await expect(preview.locator(".cello-workbook")).not.toContainText("Old");

  await editor.fill("@sheet Duplicate\n| A |\n@sheet Duplicate\n| B |");
  await expect(page.getByRole("list", { name: "Diagnostics" })).toBeVisible();
  await page.getByRole("tab", { name: "Visual", exact: true }).click();
  await expect(page.getByRole("status")).toContainText(/duplicate/i);
});

test("copies the selected sheet in preview order without copying filtered-out rows", async ({ browserName, page }) => {
  test.skip(browserName !== "chromium", "Clipboard permission coverage is required in Chromium.");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await openWorkbook(
    page,
    "@sheet One\n| First |\n\n@sheet Two [columns:fit]\n@view High [default] | | @where >10 @sort desc |\n@header | City | Amount |\n| Bilbao | 3 |\n| Madrid | 12 |\n| Cadiz | 30 |"
  );

  await page.getByRole("tab", { name: "Visual", exact: true }).click();
  await page.getByRole("tab", { name: "Two" }).click();
  await navigationButton(page, "Split").click();
  await expect(page.frameLocator('iframe[title="Rendered Cello workbook"]').locator('.cello-sheet.active[data-sheet="Two"] tbody tr:not([hidden])')).toHaveText([
    "1CityAmount",
    "4Cadiz30",
    "3Madrid12"
  ]);

  await page.getByRole("button", { name: "Copy Table" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("City\tAmount\nCadiz\t30\nMadrid\t12");
  const rich = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return (await item!.getType("text/html")).text();
  });
  expect(rich).toContain("Madrid");
  expect(rich).not.toMatch(/Bilbao|cello-fit-measure-row/);
});

test("edits the simplified foreign-format grid without normalizing its storage format", async ({ page }) => {
  await openWorkbook(page, "@sheet Raw [csv]\nname,amount\nAda,5");
  await page.getByRole("tab", { name: "Visual", exact: true }).click();

  const cell = page.getByRole("gridcell", { name: "A2" });
  await expect(cell).toContainText("Ada");
  await cell.dblclick();
  await page.getByRole("textbox", { name: "A2" }).fill("Grace");
  await page.getByRole("textbox", { name: "A2" }).press("Enter");

  await navigationButton(page, "Split").click();
  await expect(sourceEditor(page)).toContainText("@sheet Raw [csv]");
  await expect(sourceEditor(page)).toContainText("Grace,5");
});

test("resizes the preview iframe for the mobile panel", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#editor");
  await page.getByRole("tab", { name: "Preview", exact: true }).click();

  const iframe = page.locator('iframe[title="Rendered Cello workbook"]');
  await expect(iframe).toBeVisible();
  await expect
    .poll(async () => {
      const box = await iframe.boundingBox();
      return box?.height ?? 0;
    })
    .toBeGreaterThan(100);
});

test("applies saved table views in the rendered browser preview", async ({ page }) => {
  await openWorkbook(page, "@sheet Sales\n@view Large [default] | | @where >100 @sort desc |\n@header | City | Amount |\n| Madrid | 120 |\n| Bilbao | 80 |\n| Madrid | 300 |");
  const preview = page.frameLocator('iframe[title="Rendered Cello workbook"]').locator('.cello-sheet[data-sheet="Sales"]');
  await expect(page.getByRole("group", { name: "Preview controls" }).locator(".cello-view-count")).toHaveText("2 of 3 rows");
  await expect(preview.locator("tbody tr:not([hidden]) .cello-row-index")).toHaveText(["1", "4", "2"]);
  await page.getByRole("group", { name: "Preview controls" }).getByRole("combobox", { name: "Saved view" }).selectOption("");
  await expect(page.getByRole("group", { name: "Preview controls" }).locator(".cello-view-count")).toHaveText("3 rows");
  await expect(preview.locator("tbody tr:not([hidden]) .cello-row-index")).toHaveText(["1", "2", "3", "4"]);
  const controls = page.getByRole("group", { name: "Preview controls" });
  await controls.getByRole("button", { name: "Filter & sort" }).click();
  await page.getByRole("group", { name: "Preview column filters" }).getByRole("button", { name: "Filter column A", exact: true }).click();
  await page.getByRole("dialog", { name: "Filter column A" }).getByRole("textbox").fill("Bilbao");
  await expect(preview.locator("tbody tr:not([hidden]) .cello-row-index")).toHaveText(["1", "3"]);
  await expect(page.locator('iframe[title="Rendered Cello workbook"]')).toHaveAttribute("sandbox", "allow-same-origin");
});

test("downloads a standalone HTML workbook with its default view and working controls", async ({ page }) => {
  await openWorkbook(page, "@sheet Sales\n@view High [default] | | @where >10 @sort desc |\n@header | City | Amount |\n| Bilbao | 3 |\n| Madrid | 12 |\n| Cadiz | 30 |");
  const iframe = page.locator('iframe[title="Rendered Cello workbook"]');
  await expect(iframe).toHaveAttribute("sandbox", "allow-same-origin");
  const controls = page.getByRole("group", { name: "Preview controls" });
  await expect(controls.getByRole("combobox", { name: "Saved view" })).toHaveValue("High");
  await controls.getByRole("combobox", { name: "Saved view" }).selectOption("");
  await expect(controls.locator(".cello-view-count")).toHaveText("3 rows");

  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download HTML" }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toMatch(/\.html$/);
  const html = await readFile(await download.path(), "utf8");

  // Serve the exact downloaded bytes as their own document, with only the file's embedded CSP.
  const path = "/__standalone_cello_download.html";
  await page.route(`**${path}`, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: html }));
  await page.goto(path);
  const savedView = page.getByRole("combobox", { name: "Saved view" });
  const visibleRowIndices = page.locator(".cello-sheet.active tbody tr:not([hidden]) .cello-row-index");
  await expect(savedView).toHaveValue("High");
  await expect(visibleRowIndices).toHaveText(["1", "4", "3"]);
  await savedView.selectOption("");
  await expect(visibleRowIndices).toHaveText(["1", "2", "3", "4"]);
});

test("selects the sheet from the preview toolbar without scripting the iframe", async ({ page }) => {
  await openWorkbook(page, "@sheet One\n| First |\n@sheet Two\n| Second |");
  const frame = page.frameLocator('iframe[title="Rendered Cello workbook"]');
  const tabs = page.getByRole("tablist", { name: "Preview sheets" });
  await expect(tabs.getByRole("tab", { name: "One" })).toHaveAttribute("aria-selected", "true");
  await tabs.getByRole("tab", { name: "Two" }).click();
  await expect(frame.locator(".cello-sheet.active")).toContainText("Second");
  await expect(frame.locator("script")).toHaveCount(0);
});

// Start from an exact saved document, independent of contenteditable paste behavior.
async function openWorkbook(page: import("@playwright/test").Page, source: string) {
  await page.addInitScript((text) => {
    if (window === window.top) localStorage.setItem("cello-playground:v1", JSON.stringify({ source: text }));
  }, source);
  await page.goto("/#editor");
  await expect(sourceEditor(page).locator(".cm-line")).toHaveText(source.split("\n"));
}

function sourceEditor(page: import("@playwright/test").Page) {
  return page.locator('.cm-content[contenteditable="true"][aria-label="Cello source"]');
}

function navigationButton(page: import("@playwright/test").Page, name: string) {
  return page.getByRole("tablist", { name: "Workbook views" }).getByRole("tab", { name: name, exact: true });
}

test("saves visual rules using effective values without activating the preview view", async ({ page }) => {
  await openWorkbook(page, "@sheet Sales\n@header | Item | Amount |\n@defaults | | 11 |\n| Inherited | |\n| Formula | =6+7 |\n| Small | 2 |");
  await page.getByRole("tab", { name: "Visual", exact: true }).click();
  await page.getByRole("button", { name: "Filter & sort", exact: true }).click();
  await page.getByRole("button", { name: "Filter column B", exact: true }).click();
  const filter = page.locator(".celloVisualFilterPopover input");
  await filter.fill(">10");
  await filter.press("Escape");
  const grid = page.getByRole("grid");
  await expect(grid).toContainText("Inherited");
  await expect(grid).toContainText("Formula");
  await expect(grid).not.toContainText("Small");
  for (const name of ["New row", "New column", "Merge with left", "Merge with top"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeDisabled();
  }
  await page.getByRole("button", { name: "Save as view", exact: true }).click();
  await page.getByRole("textbox", { name: "View name" }).fill("Big");
  await page.getByRole("button", { name: "Save view", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "View", exact: true })).toHaveValue("Big");
  await page.getByRole("button", { name: "Filter & sort", exact: true }).click();
  await expect(page.getByRole("button", { name: "New row", exact: true })).toBeEnabled();
  await expect(grid).toContainText("Small");
  await navigationButton(page, "Split").click();
  await expect(sourceEditor(page)).toContainText("@view Big");
  const preview = page.frameLocator('iframe[title="Rendered Cello workbook"]').locator('.cello-sheet[data-sheet="Sales"]');
  await expect(page.getByRole("group", { name: "Preview controls" }).locator(".cello-view-count")).toHaveText("3 rows");
  await page.getByRole("group", { name: "Preview controls" }).getByRole("combobox", { name: "Saved view" }).selectOption("Big");
  await expect(page.getByRole("group", { name: "Preview controls" }).locator(".cello-view-count")).toHaveText("2 of 3 rows");
  await expect(preview.locator("tbody tr:not([hidden]) .cello-row-index")).toHaveText(["1", "2", "3"]);
});

for (const [format, body] of [
  ["csv", "name,amount\nAda[42],11\n^,3"],
  ["tsv", "name\tamount\nAda[42]\t11\n^\t3"],
  ["json", '[{"name":"Ada[42]","amount":11},{"name":"^","amount":3}]']
] as const) {
  test(`filters a ${format} sheet without changing the source`, async ({ page }) => {
    const source = `@sheet Data [${format}]\n${body}`;
    await openWorkbook(page, source);
    await page.getByRole("tab", { name: "Visual", exact: true }).click();
    await page.getByRole("button", { name: "Filter & sort", exact: true }).click();
    await page.getByRole("button", { name: "Filter column B", exact: true }).click();
    await page.locator(".celloVisualFilterPopover input").fill(">10");
    const grid = page.getByRole("grid");
    await expect(grid).toContainText("Ada[42]");
    await expect(grid).not.toContainText("^");
    await expect(page.getByRole("button", { name: "Save as view", exact: true })).toHaveCount(0);
    await navigationButton(page, "Split").click();
    await expect(sourceEditor(page).locator(".cm-line")).toHaveText(source.split("\n"));
  });
}

test("keeps a filtered source edit on its original cell until commit", async ({ page }) => {
  await openWorkbook(page, "@sheet D\n@view Yes [default] | @where =yes | |\n@header | Flag | Name |\n| yes | Alice |\n| yes | Bob |");
  await page.getByRole("tab", { name: "Visual", exact: true }).click();
  const first = page.getByRole("gridcell", { name: "A2", exact: true });
  await first.click();
  const bar = page.getByRole("textbox", { name: "Selected cell source" });
  await bar.selectText();
  await bar.pressSequentially("no");
  await expect(first.locator(".celloVisualCellDisplay")).toHaveText("yes");
  await bar.press("Escape");
  await expect(bar).toHaveValue("yes");
  await bar.selectText();
  await bar.pressSequentially("no");
  await page.getByRole("gridcell", { name: "B3", exact: true }).click();
  await expect(first).toHaveCount(0);
  await expect(page.getByRole("gridcell", { name: "A3", exact: true }).locator(".celloVisualCellDisplay")).toHaveText("yes");
  await navigationButton(page, "Split").click();
  await expect(sourceEditor(page).locator(".cm-line").nth(3)).toHaveText(/\|\s*no\s*\|\s*Alice\s*\|/);
});

test("uses visible text for exact matching and rejects merge markers in the visual editor", async ({ page }) => {
  await openWorkbook(page, "@sheet Sales\n@view Exact [default] | @where =Madrid | |\n@header | City | Amount |\n| *Madrid* | 120 |\n| Madrid | 90 |\n| Bilbao | 80 |");
  const preview = page.frameLocator('iframe[title="Rendered Cello workbook"]').locator('.cello-sheet[data-sheet="Sales"]');
  await expect(page.getByRole("group", { name: "Preview controls" }).locator(".cello-view-count")).toHaveText("2 of 3 rows");
  await expect(preview.locator("tbody tr:not([hidden]) .cello-row-index")).toHaveText(["1", "2", "3"]);
  await page.getByRole("tab", { name: "Visual", exact: true }).click();
  await expect(page.locator(".celloVisualViewCount")).toHaveText("2 of 3 rows");

  await page.getByRole("gridcell", { name: "B2", exact: true }).click();
  const bar = page.getByRole("textbox", { name: "Selected cell source" });
  await bar.fill("<");
  await bar.press("Enter");
  await expect(page.locator(".celloVisualCommandError")).toContainText("Turn off the active table view");
  await expect(page.getByRole("gridcell", { name: "B2", exact: true })).toContainText("120");
});

test("saves the literal pipe from a visual filter without changing its rule", async ({ page }) => {
  await openWorkbook(page, "@sheet Sales\n@header | City |\n| Madrid |\n| Bilbao |");
  await page.getByRole("tab", { name: "Visual", exact: true }).click();
  await page.getByRole("button", { name: "Filter & sort", exact: true }).click();
  await page.getByRole("button", { name: "Filter column A", exact: true }).click();
  const filter = page.locator(".celloVisualFilterPopover input");
  await filter.fill("Madrid | Bilbao");
  await filter.press("Escape");
  await page.getByRole("button", { name: "Save as view", exact: true }).click();
  await page.getByRole("textbox", { name: "View name" }).fill("Pipe");
  await page.getByRole("button", { name: "Save view", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "View", exact: true })).toHaveValue("Pipe");
  await navigationButton(page, "Split").click();
  await expect(sourceEditor(page)).toContainText('@whereq "Madrid | Bilbao"');
});

test("reports only current formula errors alongside parse diagnostics", async ({ page }) => {
  await openWorkbook(page, "@sheet Sales\n| =1/0 | =Missing | =1+ |");
  const items = page.locator(".diagnosticList li");
  await expect(items).toHaveCount(3);
  await expect(items.first()).toContainText("#DIV/0!");
  await sourceEditor(page).fill("@sheet Sales\n| =3+1 |");
  await expect(page.frameLocator('iframe[title="Rendered Cello workbook"]').locator("td.cello-wrap .cello-cell-content")).toHaveText(["4"]);
  await expect(page.locator(".diagnosticSummary strong")).toHaveText("No issues");
});

test("keeps a single click on the intended cell when leaving a wrapped header", async ({ page }) => {
  await openWorkbook(page, (await readFile("docs/examples/layout_controls.cel", "utf8")).trimEnd());
  await page.getByRole("tab", { name: "Visual", exact: true }).click();
  const cell = (name: string) => page.getByRole("gridcell", { name, exact: true });
  const header = await cell("A1").boundingBox();
  await cell("C2").click();
  await expect(page.locator("td[aria-selected=true]")).toHaveCount(1);
  await expect(cell("C2")).toHaveClass(/activeCell/);
  expect(await cell("A1").boundingBox()).toEqual(header);
  await page.getByRole("textbox", { name: "Selected cell source" }).fill("Changed");
  await expect(cell("C2").locator(".celloVisualCellDisplay")).toHaveText("Changed");
  await expect(cell("C3")).toContainText("Fit columns");
  await cell("B2").dragTo(cell("C3"));
  await expect(page.locator("td[aria-selected=true]")).toHaveCount(4);
  await cell("B2").click();
  await cell("C3").click({ modifiers: ["Shift"] });
  await expect(page.locator("td[aria-selected=true]")).toHaveCount(4);
});

test("sizes rows from displayed values and preserves fixed widths in preview", async ({ page }) => {
  const long = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron";
  await openWorkbook(
    page,
    `@sheet D [columns:fit]\n@header | Id | V | Notes[width:100px] |\n| 1 | =SUM(1,2,3,4,5,6,7,8,9,10,11,12) | ok |\n| 2 | 23 | ${long} |\n[ellipsis] | 3 | 42 | ${long} |\n[ellipsis][height:2] | 4 | 1 | ${long} |\n[wrap][height:2] | 5 | 1 | ${long} |`
  );
  const preview = page.frameLocator('iframe[title="Rendered Cello workbook"]').locator("tbody tr");
  const width = await preview
    .nth(3)
    .locator("td")
    .last()
    .evaluate((el) => el.getBoundingClientRect().width);
  expect(width).toBeCloseTo(116, -1);
  await page.getByRole("tab", { name: "Visual", exact: true }).click();
  const formula = page.getByRole("gridcell", { name: "B2", exact: true });
  await expect(formula.locator(".celloVisualCellDisplay")).toHaveText("78");
  const rows = page.locator("tbody tr[role=row]");
  const heights = () => rows.evaluateAll((elements) => elements.map((row) => row.getBoundingClientRect().height));
  const initial = await heights();
  expect(initial[2]).toBeGreaterThan(initial[1]! * 2);
  expect(initial[4]).toBeGreaterThan(initial[3]!);
  expect(initial[4]).toBeLessThan(initial[2]!);
  expect(initial[5]).toEqual(initial[4]);
  const wrapped = page.getByRole("gridcell", { name: "C6", exact: true }).locator(".celloVisualWrappedContent");
  expect(await wrapped.evaluate((el) => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight))).toBe(2);
  await formula.click();
  expect(await heights()).toEqual(initial);
  await page.keyboard.press("F2");
  await page.keyboard.press("Escape");
  await page.getByRole("gridcell", { name: "C3", exact: true }).click();
  expect(await heights()).toEqual(initial);
});

test("keeps fit widths stable across a title and repeated headers", async ({ page }) => {
  await openWorkbook(page, "@sheet D\n| Title | < |\n@header | Name[width:80px] | Id |\n| test | 1 |\n@header | Name[fit] | Id |\n| alpha beta gamma delta epsilon | 2 |");
  await page.getByRole("tab", { name: "Visual", exact: true }).click();
  const target = page.getByRole("gridcell", { name: "B5", exact: true });
  await target.scrollIntoViewIfNeeded();
  const before = await target.boundingBox();
  await target.click();
  await expect(target).toHaveClass(/activeCell/);
  expect(await target.boundingBox()).toEqual(before);
  await page.keyboard.press("ArrowLeft");
  await page.getByRole("button", { name: "Fit", exact: true }).click();
  await navigationButton(page, "Split").click();
  await expect(sourceEditor(page)).toContainText("Name[width:80px]");
  await expect(sourceEditor(page)).not.toContainText("Name[fit]");
});

test("opens local files and examples from the landing page", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Markdown for spreadsheets." })).toBeVisible();
  await page.getByRole("button", { name: "Examples", exact: true }).click();
  await expect(page.getByRole("button", { name: "Choose example" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reset example" })).toBeVisible();
  await page.getByRole("button", { name: "Cello home" }).click();
  await page.getByLabel("Choose a .cel or .cello file").setInputFiles({ name: "local.cel", mimeType: "text/plain", buffer: Buffer.from("| A B | 2 |") });
  await expect(page.locator(".celloWorkbenchFileName")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reset example" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Source", exact: true }).click();
  await page.getByRole("button", { name: "Collapse" }).click();
  await expect(sourceEditor(page)).toContainText("|A B|2|");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download .cel" }).click();
  expect((await download).suggestedFilename()).toBe("local.cel");
  await expect(page.locator("iframe")).toHaveCount(0);
  await page.getByRole("tab", { name: "Preview", exact: true }).click();
  await expect(page.locator('iframe[title="Rendered Cello workbook"]')).toBeVisible();
  await expect(sourceEditor(page)).toHaveCount(0);
});

test("opens and exports a mixed-case .cello file from the landing drop target", async ({ page }) => {
  await page.goto("/");
  const name = "budget.CeLLo";
  const source = "@sheet Budget\n| =2+3 |";
  const transfer = await page.evaluateHandle(
    ({ name, source }) => {
      const data = new DataTransfer();
      data.items.add(new File([source], name, { type: "text/plain" }));
      return data;
    },
    { name, source }
  );
  await page.locator(".playgroundLanding").dispatchEvent("drop", { dataTransfer: transfer });
  await expect(page.locator(".celloWorkbenchFileName")).toHaveCount(0);
  await page.getByRole("tab", { name: "Source", exact: true }).click();
  const sourceDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download .CeLLo" }).click();
  expect((await sourceDownload).suggestedFilename()).toBe(name);
  await page.getByRole("tab", { name: "Preview", exact: true }).click();
  await expect(page.frameLocator('iframe[title="Rendered Cello workbook"]').getByText("5", { exact: true })).toBeVisible();
  const htmlDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download HTML" }).click();
  expect((await htmlDownload).suggestedFilename()).toBe("budget.html");
});

test("keeps all four view segments aligned and puts sheet tabs above the mobile preview", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#editor");
  await page.getByRole("tab", { name: "Preview", exact: true }).click();
  const tabs = page.getByRole("tablist", { name: "Workbook views" });
  await expect(tabs.getByRole("tab")).toHaveText(["Source", "Preview", "Split", "Visual"]);
  const boxes = await tabs.getByRole("tab").evaluateAll((buttons) =>
    buttons.map((button) => {
      const rect = button.getBoundingClientRect();
      return { top: rect.top, width: rect.width };
    })
  );
  expect(Math.max(...boxes.map((box) => box.top)) - Math.min(...boxes.map((box) => box.top))).toBeLessThan(2);
  expect(Math.max(...boxes.map((box) => box.width)) - Math.min(...boxes.map((box) => box.width))).toBeLessThan(2);
  const sheets = page.getByRole("tablist", { name: "Preview sheets" });
  await expect(sheets).toBeVisible();
  const frame = page.locator('iframe[title="Rendered Cello workbook"]');
  const sheetBox = await sheets.boundingBox();
  const frameBox = await frame.boundingBox();
  if (!sheetBox || !frameBox) throw new Error("Missing preview layout");
  expect(sheetBox.y + sheetBox.height).toBeLessThanOrEqual(frameBox.y + 2);
  expect(frameBox.width).toBeGreaterThan(300);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(392);
});

test("shows only the active ribbon section in a narrow visual editor", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#editor/visual");
  const sections = page.getByRole("group", { name: "Toolbar sections" });
  await expect(sections).toBeVisible();
  await expect(sections.getByRole("button", { name: "Text", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Bold", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "New row", exact: true })).toBeHidden();
  await sections.getByRole("button", { name: "Table", exact: true }).click();
  await expect(page.getByRole("button", { name: "New row", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Bold", exact: true })).toBeHidden();
  const toolbar = page.getByRole("region", { name: "Visual editor toolbar" });
  await expect(toolbar.getByText("Global", { exact: true })).toBeVisible();
  await expect(toolbar.getByText("Col", { exact: true })).toBeVisible();
  await expect(toolbar.getByText("Row", { exact: true })).toBeVisible();
  const colFit = await toolbar.getByRole("button", { name: "Fit", exact: true }).boundingBox();
  const rowWrap = await toolbar.getByRole("button", { name: "Wrap", exact: true }).boundingBox();
  expect(colFit && rowWrap && Math.abs(colFit.y - rowWrap.y)).toBeLessThan(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await sections.getByRole("button", { name: "Views", exact: true }).click();
  await expect(toolbar.getByRole("combobox", { name: "View", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Filter & sort", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "New row", exact: true })).toBeHidden();
  await sections.getByRole("button", { name: "Cell", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Modifiers", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Selected cell source", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Filter & sort", exact: true })).toBeHidden();
  await page.setViewportSize({ width: 1400, height: 900 });
  await expect(sections).toBeHidden();
  await expect(page.getByRole("button", { name: "Bold", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "New row", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Filter & sort", exact: true })).toBeVisible();
});

test("keeps preview sheets in a horizontally scrolling strip below filter controls on desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const names = Array.from({ length: 20 }, (_, index) => `Long sheet name number ${index + 1}`);
  await page.addInitScript(
    (source) => {
      if (window === window.top) localStorage.setItem("cello-playground:v1", JSON.stringify({ source }));
    },
    names.map((name) => `@sheet ${name}\n| Value |`).join("\n")
  );
  await page.goto("/#editor");
  await page.getByRole("tab", { name: "Preview", exact: true }).click();
  const tabs = page.getByRole("tablist", { name: "Preview sheets" });
  const controls = page.getByRole("group", { name: "Preview controls" });
  await expect(tabs.getByRole("tab")).toHaveCount(names.length);
  const tabBox = await tabs.boundingBox();
  const controlBox = await controls.boundingBox();
  if (!tabBox || !controlBox) throw new Error("Missing preview toolbar");
  expect(tabBox.y).toBeGreaterThanOrEqual(controlBox.y + controlBox.height);
  expect(await tabs.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  expect(
    await tabs
      .getByRole("tab")
      .first()
      .evaluate((element) => element.getBoundingClientRect().width)
  ).toBeLessThanOrEqual(161);
  await tabs.getByRole("tab", { name: names[19], exact: true }).click();
  await expect(tabs.getByRole("tab", { name: names[19], exact: true })).toHaveAttribute("aria-selected", "true");
});

test("preserves preview toolbar geometry across sheets and filtering states", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openWorkbook(page, "@sheet One\n@header | Item |\n| A |\n@sheet Two\n@view Long saved view [default] | @where A |\n| A |\n| B |\n@sheet Three\n| Madrid | 1 |\n| ^ | 2 |");
  await page.getByRole("tab", { name: "Preview", exact: true }).click();
  const tabs = page.getByRole("tablist", { name: "Preview sheets" });
  const controls = page.getByRole("group", { name: "Preview controls" });
  const geometry = () =>
    controls.locator("button, select, .cello-view-count").evaluateAll((elements) =>
      elements.map((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return [x, y, width, height].map(Math.round);
      })
    );
  await expect(tabs.getByRole("tab", { name: "One", exact: true })).toHaveAttribute("aria-selected", "true");
  const initial = await geometry();
  const tabPosition = await tabs.boundingBox();
  await tabs.getByRole("tab", { name: "Two", exact: true }).click();
  await expect(controls.getByRole("combobox", { name: "Saved view" })).toHaveValue("Long saved view");
  expect(await geometry()).toEqual(initial);
  expect(await tabs.boundingBox()).toEqual(tabPosition);
  await controls.getByRole("button", { name: "Filter & sort" }).click();
  expect(await geometry()).toEqual(initial);
  expect(await tabs.boundingBox()).toEqual(tabPosition);
  await tabs.getByRole("tab", { name: "Three", exact: true }).click();
  const filter = controls.getByRole("button", { name: "Filter & sort" });
  await expect(filter).toHaveAttribute("aria-disabled", "true");
  await expect(filter).toHaveAttribute("title", /vertical merges/);
  expect(await geometry()).toEqual(initial);
  expect(await tabs.boundingBox()).toEqual(tabPosition);
});

test("reports the visual selection dimensions in the workbench status bar", async ({ page }) => {
  await openWorkbook(page, "@sheet One\n| A | B | C |\n| D | E | F |");
  await page.getByRole("tab", { name: "Visual", exact: true }).click();
  const summary = page.locator(".celloSelectionCount");
  await page.getByRole("gridcell", { name: "A1", exact: true }).click();
  await expect(summary).toHaveCount(0);
  await page.keyboard.press("Shift+ArrowRight");
  await expect(summary).toHaveText("2 cells · 2 columns");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(summary).toHaveText("4 cells · 2 rows · 2 columns");
  await page.getByRole("gridcell", { name: "B2", exact: true }).click();
  await expect(summary).toHaveCount(0);
  await page.getByRole("tab", { name: "Preview", exact: true }).click();
  await expect(summary).toHaveCount(0);
});

test("reviews the infrastructure diff and opens the linked workbook", async ({ page }) => {
  await page.goto("/");
  const costs = page.getByRole("table", { name: "Infrastructure costs" });
  await expect(costs.getByRole("row", { name: "Total 38 456" })).toBeVisible();
  await page.getByRole("button", { name: "Apply change" }).click();
  await expect(costs.getByRole("row", { name: "Total 43 516" })).toBeVisible();
  await expect(page.locator(".demoSource")).toContainText("| Vercel | 25 |");
  await page.getByRole("button", { name: "Undo change" }).click();
  await expect(costs.getByRole("row", { name: "Total 38 456" })).toBeVisible();
  await page.getByRole("link", { name: "Try an example" }).click();
  await expect(page).toHaveURL(/#example\/infrastructure$/);
  await expect(sourceEditor(page)).toContainText("=SUM(Annual)");
  await page.reload();
  await expect(page.getByText("infrastructure.cel", { exact: true })).toBeVisible();
  await expect(page.frameLocator('iframe[title="Rendered Cello workbook"]').locator(".cello-workbook")).toContainText("456");
});

test("shared examples preserve the stored draft until the first edit", async ({ page }) => {
  await page.addInitScript(() => {
    if (window === window.top) localStorage.setItem("cello-playground:v1", JSON.stringify({ exampleId: "basic", source: "| Draft |" }));
  });
  await page.goto("/#example/infrastructure");
  await expect(sourceEditor(page)).toContainText("@sheet Infrastructure");
  expect(await page.evaluate(() => localStorage.getItem("cello-playground:v1"))).toContain("Draft");
  await page.getByRole("button", { name: "Choose example" }).click();
  await page.getByRole("option", { name: "regional_plan.cel", exact: true }).click();
  await expect(page).toHaveURL(/#example\/regional-plan$/);
  await expect(sourceEditor(page)).toContainText("@sheet Regions");
  await sourceEditor(page).fill("| New draft |");
  await expect(page).toHaveURL(/#editor$/);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("cello-playground:v1"))).toContain("New draft");
});

test("shows the landing showcase and opens its example", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Markdown for spreadsheets." })).toBeVisible();
  await expect(page.getByRole("region", { name: "Discover Cello" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "One file. Three ways to work." })).toBeVisible();
  await page.getByRole("link", { name: "Try this example" }).click();
  await expect(page.getByText("feature_showcase.cel", { exact: true })).toBeVisible();
});

test("centers the four navigation buttons with the logo and separates them from the main panel", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const logo = page.getByRole("button", { name: "Cello home" }).locator(".brandLogo");
  await expect(logo).toBeVisible();
  const logoBox = await logo.boundingBox();
  const panel = await page.locator(".playgroundLanding").boundingBox();
  if (!logoBox || !panel) throw new Error("Missing navbar layout");
  const buttons = page.getByRole("navigation", { name: "Playground navigation" }).locator(".topbarNavButton");
  await expect(buttons).toHaveCount(4);
  for (const button of await buttons.all()) {
    const box = await button.boundingBox();
    if (!box) throw new Error("Missing navigation button");
    expect(Math.abs(box.y + box.height / 2 - logoBox.y - logoBox.height / 2)).toBeLessThan(2);
    expect(panel.y - box.y - box.height).toBeGreaterThan(4);
  }
  await page.getByRole("button", { name: "Syntax", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Syntax reference" })).toBeVisible();
  await expect(page.locator(".playgroundLanding")).toBeVisible();
});

test("shows the syntax cheat sheet alone on mobile and dismisses it without losing the workbook", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#example/infrastructure");
  const syntax = page.getByRole("button", { name: "Syntax", exact: true });
  const panel = page.getByRole("complementary", { name: "Syntax reference" });
  await expect(sourceEditor(page)).toContainText("@sheet Infrastructure");
  await syntax.click();
  await expect(syntax).toHaveAttribute("aria-expanded", "true");
  await expect(syntax).toHaveCSS("background-color", "rgb(231, 102, 47)");
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Syntax", exact: true })).toBeVisible();
  await expect(page.locator(".celloWorkbench")).toBeHidden();
  await expect(panel.getByRole("heading", { name: "Saved views, filters and sorting" })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "External data files" })).toBeVisible();
  await expect(panel.getByRole("link", { name: "Open syntax guide" })).toHaveAttribute("href", /docs\/SYNTAX\.md$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await syntax.click();
  await expect(syntax).toHaveAttribute("aria-expanded", "false");
  await expect(panel).toHaveCount(0);
  await expect(sourceEditor(page)).toContainText("@sheet Infrastructure");
  await syntax.click();
  await panel.getByRole("button", { name: "Close syntax" }).click();
  await expect(page.locator(".celloWorkbench")).toBeVisible();
  await syntax.click();
  await page.getByRole("button", { name: "Choose example" }).click();
  await page.getByRole("option", { name: "basic.cel", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Choose example" })).toHaveText("basic.cel");
  await syntax.click();
  await page.getByRole("button", { name: "Cello home" }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator(".playgroundLanding")).toBeVisible();
  await syntax.click();
  await expect(page.locator(".playgroundLanding")).toBeHidden();
  await page.getByRole("button", { name: "Examples", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator(".celloWorkbench")).toBeVisible();
});

test("centers the mode switch, keeps source actions inside the editor, and puts mobile examples below navigation", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 900 });
  await page.goto("/#example/infrastructure");
  const workbench = page.locator(".celloWorkbench");
  const tabs = page.getByRole("tablist", { name: "Workbook views" });
  const pane = page.locator(".editorPane");
  await expect(pane.locator(".paneTitle")).toHaveCount(0);
  const actions = page.locator(".editorPane .editorActions");
  const example = page.getByRole("button", { name: "Choose example" });
  await expect(example).toHaveText("infrastructure.cel");
  await expect(page.locator(".celloWorkbenchFileName")).toHaveCount(0);
  for (const width of [960, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const [workbenchBox, tabsBox, paneBox, actionsBox] = await Promise.all([workbench.boundingBox(), tabs.boundingBox(), pane.boundingBox(), actions.boundingBox()]);
    if (!workbenchBox || !tabsBox || !paneBox || !actionsBox) throw new Error("Missing editor layout");
    expect(Math.abs(workbenchBox.x + workbenchBox.width / 2 - tabsBox.x - tabsBox.width / 2)).toBeLessThan(2);
    expect(actionsBox.y - paneBox.y).toBeLessThan(12);
    expect(Math.abs(paneBox.x + paneBox.width - actionsBox.x - actionsBox.width)).toBeLessThan(16);
    if (width === 390) {
      const exampleBox = await example.boundingBox();
      const syntaxBox = await page.getByRole("button", { name: "Syntax", exact: true }).boundingBox();
      const bylawsBox = await page.getByRole("link", { name: "BYLAWS", exact: true }).boundingBox();
      if (!exampleBox || !syntaxBox || !bylawsBox) throw new Error("Missing mobile navigation");
      const buttonGap = bylawsBox.x - syntaxBox.x - syntaxBox.width;
      const exampleGap = exampleBox.y - syntaxBox.y - syntaxBox.height;
      const panelGap = workbenchBox.y - exampleBox.y - exampleBox.height;
      expect(buttonGap).toBeGreaterThan(0);
      expect(Math.abs(exampleGap - buttonGap)).toBeLessThan(2);
      expect(Math.abs(panelGap - buttonGap)).toBeLessThan(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  }
  await page.setViewportSize({ width: 320, height: 844 });
  await tabs.getByRole("tab", { name: "Visual", exact: true }).click();
  await expect(page.getByRole("grid", { name: "Visual spreadsheet editor" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("places landing features above the three compact examples and adapts their columns", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const samples = page.locator(".landingExamplePanes > section");
  await expect(samples).toHaveCount(3);
  await expect(samples.first()).toContainText("=Units*Price");
  await expect(samples.first()).toContainText("Atlas");
  await expect(samples.nth(1)).toContainText("Atlas");
  await expect(samples.nth(1)).toContainText("€2,310");
  await expect(samples.last()).toContainText("€2,310");
  await expect(samples.last().locator(".landingEditingValue")).toHaveText("=Units*Price");
  await expect(samples.last().locator(".landingEditCaret")).toBeVisible();
  const positions = () => samples.evaluateAll((elements) => elements.map((element) => Math.round(element.getBoundingClientRect().top)));
  const wide = await positions();
  expect(new Set(wide).size).toBe(1);
  const features = await page.locator(".landingFeatures").boundingBox();
  const example = await page.locator(".landingExample").boundingBox();
  if (!features || !example) throw new Error("Missing landing layout");
  expect(features.y + features.height).toBeLessThanOrEqual(example.y);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(new Set(await positions()).size).toBe(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(392);
});

test("follows the system theme until a preference is saved and keeps preview styling local", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/#example/infrastructure");
  const toggle = page.getByRole("switch", { name: "Dark theme" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await navigationButton(page, "Preview").click();
  const workbook = page.frameLocator(".celloPreviewFrame").locator(".cello-workbook");
  await expect(workbook).toHaveCSS("color", "rgb(241, 238, 234)");
  await toggle.click();
  await expect(workbook).toHaveCSS("color", "rgb(17, 24, 39)");
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
});

test("commits partial modifiers and defaults without editing the header", async ({ page }) => {
  await openWorkbook(page, "@sheet Sales\n@header | Item | Amount |\n@defaults | Pending | 11 |\n| Madrid | 2 |");
  await navigationButton(page, "Visual").click();
  const defaults = page.getByRole("textbox", { name: "Defaults A", exact: true });
  await defaults.selectText();
  await defaults.pressSequentially("Queued");
  await defaults.press("Enter");
  await page.locator(".celloVisualGrid td").filter({ hasText: "Madrid" }).first().click();
  const modifiers = page.getByRole("textbox", { name: "Modifiers", exact: true });
  await modifiers.pressSequentially("[bold]");
  await modifiers.press("Enter");
  await navigationButton(page, "Source").click();
  await expect(page.locator(".cm-content")).toContainText("Madrid[bold]");
  await expect(page.locator(".cm-content")).toContainText("Queued");
  await expect(page.locator(".cm-content")).toContainText("Item");
});

test("undoes a color gesture in one step without clicking the grid again", async ({ page }) => {
  await openWorkbook(page, "@sheet Colors\n| Madrid |");
  await navigationButton(page, "Visual").click();
  const mods = page.getByRole("textbox", { name: "Modifiers", exact: true });
  const text = page.getByRole("button", { name: "Text color", exact: true });
  await text.click();
  await page.getByRole("button", { name: "#e63746", exact: true }).click();
  await expect(mods).toHaveValue("[color:#e63746]");
  await text.focus();
  await page
    .locator('input[type="color"]')
    .first()
    .evaluate((node: HTMLInputElement) => {
      for (const value of ["#aaaabb", "#aabbcc", "#abcdef"]) {
        node.value = value;
        node.dispatchEvent(new Event("input", { bubbles: true }));
      }
      node.dispatchEvent(new Event("change", { bubbles: true }));
    });
  await expect(mods).toHaveValue("[color:#abcdef]");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(mods).toHaveValue("[color:#e63746]");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(mods).toHaveValue("[color:#abcdef]");
});

test("clears overrides back to a live default and edits numeric display", async ({ page }) => {
  await openWorkbook(page, "@sheet Infrastructure\n@header |Service|Monthly|Annual|\n|Vercel|20|=Monthly*12|");
  await navigationButton(page, "Visual").click();
  const defaults = page.getByRole("textbox", { name: "Defaults C", exact: true });
  await defaults.fill("=Monthly*10");
  await defaults.press("Enter");
  const annual = page.getByRole("gridcell", { name: "C2", exact: true });
  await annual.click();
  await page.keyboard.press("Delete");
  await expect(annual.locator(".celloVisualCellDisplay")).toHaveText("200");
  await page.getByRole("gridcell", { name: "B2", exact: true }).click();
  const unit = page.getByRole("button", { name: "Unit", exact: true });
  const digits = page.getByRole("button", { name: "Digits", exact: true });
  const display = page.getByRole("gridcell", { name: "B2", exact: true }).locator(".celloVisualCellDisplay");
  await unit.click();
  await page.getByRole("button", { name: "€", exact: true }).click();
  await digits.click();
  const field = page.getByRole("textbox", { name: "Digits" });
  await field.fill("101");
  await expect(page.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();
  await field.fill("2");
  await page.getByRole("button", { name: "Increase decimals" }).click();
  await expect(field).toHaveValue("3");
  await page.getByRole("button", { name: "Decrease decimals" }).click();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(display).toHaveText("€20.00");
  await unit.click();
  await page.getByRole("button", { name: "Default · No unit" }).click();
  await expect(display).toHaveText("20.00");
  await digits.click();
  await page.getByRole("dialog", { name: "Digits" }).getByRole("button", { name: "Default" }).click();
  await expect(display).toHaveText("20");
  await expect(annual.locator(".celloVisualCellDisplay")).toHaveText("200");
});
test("unmerges and removes cells through the visual table tools", async ({ page }) => {
  await openWorkbook(page, "@sheet Sales\n|Item|<|Notes|\n|A|2|B|");
  await navigationButton(page, "Visual").click();
  const cell = (name: string) => page.getByRole("gridcell", { name, exact: true });
  await cell("A1").click();
  await page.getByRole("button", { name: "Unmerge", exact: true }).click();
  await cell("B1").click();
  await page.getByRole("button", { name: "Remove column", exact: true }).click();
  await expect(cell("B1").locator(".celloVisualCellDisplay")).toHaveText("Notes");
  await cell("A1").click();
  await page.getByRole("button", { name: "Remove row", exact: true }).click();
  await expect(cell("A1").locator(".celloVisualCellDisplay")).toHaveText("A");
});
