import { readFileSync } from "node:fs";
import { clearRustRuntime, getRustRuntime, initializeRustRuntime } from "../src/rustRuntime.js";

beforeAll(async () => {
  await initializeRustRuntime(readFileSync(new URL("../dist/cello-core.wasm", import.meta.url)));
});
afterAll(clearRustRuntime);

describe("published Cello formatter", () => {
  it("collapses native cell padding without removing internal spaces", () => {
    expect(getRustRuntime().formatSource("@sheet S\n| A B | Long |\n| 1 | 2 |", { layout: "compact" })).toBe("@sheet S\n|A B|Long|\n|1|2|");
  });
  it("formats Cello tables for extension formatting", () => {
    expect(getRustRuntime().formatSource("@sheet S\n| A | Long |\n| 1 | 2 |", { layout: "pretty" })).toBe("@sheet S\n| A | Long |\n| 1 | 2    |");
  });
});
