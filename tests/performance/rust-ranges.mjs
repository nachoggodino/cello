import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createCelloRuntime } from "../../dist/core/src/runtime.js";
const { evaluate } = await createCelloRuntime(readFileSync("dist/core/src/cello-core.wasm"));
import { createNativeTestSession } from "./native-editor.mjs";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const host = await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core.wasm"));
for (const layout of ["compact", "pretty"]) {
  const source = "@sheet S\r\n@header | Qty | Value |\r\n| 2 | 4 |\r\n// preserve\r\n| 3 | 5 |";
  const editor = createNativeTestSession({ source, sourceLayout: layout }),
    rs = host.open(source);
  const start = { sheetIndex: 0, rowIndex: 1, colIndex: 0 };
  const range = { sheetIndex: 0, startRow: 1, endRow: 2, startCol: 0, endCol: 1 };
  const matrixEdits = (matrix) => matrix.flatMap((values, r) => values.map((replacement, c) => ({ sheet: 0, row: r + 1, col: c, replacement })));
  try {
    const cases = [
      [
        {
          type: "paste-matrix",
          start,
          matrix: [
            ["7[bold]", "=Qty/3"],
            ["😀", "=2+2"]
          ]
        },
        [
          ["7[bold]", "=Qty/3"],
          ["😀", "=2+2"]
        ]
      ],
      [
        { type: "fill-range", range, source: "9[italic]" },
        [
          ["9[italic]", "9[italic]"],
          ["9[italic]", "9[italic]"]
        ]
      ],
      [
        { type: "clear-range", range, includeModifiers: true },
        [
          ["", ""],
          ["", ""]
        ]
      ]
    ];
    for (const [command, matrix] of cases) {
      const expected = editor.execute(command);
      assert.equal(expected.ok, true, expected.message);
      assert.equal(rs.batch(rs.revision, matrixEdits(matrix), layout, true), true);
      assert.equal(rs.source(), expected.source, JSON.stringify(command));
      const evaluated = await evaluate(rs.source());
      const values = evaluated.sheets.flatMap((s, sheet) =>
        s.rows.flatMap((r, row) => r.cells.flatMap((c, col) => (c.kind === "formula" ? [{ sheet, row, col, value: c.computed }] : [])))
      );
      assert.equal(rs.setComputed(rs.revision, values), true);
    }
    const before = rs.source(),
      revision = rs.revision;
    assert.equal(
      rs.batch(
        revision,
        [
          { sheet: 0, row: 1, col: 0, replacement: "x" },
          { sheet: 0, row: 1, col: 1, replacement: "x|y" }
        ],
        layout,
        true
      ),
      false
    );
    assert.equal(rs.batch(revision - 1, matrixEdits([["x"]]), layout, true), false);
    assert.equal(rs.revision, revision);
    assert.equal(rs.source(), before);
    for (let i = 0; i < cases.length; i++) {
      assert.equal(rs.undo(rs.revision), editor.undo("visual"));
      assert.equal(rs.source(), editor.getSnapshot().source);
    }
    assert.equal(rs.source(), source);
  } finally {
    editor.dispose();
    rs.close();
  }
}
console.log("Atomic paste/fill/clear of existing explicit ranges with full tokens and HyperFormula parity passed.");
