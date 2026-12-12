import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("loads the playground and renders the workbook preview", async ({ page }) => {
  await page.goto("/");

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

  await page.goto("/#editor");
  await expect(page.getByRole("grid", { name: "Visual spreadsheet editor" })).toBeVisible();
  expect(sourceModuleRequests).toEqual([]);

  await navigationButton(page, "Source").click();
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

  await page.getByRole("button", { name: "Visual editor", exact: true }).click();
  await page.getByRole("gridcell", { name: "A1", exact: true }).click();
  await page.getByRole("textbox", { name: "Selected cell source" }).fill("Visual edit");
  await navigationButton(page, "Source").click();
  await expect(editor).toContainText("Visual edit");

  await editor.click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toContainText("Visual edit");
});

test("rejects stale preview work and exposes invalid source in source and visual modes", async ({ page }) => {
  await page.goto("/");
  const editor = sourceEditor(page);
  await editor.fill("@sheet Rapid\n| Old |");
  await editor.fill("@sheet Rapid\n| Latest |");

  const preview = page.frameLocator('iframe[title="Rendered Cello workbook"]');
  await expect(preview.locator(".cello-workbook")).toContainText("Latest");
  await expect(preview.locator(".cello-workbook")).not.toContainText("Old");

  await editor.fill("@sheet Duplicate\n| A |\n@sheet Duplicate\n| B |");
  await expect(page.getByRole("list", { name: "Diagnostics" })).toBeVisible();
  await page.getByRole("button", { name: "Visual editor", exact: true }).click();
  await expect(page.getByRole("status")).toContainText(/duplicate/i);
});

test("copies the selected sheet in preview order without copying filtered-out rows", async ({ browserName, page }) => {
  test.skip(browserName !== "chromium", "Clipboard permission coverage is required in Chromium.");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await sourceEditor(page).fill(
    "@sheet One\n| First |\n\n@sheet Two [columns:fit]\n@view High [default] | | @where >10 @sort desc |\n@header | City | Amount |\n| Bilbao | 3 |\n| Madrid | 12 |\n| Cadiz | 30 |"
  );

  await page.getByRole("button", { name: "Visual editor", exact: true }).click();
  await page.getByRole("tab", { name: "Two" }).click();
  await navigationButton(page, "Source").click();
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
  await page.goto("/");
  await sourceEditor(page).fill("@sheet Raw [csv]\nname,amount\nAda,5");
  await page.getByRole("button", { name: "Visual editor", exact: true }).click();

  const cell = page.getByRole("gridcell", { name: "A2" });
  await expect(cell).toContainText("Ada");
  await cell.dblclick();
  await page.getByRole("textbox", { name: "A2" }).fill("Grace");
  await page.getByRole("textbox", { name: "A2" }).press("Enter");

  await navigationButton(page, "Source").click();
  await expect(sourceEditor(page)).toContainText("@sheet Raw [csv]");
  await expect(sourceEditor(page)).toContainText("Grace,5");
});

test("resizes the preview iframe for the mobile panel", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("tab", { name: "Preview" }).click();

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
  await page.goto("/");
  await sourceEditor(page).fill("@sheet Sales\n@view Large [default] | | @where >100 @sort desc |\n@header | City | Amount |\n| Madrid | 120 |\n| Bilbao | 80 |\n| Madrid | 300 |");
  const preview = page.frameLocator('iframe[title="Rendered Cello workbook"]').locator('.cello-sheet[data-sheet="Sales"]');
  await expect(page.getByRole("group", { name: "Preview controls" }).locator(".cello-view-count")).toHaveText("2 of 3 rows");
  await expect(preview.locator("tbody tr:not([hidden]) .cello-row-index")).toHaveText(["1", "4", "2"]);
  await page.getByRole("group", { name: "Preview controls" }).getByRole("combobox", { name: "Saved view" }).selectOption("");
  await expect(page.getByRole("group", { name: "Preview controls" }).locator(".cello-view-count")).toHaveText("3 rows");
  await expect(preview.locator("tbody tr:not([hidden]) .cello-row-index")).toHaveText(["1", "2", "3", "4"]);
  const controls = page.getByRole("group", { name: "Preview controls" });
  await controls.getByRole("button", { name: "Filter & sort" }).click();
  await controls.getByRole("textbox", { name: "Filter column A" }).fill("Bilbao");
  await expect(preview.locator("tbody tr:not([hidden]) .cello-row-index")).toHaveText(["1", "3"]);
  await expect(page.locator('iframe[title="Rendered Cello workbook"]')).toHaveAttribute("sandbox", "allow-same-origin");
});

test("downloads a standalone HTML workbook with its default view and working controls", async ({ page }) => {
  await page.goto("/");
  await sourceEditor(page).fill("@sheet Sales\n@view High [default] | | @where >10 @sort desc |\n@header | City | Amount |\n| Bilbao | 3 |\n| Madrid | 12 |\n| Cadiz | 30 |");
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
  await page.goto("/");
  await sourceEditor(page).fill("@sheet One\n| First |\n@sheet Two\n| Second |");
  const frame = page.frameLocator('iframe[title="Rendered Cello workbook"]');
  const selector = page.getByRole("combobox", { name: "Preview sheet" });
  await expect(selector).toHaveValue("One");
  await selector.selectOption("Two");
  await expect(frame.locator(".cello-sheet.active")).toContainText("Second");
  await expect(frame.locator("script")).toHaveCount(0);
});

