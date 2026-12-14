import { readFileSync } from "node:fs";
import { clearRustRuntime, getRustRuntime, initializeRustRuntime } from "../src/rustRuntime.js";

beforeAll(async () => {
  await initializeRustRuntime(readFileSync(new URL("../dist/cello-core.wasm", import.meta.url)));
});
afterAll(clearRustRuntime);

describe("published Cello formatter", () => {
  it("formats Cello tables for extension formatting", () => {
    expect(getRustRuntime().formatSource("@sheet S\n| A | Long |\n| 1 | 2 |", { layout: "pretty" })).toBe("@sheet S\n| A | Long |\n| 1 | 2    |");
  });
});
