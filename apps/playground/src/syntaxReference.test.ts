import { describe, expect, it } from "vitest";
import { validate } from "../../../tests/native-core";
import { syntaxExamples } from "./syntaxReference";

describe("syntax cheat sheet", () => {
  it.each(syntaxExamples)("validates $title against the real Cello engine", async ({ code }) => {
    const result = await validate(code, {
      warningsAsErrors: true,
      readExternalSource: (path) => {
        expect(path).toBe("./sales.csv");
        return "Item,Qty\nBow,2";
      }
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.valid).toBe(true);
  });
});