function sourceEditor(page: import("@playwright/test").Page) {
  return page.locator('.cm-content[contenteditable="true"][aria-label="Cello source"]');
}

function navigationButton(page: import("@playwright/test").Page, name: string) {
  return page.getByRole("navigation", { name: "Playground navigation" }).getByRole("button", { name, exact: true });
}

test("saves visual rules using effective values without activating the preview view", async ({ page }) => {
  await page.goto("/");
  await sourceEditor(page).fill("@sheet Sales\n@header | Item | Amount |\n@defaults | | 11 |\n| Inherited | |\n| Formula | =6+7 |\n| Small | 2 |");
  await page.getByRole("button", { name: "Visual editor", exact: true }).click();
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
  await expect(page.getByRole("combobox", { name: "Saved view" })).toHaveValue("Big");
  await page.getByRole("button", { name: "Filter & sort", exact: true }).click();
  await expect(page.getByRole("button", { name: "New row", exact: true })).toBeEnabled();
  await expect(grid).toContainText("Small");
  await navigationButton(page, "Source").click();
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
    // Start from an exact saved document, independent of contenteditable paste behavior.
    await page.addInitScript((text) => {
      if (window === window.top) localStorage.setItem("cello-playground:v1", JSON.stringify({ source: text }));
    }, source);
    await page.goto("/");
    const lines = sourceEditor(page).locator(".cm-line");
    await expect(lines).toHaveText(source.split("\n"));
    await page.getByRole("button", { name: "Visual editor", exact: true }).click();
    await page.getByRole("button", { name: "Filter & sort", exact: true }).click();
    await page.getByRole("button", { name: "Filter column B", exact: true }).click();
    await page.locator(".celloVisualFilterPopover input").fill(">10");
    const grid = page.getByRole("grid");
    await expect(grid).toContainText("Ada[42]");
    await expect(grid).not.toContainText("^");
    await expect(page.getByRole("button", { name: "Save as view", exact: true })).toHaveCount(0);
    await navigationButton(page, "Source").click();
    await expect(lines).toHaveText(source.split("\n"));
  });
}

test("uses visible text for exact matching and rejects merge markers in the visual editor", async ({ page }) => {
  await page.goto("/");
  await sourceEditor(page).fill("@sheet Sales\n@view Exact [default] | @where =Madrid | |\n@header | City | Amount |\n| *Madrid* | 120 |\n| Madrid | 90 |\n| Bilbao | 80 |");
  const preview = page.frameLocator('iframe[title="Rendered Cello workbook"]').locator('.cello-sheet[data-sheet="Sales"]');
  await expect(page.getByRole("group", { name: "Preview controls" }).locator(".cello-view-count")).toHaveText("2 of 3 rows");
  await expect(preview.locator("tbody tr:not([hidden]) .cello-row-index")).toHaveText(["1", "2", "3"]);
  await page.getByRole("button", { name: "Visual editor", exact: true }).click();
  await expect(page.locator(".celloVisualViewCount")).toHaveText("2 of 3 rows");

  await page.getByRole("gridcell", { name: "B2", exact: true }).click();
  await page.getByRole("textbox", { name: "Selected cell source" }).fill("<");
  await expect(page.locator(".celloVisualCommandError")).toContainText("Turn off the active table view");
  await expect(page.getByRole("gridcell", { name: "B2", exact: true })).toContainText("120");
});

test("saves the literal pipe from a visual filter without changing its rule", async ({ page }) => {
  await page.goto("/");
  await sourceEditor(page).fill("@sheet Sales\n@header | City |\n| Madrid |\n| Bilbao |");
  await page.getByRole("button", { name: "Visual editor", exact: true }).click();
  await page.getByRole("button", { name: "Filter & sort", exact: true }).click();
  await page.getByRole("button", { name: "Filter column A", exact: true }).click();
  const filter = page.locator(".celloVisualFilterPopover input");
  await filter.fill("Madrid | Bilbao");
  await filter.press("Escape");
  await page.getByRole("button", { name: "Save as view", exact: true }).click();
  await page.getByRole("textbox", { name: "View name" }).fill("Pipe");
  await page.getByRole("button", { name: "Save view", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Saved view" })).toHaveValue("Pipe");
  await navigationButton(page, "Source").click();
  await expect(sourceEditor(page)).toContainText('@whereq "Madrid | Bilbao"');
});

test("reports only current formula errors alongside parse diagnostics", async ({ page }) => {
  await page.goto("/");
  await sourceEditor(page).fill("@sheet Sales\n| =1/0 | =Missing | =1+ |");
  const items = page.locator(".diagnosticList li");
  await expect(items).toHaveCount(3);
  await expect(items.first()).toContainText("#DIV/0!");
  await sourceEditor(page).fill("@sheet Sales\n| =3+1 |");
  await expect(page.frameLocator('iframe[title="Rendered Cello workbook"]').locator("td.cello-wrap .cello-cell-content")).toHaveText(["4"]);
  await expect(page.locator(".diagnosticSummary strong")).toHaveText("No issues");
});
