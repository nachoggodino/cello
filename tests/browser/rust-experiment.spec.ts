import { expect, test } from "@playwright/test";

test("uses Rust formatting by default, preserves undo and rejects destructive formats", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/cello-core.wasm")) requests.push(request.url());
  });
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.dataset.rustFormats = "0";
      document.documentElement.dataset.rustParses = "0";
      window.addEventListener("cello:rust-parse", () => { document.documentElement.dataset.rustParses = String(Number(document.documentElement.dataset.rustParses) + 1); });
      window.addEventListener("cello:rust-format", () => {
        document.documentElement.dataset.rustFormats = String(Number(document.documentElement.dataset.rustFormats) + 1);
      });
    });
  });
  const source = "@sheet Report\n@header | A | B |\n| 1 | 22 |";
  const editor = page.locator('.cm-content[contenteditable="true"][aria-label="Cello source"]');
  await page.goto("/");
  await expect(page.locator(".appShell")).toHaveAttribute("data-rust-engine", "ready");
  await editor.fill(source);
  const before = await page.locator("html").getAttribute("data-rust-parses");
  await page.getByRole("button", { name: "Format", exact: true }).click();
  await expect(page.getByText("Source formatted.", { exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-rust-formats", "1");
  await expect(page.locator("html")).toHaveAttribute("data-rust-parses", before!);
  await expect(editor).toContainText("22");
  expect(requests).toHaveLength(1);
  await editor.click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toContainText("| 1 | 22 |");
  // Unknown sheet modifiers have no semantic effect and preserve their source.
  await editor.fill("@sheet Métricas [unknown]\n| 1 | 2 |");
  await page.getByRole("button", { name: "Format", exact: true }).click();
  await expect(page.getByText("Source formatted.", { exact: true })).toBeVisible();
  await expect(editor).toContainText("Métricas [unknown]");
  await expect(page.locator("html")).toHaveAttribute("data-rust-formats", "2");
  // A malformed row is not a license to discard its last token. The
  // verified Rust formatter must reject a destructive format.
  await editor.fill("@sheet Métricas\n| 1 | 2");
  await page.getByRole("button", { name: "Format", exact: true }).click();
  await expect(page.getByText("Format failed: Formatting changed workbook semantics, so the source change was discarded.", { exact: true })).toBeVisible();
  await expect(editor).toContainText("| 1 | 2");
});

test("real visual scalar and formula edits use Rust without losing source or history", async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.dataset.rustCommands = "0";
      window.addEventListener("cello:rust-command", () => {
        document.documentElement.dataset.rustCommands = String(Number(document.documentElement.dataset.rustCommands) + 1);
      });
    });
  });
  await page.goto("/");
  const editor = page.locator('.cm-content[contenteditable="true"][aria-label="Cello source"]');
  await editor.fill("@sheet S\n@header | A | B |\n| 1 | 2 |\n// preserve");
  await expect(page.locator(".appShell")).toHaveAttribute("data-rust-engine", "ready");
  await page.getByRole("button", { name: "Visual editor", exact: true }).click();
  await page.getByRole("gridcell", { name: "A2", exact: true }).dblclick();
  await page.getByRole("textbox", { name: "A2", exact: true }).fill("9");
  await page.getByRole("textbox", { name: "A2", exact: true }).press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-rust-commands", "1");
  await page.getByRole("navigation", { name: "Playground navigation" }).getByRole("button", { name: "Source", exact: true }).click();
  await expect(editor).toContainText("// preserve");
  await expect(editor).toContainText("|9|2|");
  await page.getByRole("button", { name: "Visual editor", exact: true }).click();
  await page.getByRole("gridcell", { name: "A2", exact: true }).dblclick();
  await page.getByRole("textbox", { name: "A2", exact: true }).fill("=1+2");
  await page.getByRole("textbox", { name: "A2", exact: true }).press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-rust-commands", "2");
  await page.getByRole("navigation", { name: "Playground navigation" }).getByRole("button", { name: "Source", exact: true }).click();
  await expect(editor).toContainText("=1+2");
  await expect(editor).toContainText("// preserve");
});

