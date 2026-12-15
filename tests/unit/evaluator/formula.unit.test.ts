import { describe, expect, it } from "vitest";
import { host } from "../../native-core.js";

function calculation(source: string) {
  const document = host.open(source);
  try {
    return document.calculation();
  } finally {
    document.close();
  }
}

describe("native formula translation", () => {
  it.each([
    ["@header | Amount |\n| 5 |\n| 7 |\n| =SUM(Amount) |", "=SUM(A2:A3)"],
    ["@header | Amount |\n| 5 |\n| 7 |\n| =AVG(Amount) |", "=AVERAGE(A2:A3)"],
    ["@header | Revenue | Units |\n| 5 | 2 |\n| 7 | 1 |\n| 9 | =Revenue/Units |", "=A4/B4"],
    ["@header | Revenue |\n| 5 |\n| 7 |\n| 9 |\n| =SUM(Revenue) |", "=SUM(A2:A4)"],
    ["@sheet Data\n@header | Amount |\n| 5 |\n| 7 |\n@sheet KPIs\n| =SUM(Data!Amount) |", "=SUM(Data!A2:A3)"],
    ["@sheet Data\n@header | Amount |\n| 5 |\n| 7 |\n@sheet KPIs\n| =SUM(!!Amount) |", "=SUM(Data!A2:A3)"],
    ["@header | Amount |\n| 5 |\n| =SUM(Unknown) |", "=SUM(Unknown)"],
    ["@sheet Data\n@header | Amount |\n| 1 |\n| =Data!A1 |", "=Data!A1"],
    ["@sheet Data\n@header | Amount |\n| 1 |\n| =Ghost!Amount |", "=Ghost!Amount"],
    ["@sheet Data\n@header | Amount |\n| 1 |\n| =Data!Missing |", "=Data!Missing"],
    ["@header | Amount |\n| 5 |\n| 7 |\n| =SUM(Amount[2:3]) |", "=SUM(A2:A3)"],
    ["@header | Amount |\n| 5 |\n| 7 |\n| =SUM(Amount[*]) |", "=SUM(A2:A4)"],
    ["@header | Amount |\n| =IF(TRUE,FALSE,TRUE) |", "=IF(TRUE,FALSE,TRUE)"],
    ["@sheet Orders\n@header | Units |\n| 5 |\n| 7 |\n@sheet Report\n| =Orders!Units[2] |", "=Orders!A2"],
    ["@header | Units |\n| 1 |\n| =Units[3] |", "=A3"],
    ["@sheet Orders\n@header | Units |\n| 5 |\n| 7 |\n@sheet Report\n| =!!Units[3] |", "=Orders!A3"]
  ])("translates %s", (source, expected) => {
    expect(Object.values(calculation(source).translated ?? {})).toEqual([expected]);
  });

  it("reports references to an empty data sheet", () => {
    const input = calculation("@sheet Empty\n@header | Amount |\n@sheet KPIs\n| =SUM(Empty!Amount) |");
    expect(Object.values(input.translated ?? {})).toEqual(["=SUM(Empty!Amount)"]);
    expect(input.diagnostics).toContainEqual(expect.objectContaining({ code: "formula-empty-reference", severity: "warning", message: expect.stringContaining("Empty!Amount") }));
  });

  it("does not construct a calculation projection for an empty document", () => {
    expect(calculation("")).toEqual({ ambiguous: false, sheets: [], diagnostics: [] });
  });
});
