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
  // This is a valid TS sheet identity which the Rust parser currently rejects.
  await editor.fill("@sheet Métricas\n| 1 | 2 |");
  await page.getByRole("button", { name: "Format", exact: true }).click();
  await expect(page.getByText("Source formatted.", { exact: true })).toBeVisible();
  await expect(editor).toContainText("Métricas");
});
