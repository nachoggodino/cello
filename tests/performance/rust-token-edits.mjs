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
  const tokens = ["=Qty*2", "=Qty/2[bold]", "7[italic][tone:ok]", "😀", ""];
  try {
    for (const token of tokens) {
      const command = { type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 1 }, source: token, mode: "source" };
      const expected = editor.execute(command);
      assert.equal(expected.ok, true, expected.message);
      assert.equal(rs.editToken(rs.revision, 0, 1, 1, token, layout), true, token);
      assert.equal(rs.source(), expected.source, token);
      const computed = await evaluate(rs.source());
      const values = computed.sheets.flatMap((s, sheet) =>
        s.rows.flatMap((r, row) => r.cells.flatMap((c, col) => (c.kind === "formula" ? [{ sheet, row, col, value: c.computed }] : [])))
      );
      assert.equal(rs.setComputed(rs.revision, values), true);
      if (token === "=Qty*2") assert.deepEqual(values, [{ sheet: 0, row: 1, col: 1, value: 4 }]);
      if (token === "=Qty/2[bold]") assert.equal(values[0].value, 1);
      if (!token.startsWith("=")) assert.equal(values.length, 0);
    }
    for (let i = 0; i < tokens.length; i++) {
      assert.equal(rs.undo(rs.revision), editor.undo("visual"));
      assert.equal(rs.source(), editor.getSnapshot().source);
    }
  } finally {
    editor.dispose();
    rs.close();
  }
}
for (const layout of ["compact", "pretty"]) {
  const source = "@sheet S\r\n@header | Qty | Value |\r\n@defaults | 2[bold] | 7 |\r\n| | 3 |\r\n| 4[italic][tone:ok] |\r\n| 8 | < |";
  const editor = createNativeTestSession({ source, sourceLayout: layout }),
    rs = host.open(source);
  try {
    const cases = [
      { rowIndex: 1, colIndex: 0, source: "5", mode: "content" },
      { rowIndex: 2, colIndex: 0, source: "=Qty+1[tone:info]", mode: "content" },
      { rowIndex: 2, colIndex: 1, source: "9", mode: "source" },
      { rowIndex: 3, colIndex: 0, source: "6[bold]", mode: "source" },
      { rowIndex: 2, colIndex: 0, source: "3", mode: "raw" }
    ];
    for (const { rowIndex, colIndex, source, mode } of cases) {
      const expected = editor.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex, colIndex }, source, mode });
      assert.equal(expected.ok, true, expected.message);
      assert.equal(rs.editCell(rs.revision, 0, rowIndex, colIndex, source, mode, layout), true, JSON.stringify({ rowIndex, colIndex, source, mode }));
      assert.equal(rs.source(), expected.source);
      assert.deepEqual(rs.workbook(), JSON.parse(JSON.stringify(host.parseDocument(expected.source).workbook)));
    }
    const before = rs.source(),
      revision = rs.revision;
    assert.equal(rs.editCell(revision, 0, 1, 0, "", "source", layout), false);
    assert.equal(rs.source(), before);
    assert.equal(rs.revision, revision);
    for (let i = 0; i < cases.length; i++) {
      assert.equal(rs.undo(rs.revision), editor.undo("visual"));
      assert.equal(rs.source(), editor.getSnapshot().source);
    }
  } finally {
    editor.dispose();
    rs.close();
  }
}
console.log("Formula source, styled content/raw edits and inherited cell materialization: public session and direct ABI checks.");
