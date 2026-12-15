import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createNativeTestSession } from "./native-editor.mjs";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const host = await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core.wasm"));
for (const layout of ["compact", "pretty"]) {
  const source = "@sheet One\n| 1 |\n\n@sheet Sheet3\n| 😀 |";
  const rs = host.open(source);
  const versions = [source, source + "\n\n@sheet Sheet4", source, "@sheet One\n| 1 |"];
  try {
    assert.equal(rs.appendSheet(0, layout), true);
    assert.equal(rs.source(), versions[1]);
    assert.equal(rs.removeSheet(1, 2, layout), true);
    assert.equal(rs.source(), versions[2]);
    assert.equal(rs.removeSheet(2, 1, layout), true);
    assert.equal(rs.source(), versions[3]);
    assert.equal(rs.removeSheet(rs.revision, 0, layout), false);
    for (let i = 2; i >= 0; i--) {
      assert.equal(rs.undo(rs.revision), true);
      assert.equal(rs.source(), versions[i]);
    }
    assert.equal(rs.source(), source);
  } finally {
    rs.close();
  }
}
console.log("Sheet addition/removal preserves existing rows byte-for-byte, resolves name collisions and reverses exactly.");

for (const layout of ["compact", "pretty"]) {
  for (const source of ["| 1 | 2 |", "// keep\r\n@header | A | B |\r\n| 2 | =A*3 |"]) {
    for (const [command, apply] of [
      [{ type: "rename-sheet", sheetIndex: 0, name: "Renamed" }, (rs) => rs.renameSheet(0, 0, "Renamed", layout)],
      [{ type: "set-sheet-columns", sheetIndex: 0, mode: "fit" }, (rs) => rs.setSheetLayout(0, 0, "columns", true, layout)],
      [{ type: "add-sheet" }, (rs) => rs.appendSheet(0, layout)]
    ]) {
      const editor = createNativeTestSession({ source, sourceLayout: layout }),
        rs = host.open(source);
      try {
        const expected = editor.execute(command);
        assert.equal(expected.ok, true, expected.message);
        assert.equal(apply(rs), true, JSON.stringify(command));
        assert.equal(rs.source(), expected.source, source + " " + JSON.stringify(command));
        assert.equal(rs.undo(rs.revision), true);
        assert.equal(rs.source(), source);
      } finally {
        editor.dispose();
        rs.close();
      }
    }
  }
}
console.log("Implicit sheet materialization, source preservation and undo parity passed.");

const unchanged = host.open("| 1 | 2 |");
try {
  assert.equal(unchanged.renameSheet(0, 0, "Sheet1"), true);
  assert.equal(unchanged.setSheetLayout(0, 0, "columns", false), true);
  assert.equal(unchanged.source(), "| 1 | 2 |");
  assert.equal(unchanged.revision, 0);
} finally {
  unchanged.close();
}