test("the actual playground adapter connects structural and token commands and resynchronizes its session", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".appShell")).toHaveAttribute("data-rust-engine", "ready");
  const results = await page.evaluate(async () => {
    const modulePath = "/src/rustFormatter.ts";
    const { loadRustCommandBackend } = await import(modulePath);
    const backend = await loadRustCommandBackend();
    if (!backend) throw new Error("Rust adapter unavailable");
    const initial = "@sheet S\n@header | A | B |\n| 1 | 2 |";
    let source = initial;
    const run = (command: import("../../packages/editor-core/src/document-command-model.js").EditorDocumentCommand) => {
      const next = backend.tryCommand(source, command, "compact");
      if (next === undefined) throw new Error("Rust did not accept " + command.type);
      source = next;
      return next;
    };
    try {
      const renamed = run({ type: "rename-sheet", sheetIndex: 0, name: "Report" });
      const column = run({ type: "add-column", sheetIndex: 0, afterColIndex: 0 });
      const appended = run({ type: "add-sheet" });
      const removed = run({ type: "remove-sheet", sheetIndex: 1 });
      // Simulate reference-editor undo or direct source input.
      source = initial;
      const token = run({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 1 }, source: "=A*2[bold]", mode: "source" });
      const rejected = backend.tryCommand(source, { type: "remove-sheet", sheetIndex: -1 }, "compact") === undefined;
      const rawEdited = run({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, source: "9", mode: "raw" });
      const afterRejected = run({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 1 }, source: "7", mode: "source" });
      source = "@sheet S\n@header |A|B|\n|1|2|\n|3|4|";
      const range = { sheetIndex: 0, startRow: 1, endRow: 2, startCol: 0, endCol: 1 };
      const pasted = run({ type: "paste-matrix", start: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, matrix: [["7[bold]", "=A*2"], ["😀", "8"]] });
      const filled = run({ type: "fill-range", range, source: "9" });
      const cleared = run({ type: "clear-range", range, includeModifiers: true });
      const invalidPaste = backend.tryCommand(source, { type: "paste-matrix", start: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, matrix: [["5", "^"]] }, "compact") === undefined;
      const parsed = backend.tryParse(source);
      if (!parsed || parsed.source !== source) throw new Error("Missing retained snapshot");
      const workbook = backend.tryWorkbook(source);
      const incomplete = backend.tryParse("@sheet S\n| 1 | 2");
      const recovered = backend.tryParse(source);
      return { renamed, column, appended, removed, token, rejected, rawEdited, afterRejected, pasted, filled, cleared, invalidPaste, parsed, workbook, incomplete, recovered };
    } finally {
      backend.dispose();
    }
  });
  expect(results.renamed).toContain("@sheet Report");
  expect(results.column).not.toEqual(results.renamed);
  expect(results.appended.match(/@sheet /g)).toHaveLength(2);
  expect(results.removed.match(/@sheet /g)).toHaveLength(1);
  expect(results.token).toContain("@sheet S");
  expect(results.token).toContain("=A*2[bold]");
  expect(results.token).not.toContain("Report");
  expect(results.rejected).toBe(true);
  expect(results.rawEdited).toContain("|9|=A*2[bold]|");
  expect(results.afterRejected).not.toContain("=A*2");
  expect(results.afterRejected).toContain("7");
  expect(results.pasted).toContain("|7[bold]|=A*2|");
  expect(results.pasted).toContain("|😀|8|");
  expect(results.filled).toContain("|9|9|");
  expect(results.cleared).toContain("|||");
  expect(results.invalidPaste).toBe(true);
  expect(results.parsed.workbook).toEqual(results.workbook);
  expect(results.incomplete?.workbook.sheets[0]?.rows[0]?.cells.map((c: { raw: string })=>c.raw)).toEqual(["1","2"]);
  expect(results.recovered).toEqual(results.parsed);
});


