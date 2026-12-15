import { beforeEach, describe, expect, it, vi } from "vitest";
import { evaluate, parse } from "../../native-core.js";

const buildFromSheetsMock = vi.fn();
const destroyMock = vi.fn();

vi.mock("hyperformula", () => ({
  HyperFormula: {
    buildFromSheets: buildFromSheetsMock
  }
}));

describe("evaluate (unit with mocked HyperFormula)", () => {
  beforeEach(() => {
    buildFromSheetsMock.mockReset();
    destroyMock.mockReset();
  });

  it("does not evaluate a workbook with ambiguous sheet identities", async () => {
    const source = "@sheet S\n| =1+1 |\n@sheet S\n| 2 |";

    const out = await evaluate(source);

    expect(buildFromSheetsMock).not.toHaveBeenCalled();
    expect(out.diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "duplicate-sheet-identity" }), expect.objectContaining({ code: "ambiguous-workbook-identity" })])
    );
  });

  it("skips HyperFormula when workbook has no formulas", async () => {
    const source = "@sheet S\n| 1 | 2 |";

    const out = await evaluate(source);

    expect(buildFromSheetsMock).not.toHaveBeenCalled();
    expect(out).toEqual(parse(source));
  });

  it("maps sheet data to HyperFormula and writes computed values back", async () => {
    buildFromSheetsMock.mockReturnValue({
      destroy: destroyMock,
      getSheetId: vi.fn(() => 0),
      getCellValue: vi.fn(({ row, col }: { row: number; col: number }) => {
        if (row === 0 && col === 2) {
          return 99;
        }
        return null;
      })
    });

    const source = "@sheet S\n| 1 | 2 | =A1+B1 |";
    const out = await evaluate(source);

    expect(buildFromSheetsMock).toHaveBeenCalledTimes(1);
    const callArg = buildFromSheetsMock.mock.calls[0][0] as Record<string, unknown>;
    expect(Object.keys(callArg)).toContain("S");
    expect(out.sheets[0].rows[0].cells[2].computed).toBe(99);
    expect(destroyMock).toHaveBeenCalledOnce();
  });

  it("destroys the engine when reading calculated cells fails", async () => {
    buildFromSheetsMock.mockReturnValue({
      destroy: destroyMock,
      getSheetId: vi.fn(() => 0),
      getCellValue: vi.fn(() => {
        throw new Error("read failed");
      })
    });
    const source = "@sheet S\n| =1+1 |";
    await expect(evaluate(source, { strict: true })).rejects.toThrow("read failed");
    expect(destroyMock).toHaveBeenCalledOnce();
  });

  it("adds diagnostic on HyperFormula failure when strict is false", async () => {
    buildFromSheetsMock.mockImplementation(() => {
      throw new Error("boom");
    });

    const source = "@sheet S\n| =1+1 |";
    const out = await evaluate(source);
    expect(out.diagnostics.some((d) => d.severity === "error" && d.message.includes("boom"))).toBe(true);
  });

  it("throws on HyperFormula failure when strict is true", async () => {
    buildFromSheetsMock.mockImplementation(() => {
      throw new Error("hard-fail");
    });

    const source = "@sheet S\n| =1+1 |";
    await expect(evaluate(source, { strict: true })).rejects.toThrow("hard-fail");
  });

  it("skips sheets that do not resolve to a HyperFormula sheet id", async () => {
    buildFromSheetsMock.mockReturnValue({
      destroy: destroyMock,
      getSheetId: vi.fn(() => undefined),
      getCellValue: vi.fn(() => 123)
    });

    const source = "@sheet S\n| =1+1 |";
    const out = await evaluate(source);
    expect(out.sheets[0].rows[0].cells[0].computed).toBeUndefined();
  });

  it("normalizes non-primitive and undefined formula results", async () => {
    buildFromSheetsMock.mockReturnValue({
      destroy: destroyMock,
      getSheetId: vi.fn(() => 0),
      getCellValue: vi.fn(({ col }: { col: number }) => {
        if (col === 0) {
          return { value: 1 };
        }
        return undefined;
      })
    });

    const source = "@sheet S\n| =A1 | =B1 |";
    const out = await evaluate(source);
    expect(out.sheets[0].rows[0].cells[0].computed).toBe("[object Object]");
    expect(out.sheets[0].rows[0].cells[1].computed).toBeNull();
  });

  it("renders formula parse errors as raw formula text and other formula errors as error codes", async () => {
    buildFromSheetsMock.mockReturnValue({
      destroy: destroyMock,
      getSheetId: vi.fn(() => 0),
      getCellValue: vi.fn(({ col }: { col: number }) => {
        if (col === 0) {
          return { value: "#ERROR!", type: "ERROR", message: "Parsing error. bad formula" };
        }
        return { value: "#DIV/0!", type: "DIV_BY_ZERO", message: "" };
      })
    });

    const source = "@sheet S\n| =1+ | =1/0 |";
    const out = await evaluate(source);

    expect(out.sheets[0].rows[0].cells[0].computed).toBe("=1+");
    expect(out.sheets[0].rows[0].cells[1].computed).toBe("#DIV/0!");
  });
});
