import { expect, test } from "@playwright/test";

test.skip(process.env.CELLO_RUST_BROWSER !== "1", "Experimental WASM asset is built only by the Rust workflow.");

test("uses Rust formatting only when opted in, preserves undo and falls back on unsupported source", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/cello-core-experiment.wasm")) requests.push(request.url());
  });
  const source = "@sheet Report\n@header | A | B |\n| 1 | 22 |";
  const editor = page.locator('.cm-content[contenteditable="true"][aria-label="Cello source"]');
  await page.goto("/");
  await editor.fill(source);
  await page.getByRole("button", { name: "Format", exact: true }).click();
  await expect(page.getByText("Source formatted.", { exact: true })).toBeVisible();
  expect(requests).toHaveLength(0);
  await page.goto("/?engine=rust");
  await editor.fill(source);
  await page.getByRole("button", { name: "Format", exact: true }).click();
  await expect(page.getByText("Source formatted (Rust experimental).", { exact: true })).toBeVisible();
  await expect(editor).toContainText("22");
  expect(requests).toHaveLength(1);
  await editor.click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toContainText("| 1 | 22 |");
  // The reference parser tolerates unknown sheet modifiers; Rust fails closed.
  await editor.fill("@sheet Métricas [unknown]\n| 1 | 2 |");
  await page.getByRole("button", { name: "Format", exact: true }).click();
  await expect(page.getByText("Source formatted.", { exact: true })).toBeVisible();
  await expect(editor).toContainText("Métricas");
});

test("real visual scalar edits use Rust and fall back without losing source or history", async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.dataset.rustCommands = "0";
      window.addEventListener("cello:rust-command", () => {
        document.documentElement.dataset.rustCommands = String(Number(document.documentElement.dataset.rustCommands) + 1);
      });
    });
  });
  await page.goto("/?engine=rust");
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
  await expect(page.locator("html")).toHaveAttribute("data-rust-commands", "1");
  await page.getByRole("navigation", { name: "Playground navigation" }).getByRole("button", { name: "Source", exact: true }).click();
  await expect(editor).toContainText("=1+2");
  await expect(editor).toContainText("// preserve");
});