test("the source session transfers metadata and materializes visual snapshots only on demand", async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.dataset.rustParses = "0";
      document.documentElement.dataset.rustSummaries = "0";
      document.documentElement.dataset.rustScalars = "0";
      document.documentElement.dataset.rustVisualProjections = "0";
      window.addEventListener("cello:rust-visual-projection", () => { document.documentElement.dataset.rustVisualProjections = String(Number(document.documentElement.dataset.rustVisualProjections) + 1); });
      window.addEventListener("cello:rust-verified-scalar", () => { document.documentElement.dataset.rustScalars = String(Number(document.documentElement.dataset.rustScalars) + 1); });
      window.addEventListener("cello:rust-summary", () => {
        document.documentElement.dataset.rustSummaries = String(Number(document.documentElement.dataset.rustSummaries) + 1);
      });
      document.documentElement.dataset.rustWorkbooks = "0";
      document.documentElement.dataset.rustCalculations = "0";
      window.addEventListener("cello:rust-calculation", () => {
        document.documentElement.dataset.rustCalculations = String(Number(document.documentElement.dataset.rustCalculations) + 1);
      });
      window.addEventListener("cello:rust-workbook", () => {
        document.documentElement.dataset.rustWorkbooks = String(Number(document.documentElement.dataset.rustWorkbooks) + 1);
      });
      window.addEventListener("cello:rust-parse", () => {
        document.documentElement.dataset.rustParses = String(Number(document.documentElement.dataset.rustParses) + 1);
        document.documentElement.dataset.rustParseStack = new Error().stack;
      });
    });
  });
  await page.goto("/");
  await expect(page.locator(".appShell")).toHaveAttribute("data-rust-engine", "ready");
  const count = () => page.locator("html").getAttribute("data-rust-parses").then(Number);
  const editor = page.locator('.cm-content[contenteditable="true"][aria-label="Cello source"]');
  const body = page.frameLocator('iframe[title="Rendered Cello workbook"]').locator(".cello-sheet.active tbody");
  await editor.fill("@sheet Native\n@header |A|B|\n|0|1234|");
  await expect(body).toContainText("1234");
  const initial = await count();
  const summaryCount = () => page.locator("html").getAttribute("data-rust-summaries").then(Number);
  const initialSummaries = await summaryCount();
  await editor.fill("@sheet Native\n@header |A|B|\n|1|2|");
  await expect.poll(summaryCount).toBeGreaterThan(initialSummaries);
  await expect(body).not.toContainText("1234");
  await expect(body).toContainText("2");
  expect(await count()).toBe(initial);
  const workbookCount = () => page.locator("html").getAttribute("data-rust-workbooks").then(Number);
  const calculationCount = () => page.locator("html").getAttribute("data-rust-calculations").then(Number);
  await expect.poll(calculationCount).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Visual editor", exact: true }).click();
  await expect(page.getByRole("gridcell", { name: "A2", exact: true })).toContainText("1");
  await expect.poll(() => page.locator("html").getAttribute("data-rust-visual-projections").then(Number)).toBeGreaterThan(0);
  expect(await count()).toBe(initial);
  const before = await count();
  await page.getByRole("gridcell", { name: "A2", exact: true }).dblclick();
  await page.getByRole("textbox", { name: "A2", exact: true }).fill("8");
  await page.getByRole("textbox", { name: "A2", exact: true }).press("Enter");
  await expect(page.getByRole("gridcell", { name: "A2", exact: true })).toContainText("8");
  await expect(page.locator("html")).toHaveAttribute("data-rust-scalars", "1");
  expect(await count(), (await page.locator("html").getAttribute("data-rust-parse-stack")) ?? "unexpected snapshot").toBe(before);
  await page.getByRole("navigation", { name: "Playground navigation" }).getByRole("button", { name: "Source", exact: true }).click();
  await expect(editor).toContainText("|8|2|");
  const priorWorkbooks = await workbookCount();
  const priorCalculations = await calculationCount();
  await editor.fill("@sheet Native\n@header |A|B|\n|8|=A*2|");
  await page.getByRole("button", { name: "Visual editor", exact: true }).click();
  await expect.poll(calculationCount).toBeGreaterThan(priorCalculations);
  expect(await workbookCount()).toBe(priorWorkbooks);
  await expect(page.getByRole("gridcell", { name: "B2", exact: true })).toContainText("16");
});

test("Rust projects actual visual filters and evaluated cells", async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.dataset.rustProjections = "0";
      window.addEventListener("cello:rust-projection", () => {
        document.documentElement.dataset.rustProjections = String(Number(document.documentElement.dataset.rustProjections) + 1);
      });
    });
  });
  await page.goto("/");
  await expect(page.locator(".appShell")).toHaveAttribute("data-rust-engine", "ready");
  const editor = page.locator('.cm-content[contenteditable="true"][aria-label="Cello source"]');
  await editor.fill("@sheet Sales\n@header | Item | Amount |\n@defaults | | 11 |\n| Inherited | |\n| Formula | =6+7 |\n| Small | 2 |");
  await page.getByRole("button", { name: "Visual editor", exact: true }).click();
  await expect(page.getByRole("gridcell", { name: "B3", exact: true })).toContainText("13");
  await page.getByRole("button", { name: "Filter & sort", exact: true }).click();
  await page.getByRole("button", { name: "Filter column B", exact: true }).click();
  await page.locator(".celloVisualFilterPopover input").fill(">10");
  const grid = page.getByRole("grid");
  await expect(grid).toContainText("Inherited");
  await expect(grid).toContainText("Formula");
  await expect(grid).not.toContainText("Small");
  await expect.poll(() => page.locator("html").getAttribute("data-rust-projections").then(Number)).toBeGreaterThan(0);
});

test("Rust renders hosted and downloadable HTML", async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener("cello:rust-render",()=>{const el=document.documentElement;el.dataset.rustRender=String(Number(el.dataset.rustRender??0)+1);});
    window.addEventListener("cello:rust-calculation",()=>{const el=document.documentElement;el.dataset.rustCalculation=String(Number(el.dataset.rustCalculation??0)+1);});
  });
  await page.goto("/");
  await expect(page.locator(".appShell")).toHaveAttribute("data-rust-engine","ready");
  const editor=page.locator('.cm-content[contenteditable="true"][aria-label="Cello source"]');
  await editor.fill("@sheet S\n@header | Item | Amount[€][2d] |\n| Apple | =1/3 |\n| Pear | 2 |");
  const iframe=page.frameLocator('iframe[title="Rendered Cello workbook"]');
  await expect(iframe.locator(".cello-sheet.active tbody")).toContainText("€0.33");
  await expect.poll(()=>page.locator("html").getAttribute("data-rust-render").then(Number)).toBeGreaterThan(0);
  const before=Number(await page.locator("html").getAttribute("data-rust-render"));
  const calculationTransfers=await page.locator("html").getAttribute("data-rust-calculation");
  expect(Number(calculationTransfers)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Visual editor", exact: true }).click();
  await expect(page.getByRole("gridcell", { name: "B2", exact: true })).toContainText("€0.33");
  await expect(page.locator("html")).toHaveAttribute("data-rust-calculation",calculationTransfers!);
  await page.getByRole("navigation", { name: "Playground navigation" }).getByRole("button", { name: "Source", exact: true }).click();
  await expect(iframe.locator(".cello-sheet.active tbody")).toContainText("€0.33");
  const download=page.waitForEvent("download");
  await page.getByRole("button",{name:"Download HTML"}).click();
  await download;
  await expect.poll(()=>page.locator("html").getAttribute("data-rust-render").then(Number)).toBeGreaterThan(before);
  await expect(page.locator("html")).toHaveAttribute("data-rust-calculation",calculationTransfers!);
});

test("Rust history retains incomplete source across parsing and recovery", async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener("cello:rust-history", () => {document.documentElement.dataset.rustHistory="ready";});
  });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-rust-history","ready");
  const editor=page.locator('.cm-content[contenteditable="true"][aria-label="Cello source"]');
  await editor.fill("@sheet S\n|1|");
  // Undo/redo terminates the current typing group. Two rapid fill() calls
  // otherwise intentionally coalesce into one entry.
  await editor.click();
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(editor).toContainText("|1|");
  await editor.fill("@sheet S\n|1|2");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toContainText("|1|");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(editor).toContainText("|1|2");
});


test("hosted HTML filters reuse the retained evaluated Rust projection", async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener("cello:rust-projection", () => {
      const el = document.documentElement;
      el.dataset.rustProjectionCount = String(Number(el.dataset.rustProjectionCount ?? 0) + 1);
    });
  });
  await page.goto("/");
  await expect(page.locator(".appShell")).toHaveAttribute("data-rust-engine", "ready");
  const editor = page.locator('.cm-content[contenteditable="true"][aria-label="Cello source"]');
  await editor.fill("@sheet S\n@header | Item | Amount[€][2d] |\n| Apple | =1/3 |\n| Pear | 2 |\n| Plum | 3 |");
  const iframe = page.frameLocator('iframe[title="Rendered Cello workbook"]');
  // The previous frame can remain visible during asynchronous rendering.
  // Wait for this exact sheet, not merely an old revision marker.
  await expect(iframe.locator('.cello-sheet[data-sheet="S"] tbody')).toContainText("€0.33");
  await expect(iframe.locator(".cello-workbook")).toHaveAttribute("data-cello-preview-revision", /\d+/);
  const controls = page.getByRole("group", { name: "Preview controls" });
  await controls.getByRole("button", { name: "Filter & sort" }).click();
  await controls.getByLabel("Column", { exact: true }).selectOption("1");
  const before = Number(await page.locator("html").getAttribute("data-rust-projection-count"));
  await controls.getByRole("textbox", { name: "Filter column B" }).fill(">1");
  const visible = iframe.locator(".cello-sheet.active tbody tr:not([hidden])");
  await expect(visible).toHaveCount(3);
  await expect(visible.filter({ hasText: "Apple" })).toHaveCount(0);
  await expect(visible).toContainText(["Item", "Pear", "Plum"]);
  await expect.poll(() => page.locator("html").getAttribute("data-rust-projection-count").then(Number)).toBeGreaterThan(before);
  await editor.fill("@sheet S\n@header | Item | Amount |\n| New | =4+5 |");
  await expect(iframe.locator("tbody")).toContainText("New");
  await expect(iframe.locator("tbody")).toContainText("9");
  await expect(iframe.locator("tbody")).not.toContainText("Pear");
});


test("does not start a reference editor if the canonical WASM asset fails", async ({ page }) => {
  await page.route("**/cello-core.wasm", route => route.abort());
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("Could not initialize the Cello engine");
  await expect(page.locator(".cm-content")).toHaveCount(0);
  await expect(page.locator(".appShell")).toHaveCount(0);
});
