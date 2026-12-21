import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createNativeTestSession } from "./native-editor.mjs";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const host = await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core.wasm"));
for (const layout of ["compact", "pretty"]) {
  const source = "@sheet S\r\n@header | A | B |\r\n| 1 | 2 |\r\n// preserve\r\n| 3 | 4 |";
  const editor = createNativeTestSession({ source, sourceLayout: layout }),
    rs = host.open(source);
  const commands = [
    [{ type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, source: "", mode: "content" }, () => rs.edit(rs.revision, 0, 1, 0, "", layout)],
    [{ type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, source: "7", mode: "content" }, () => rs.edit(rs.revision, 0, 1, 0, "7", layout)],
    [{ type: "rename-sheet", sheetIndex: 0, name: "Renamed" }, () => rs.renameSheet(rs.revision, 0, "Renamed")],
    [{ type: "add-column", sheetIndex: 0, afterColIndex: 0 }, () => rs.insertColumn(rs.revision, 0, 0, layout)],
    [{ type: "add-column", sheetIndex: 0 }, () => rs.insertColumn(rs.revision, 0, undefined, layout)]
  ];
  try {
    for (const [command, run] of commands) {
      const expected = editor.execute(command);
      assert.equal(expected.ok, true, expected.message);
      assert.equal(run(), true, JSON.stringify(command));
      assert.equal(rs.source(), expected.source, JSON.stringify(command));
    }
    for (let i = 0; i < commands.length; i++) {
      assert.equal(rs.undo(rs.revision), editor.undo("visual"));
      assert.equal(rs.source(), editor.getSnapshot().source);
    }
    assert.equal(rs.source(), source);
  } finally {
    editor.dispose();
    rs.close();
  }
}
for (const layout of ["compact", "pretty"]) {
  for (const source of [
    "@sheet S\r\n@header | A | B |\r\n| 1 | 2 |\r\n// preserve\r\n@sheet T\r\n| 3 |",
    "@sheet S\n@view Existing | @sort asc |\n// preserve\n@header | A | B |\n| 1 | 2 |",
    "@header | A | B |\n| 1 | 2 |"
  ]) {
    const editor = createNativeTestSession({ source, sourceLayout: layout }),
      rs = host.open(source);
    try {
      const columns = [{ filter: "a|b @sort", sort: "asc" }, { filter: "line\nbreak" }, {}];
      const command = { type: "save-view", sheetIndex: 0, name: "  My view  ", columns };
      const expected = editor.execute(command);
      assert.equal(expected.ok, true, expected.message);
      assert.equal(rs.saveView(rs.revision, 0, command.name, columns, layout), true, source);
      assert.equal(rs.source(), expected.source);
      const revision = rs.revision;
      assert.equal(rs.saveView(revision - 1, 0, "Stale", [], layout), false);
      assert.equal(rs.saveView(revision, 0, "my VIEW", [], layout), false);
      assert.equal(rs.saveView(revision, 0, "Invalid", [{ sort: "asc" }, { sort: "desc" }], layout), false);
      assert.equal(rs.revision, revision);
      assert.equal(rs.source(), expected.source);
      assert.equal(rs.undo(revision), editor.undo("visual"));
      assert.equal(rs.source(), source);
      assert.equal(rs.redo(rs.revision), editor.redo("visual"));
      assert.equal(rs.source(), expected.source);
    } finally {
      editor.dispose();
      rs.close();
    }
  }
}
for (const layout of ["compact", "pretty"]) {
  const source = "@sheet S\r\n@header | A[bold] | B |\r\n[italic] | 2 | =A*3 |\r\n// preserve\r\n@header | Price | Total[tone:info] |\r\n| 4 | =Price*2 |";
  const editor = createNativeTestSession({ source, sourceLayout: layout }),
    rs = host.open(source);
  try {
    for (const [command, run] of [
      [{ type: "add-column", sheetIndex: 0, afterColIndex: 0 }, () => rs.insertColumn(rs.revision, 0, 0, layout)],
      [{ type: "set-sheet-columns", sheetIndex: 0, mode: "fit" }, () => rs.setSheetLayout(rs.revision, 0, "columns", true)],
      [{ type: "set-sheet-rows", sheetIndex: 0, mode: "ellipsis" }, () => rs.setSheetLayout(rs.revision, 0, "rows", true)],
      [{ type: "set-sheet-columns", sheetIndex: 0, mode: "normal" }, () => rs.setSheetLayout(rs.revision, 0, "columns", false)],
      [{ type: "set-sheet-rows", sheetIndex: 0, mode: "wrap" }, () => rs.setSheetLayout(rs.revision, 0, "rows", false)]
    ]) {
      const expected = editor.execute(command);
      assert.equal(expected.ok, true, expected.message);
      assert.equal(run(), true, JSON.stringify(command));
      assert.equal(rs.source(), expected.source, JSON.stringify(command));
      assert.deepEqual(rs.workbook(), JSON.parse(JSON.stringify(host.parseDocument(expected.source).workbook)));
    }
    for (let i = 0; i < 5; i++) {
      assert.equal(rs.undo(rs.revision), editor.undo("visual"));
      assert.equal(rs.source(), editor.getSnapshot().source);
    }
  } finally {
    editor.dispose();
    rs.close();
  }
}
console.log("Scalar edits, structural edits with formulas and styles, sheet layout and saved-view parity passed.");

for (const layout of ["compact", "pretty"]) {
  const source = "@sheet S [rows:ellipsis]\r\n@header | A | B |\r\n| 2[italic] | =A*3 |\r\n// preserve\r\n[bold] | 4 | 5 |";
  const editor = createNativeTestSession({ source, sourceLayout: layout }),
    rs = host.open(source);
  const a = { sheetIndex: 0, rowIndex: 1, colIndex: 0 },
    b = { sheetIndex: 0, rowIndex: 1, colIndex: 1 },
    d = { sheetIndex: 0, rowIndex: 2, colIndex: 0 };
  const addresses = (...items) => items.map((a) => ({ sheet: a.sheetIndex, row: a.rowIndex, col: a.colIndex }));
  const target = (scope, ...addresses) => ({ scope, addresses });
  const run = (targets, rowScope, op, key = "", value = "") => rs.editModifiers(rs.revision, targets, rowScope, op, key, value, layout);
  try {
    const cases = [
      [{ type: "toggle-modifier", target: target("cell", a, b), key: "bold" }, () => run(addresses(a, b), false, "toggle", "bold")],
      [{ type: "set-color", target: target("cell", a), key: "color", value: "red" }, () => run(addresses(a), false, "set", "color", "red")],
      [{ type: "set-tone", target: target("row", a, d), value: "info" }, () => run(addresses(a, d), true, "set", "tone", "info")],
      [{ type: "set-tone", target: target("row", a), value: "info" }, () => run(addresses(a), true, "set", "tone", "info")],
      [{ type: "toggle-row-wrap", address: a }, () => run(addresses(a), true, "wrap", "height")],
      [{ type: "set-row-height", address: d, value: "3" }, () => run(addresses(d), true, "set", "height", "3")],
      [{ type: "update-modifiers", target: target("cell", b), source: "[strike][tone:ok]" }, () => run(addresses(b), false, "replace", "", "[strike][tone:ok]")],
      [{ type: "clear-range", range: { sheetIndex: 0, startRow: 1, endRow: 1, startCol: 0, endCol: 1 }, includeModifiers: false }, () => run(addresses(a, b), false, "clear")]
    ];
    for (const [command, execute] of cases) {
      const expected = editor.execute(command);
      assert.equal(expected.ok, true, expected.message);
      assert.equal(execute(), true, JSON.stringify(command));
      assert.equal(rs.source(), expected.source, JSON.stringify(command));
      assert.deepEqual(rs.workbook(), JSON.parse(JSON.stringify(host.parseDocument(expected.source).workbook)));
    }
    const before = rs.source(),
      revision = rs.revision;
    assert.equal(run([...addresses(a), { sheet: 0, row: 99, col: 0 }], false, "toggle", "bold"), false);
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
console.log("Atomic cell and row modifier commands and style-preserving clear parity passed.");

for (const layout of ["compact", "pretty"]) {
  for (const source of [
    "@width wide [width:36ch]\r\n@sheet S [columns:fit]\r\n@header | A[italic] | B |\r\n| 2 | =A*3 |\r\n// preserve\r\n@header | Cost | Total |\r\n| 4 | =Cost*2 |",
    "@sheet S\n// preserve\n| 2 | =1+1 |\n| 4 | 5 |",
    "@sheet S"
  ]) {
    const editor = createNativeTestSession({ source, sourceLayout: layout }),
      rs = host.open(source);
    const target = { scope: "column", sheetIndex: 0, colIndexes: [0] };
    const run = (op, key = "", value = "") => rs.editHeader(rs.revision, 0, [0], op, key, value, layout);
    try {
      const cases = [
        [{ type: "update-header", sheetIndex: 0, colIndex: 0, source: "Price[bold]" }, () => run("header", "", "Price[bold]")],
        [{ type: "toggle-modifier", target, key: "italic" }, () => run("toggle", "italic")],
        [{ type: "set-color", target, key: "bg", value: "red" }, () => run("set", "bg", "red")],
        [{ type: "set-column-width", sheetIndex: 0, colIndex: 0, value: "wide" }, () => run("width", "", "wide")],
        [{ type: "toggle-column-fit", sheetIndex: 0, colIndex: 0 }, () => run("fit")],
        [{ type: "set-column-width", sheetIndex: 0, colIndex: 0, value: "short" }, () => run("width", "", "short")]
      ];
      for (const [command, execute] of cases) {
        const expected = editor.execute(command);
        assert.equal(expected.ok, true, expected.message);
        assert.equal(execute(), true, JSON.stringify(command));
        assert.equal(rs.source(), expected.source, source + " " + JSON.stringify(command));
        assert.deepEqual(rs.workbook(), JSON.parse(JSON.stringify(host.parseDocument(expected.source).workbook)));
      }
      const before = rs.source(),
        rev = rs.revision;
      assert.equal(rs.editHeader(rev, 0, [0, 100], "toggle", "bold", "", layout), false);
      assert.equal(rs.source(), before);
      assert.equal(rs.revision, rev);
      for (let i = 0; i < cases.length; i++) {
        assert.equal(rs.undo(rs.revision), editor.undo("visual"));
        assert.equal(rs.source(), editor.getSnapshot().source);
      }
    } finally {
      editor.dispose();
      rs.close();
    }
  }
}
console.log("Native header creation, naming and column modifier parity passed.");

for (const layout of ["compact", "pretty"]) {
  const source = "@sheet S\r\n@header | A | B | C |\r\n| 1 | 2[bold] | 3 |\r\n// preserve\r\n| 4 | 5 | 6 |\r\n| 7 | 8 | =A*2 |";
  const editor = createNativeTestSession({ source, sourceLayout: layout }),
    rs = host.open(source);
  const a = (r, c) => ({ sheetIndex: 0, rowIndex: r, colIndex: c });
  const run = (r, c, source, mode = "raw") => rs.editCell(rs.revision, 0, r, c, source, mode, layout);
  try {
    const cases = [
      [{ type: "merge-cell", address: a(1, 1), direction: "left" }, () => run(1, 1, "<")],
      [{ type: "merge-cell", address: a(2, 0), direction: "up" }, () => run(2, 0, "^")],
      [{ type: "merge-cell", address: a(2, 1), direction: "up" }, () => run(2, 1, "^")],
      [{ type: "update-cell", address: a(2, 1), source: "=A*3[italic]", mode: "content" }, () => run(2, 1, "=A*3[italic]", "content")],
      [{ type: "update-cell", address: a(1, 1), source: "2", mode: "source" }, () => run(1, 1, "2", "source")]
    ];
    for (const [command, execute] of cases) {
      const expected = editor.execute(command);
      assert.equal(expected.ok, true, expected.message);
      assert.equal(execute(), true, JSON.stringify(command));
      assert.equal(rs.source(), expected.source, JSON.stringify(command));
      assert.deepEqual(rs.workbook(), JSON.parse(JSON.stringify(host.parseDocument(expected.source).workbook)));
    }
    const before = rs.source(),
      rev = rs.revision;
    assert.equal(run(1, 0, "<"), false);
    assert.equal(rs.revision, rev);
    assert.equal(rs.source(), before);
    for (let i = 0; i < cases.length; i++) {
      assert.equal(rs.undo(rs.revision), editor.undo("visual"));
      assert.equal(rs.source(), editor.getSnapshot().source);
    }
  } finally {
    editor.dispose();
    rs.close();
  }
}
console.log("Merge and unmerge commands share canonical parser geometry.");

for (const layout of ["compact", "pretty"]) {
  const source = "@sheet S\r\n@header | A | B | C |\r\n| 1 | 2 | 3 |\r\n// preserve\r\n| 4 | 5 | =A*2 |";
  const editor = createNativeTestSession({ source, sourceLayout: layout }),
    rs = host.open(source);
  try {
    const cases = [
      [1, "Pending"],
      [2, "=A*3[bold]"],
      [1, "Queued"],
      [1, ""],
      [2, ""]
    ];
    for (const [colIndex, source] of cases) {
      const command = { type: "update-default", sheetIndex: 0, colIndex, source };
      const expected = editor.execute(command);
      assert.equal(expected.ok, true, expected.message);
      assert.equal(rs.editDefault(rs.revision, 0, colIndex, source, layout), true, JSON.stringify(command));
      assert.equal(rs.source(), expected.source, JSON.stringify(command));
      assert.deepEqual(rs.workbook(), JSON.parse(JSON.stringify(host.parseDocument(expected.source).workbook)));
    }
    for (let i = 0; i < cases.length; i++) {
      assert.equal(rs.undo(rs.revision), editor.undo("visual"));
      assert.equal(rs.source(), editor.getSnapshot().source);
    }
  } finally {
    editor.dispose();
    rs.close();
  }
  const inherited = "@sheet S\n@header | A | B |\n@defaults | | Pending |\n| 1 | |";
  const live = host.open(inherited);
  try {
    assert.equal(live.editDefault(0, 0, 1, "Queued", layout), true);
    assert.equal(live.workbook().sheets[0].rows[1].cells[1].raw, "Queued");
    assert.equal(live.undo(1), true);
    assert.equal(live.source(), inherited);
  } finally {
    live.close();
  }
}
console.log("Default declaration edits update inherited cells and preserve source on undo.");

for (const source of [
  "@sheet Data [csv]\r\nname,amount\r\nAna,2\r\n// preserve\r\nLuis,3\r\n@sheet Local\r\n| 7 |",
  "@sheet Data [markdown]\n| name | amount |\n| --- | --- |\n| Ana | 2 |\n// preserve\n| Luis | 3 |\n@sheet Local\n| 7 |"
]) {
  const editor = createNativeTestSession({ source }),
    rs = host.open(source);
  try {
    for (const [row, col, value] of [
      [0, 0, "person"],
      [1, 0, "=1+2"],
      [2, 1, "42"]
    ]) {
      const expected = editor.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex: row, colIndex: col }, source: value, mode: "content" });
      assert.equal(expected.ok, true, expected.message);
      assert.equal(rs.editCell(rs.revision, 0, row, col, value, "content"), true);
      assert.deepEqual(
        rs.workbook().sheets.map((s) => s.rows.map((r) => r.cells.map((c) => c.raw))),
        host.parseDocument(expected.source).workbook.sheets.map((s) => s.rows.map((r) => r.cells.map((c) => c.raw)))
      );
      assert.ok(rs.source().includes("// preserve"));
    }
    const before = rs.source(),
      rev = rs.revision;
    assert.equal(
      rs.batch(
        rev,
        [
          { sheet: 0, row: 1, col: 0, replacement: "A" },
          { sheet: 0, row: 99, col: 1, replacement: "B" }
        ],
        "compact",
        true
      ),
      false
    );
    assert.equal(rs.revision, rev);
    assert.equal(rs.source(), before);
    assert.equal(
      rs.batch(
        rev,
        [
          { sheet: 0, row: 1, col: 0, replacement: "X" },
          { sheet: 0, row: 2, col: 1, replacement: "8" }
        ],
        "compact",
        true
      ),
      true
    );
    assert.equal(rs.undo(rs.revision), true);
    assert.equal(rs.source(), before);
  } finally {
    editor.dispose();
    rs.close();
  }
}
console.log("Native literal delimited and Markdown edits preserve comments, geometry, atomicity and history.");

{
  const source =
    '@sheet Data [json]\r\n[{"name":"Ana","amount":2,"flag":true},\r\n// preserve\r\n{"name":"Luis","amount":1.234567890123456789,"flag":false,"extra":"unprojected"}]\r\n@sheet Local\r\n| 7 |';
  const rs = host.open(source),
    editor = createNativeTestSession({ source });
  try {
    const cases = [
      [1, 0, 'A "quoted" name'],
      [1, 1, "3e2"],
      [1, 2, "false"],
      [2, 0, ""]
    ];
    for (const [row, col, value] of cases) {
      const expected = editor.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex: row, colIndex: col }, source: value, mode: "content" });
      assert.equal(expected.ok, true, expected.message);
      assert.equal(rs.editCell(rs.revision, 0, row, col, value, "content"), true);
      assert.equal(rs.source(), expected.source);
      assert.ok(rs.source().includes("1.234567890123456789"));
      assert.ok(rs.source().includes('"extra":"unprojected"'));
      assert.ok(rs.source().includes("// preserve"));
    }
    const before = rs.source(),
      rev = rs.revision;
    assert.equal(
      rs.batch(
        rev,
        [
          { sheet: 0, row: 1, col: 0, replacement: "x" },
          { sheet: 0, row: 0, col: 1, replacement: "new header" }
        ],
        "compact",
        true
      ),
      false
    );
    assert.equal(rs.source(), before);
    assert.equal(rs.revision, rev);
    assert.equal(
      rs.batch(
        rev,
        [
          { sheet: 0, row: 1, col: 0, replacement: "x" },
          { sheet: 0, row: 2, col: 2, replacement: "true" }
        ],
        "compact",
        true
      ),
      true
    );
    assert.equal(rs.undo(rs.revision), true);
    assert.equal(rs.source(), before);
  } finally {
    editor.dispose();
    rs.close();
  }
  const missing = host.open('@sheet Data [json]\n[{"name":"A","value":2},{"name":"B"}]');
  try {
    assert.equal(missing.editCell(0, 0, 2, 1, "3", "content"), false);
    assert.equal(missing.revision, 0);
  } finally {
    missing.close();
  }
}
console.log("Native JSON scalar edits preserve exact unedited tokens, comments, missing fields and atomicity.");

for (const layout of ["compact", "pretty"]) {
  for (const source of ["", "// keep", "@sheet S", "@sheet S\r\n@header | A | B |\r\n| 1 |\r\n// preserve\r\n| 2 | 3 |\r\n@sheet T\r\n| 7 |"]) {
    const editor = createNativeTestSession({ source, sourceLayout: layout }),
      rs = host.open(source);
    try {
      const matrix = [
        ["8", "=1+2[bold]"],
        ["X", "Y"]
      ];
      const start = { sheetIndex: 0, rowIndex: 2, colIndex: 2 };
      const expected = editor.execute({ type: "paste-matrix", start, matrix });
      assert.equal(expected.ok, true, expected.message);
      const edits = matrix.flatMap((row, r) => row.map((replacement, c) => ({ sheet: 0, row: start.rowIndex + r, col: start.colIndex + c, replacement })));
      assert.equal(rs.batch(0, edits, layout, true), true, source);
      assert.equal(rs.source(), expected.source, source);
      assert.deepEqual(rs.workbook(), JSON.parse(JSON.stringify(host.parseDocument(expected.source).workbook)));
      assert.equal(rs.undo(rs.revision), true);
      assert.equal(rs.source(), source);
      assert.equal(rs.redo(rs.revision), true);
      assert.equal(rs.source(), expected.source);
    } finally {
      editor.dispose();
      rs.close();
    }
  }
  const header = "@sheet S\n@header | A[bold] | B |\n| 2 | =A*3 |";
  const editor = createNativeTestSession({ source: header, sourceLayout: layout }),
    rs = host.open(header);
  try {
    const command = { type: "update-cell", address: { sheetIndex: 0, rowIndex: 0, colIndex: 0 }, source: "Amount", mode: "content" };
    const expected = editor.execute(command);
    assert.equal(expected.ok, true, expected.message);
    assert.equal(rs.editCell(0, 0, 0, 0, "Amount", "content", layout), true);
    assert.deepEqual(rs.workbook(), host.parseDocument(expected.source).workbook);
    assert.equal(rs.source(), expected.source);
  } finally {
    editor.dispose();
    rs.close();
  }
}
console.log("Native row growth, empty-document materialization and header token commands preserve source and history.");

for (const layout of ["compact", "pretty"]) {
  const source = "@sheet S\r\n@view All [default] | @where X | @sort desc |\r\n@header | A | B | C |\r\n| X | < |\r\n// preserve\r\n| ^ | ^ | 3 |\r\n@sheet T\r\n| 7 |";
  const editor = createNativeTestSession({ source, sourceLayout: layout }),
    rs = host.open(source);
  editor.setSheetTableViewState("S", { enabled: false, columns: [] });
  try {
    for (const [command, run] of [
      [{ type: "add-column", sheetIndex: 0, afterColIndex: 0 }, () => rs.insertColumn(rs.revision, 0, 0, layout)],
      [{ type: "add-row", sheetIndex: 0, afterRowIndex: 1 }, () => rs.insertRow(rs.revision, 0, 1, layout)]
    ]) {
      const expected = editor.execute(command);
      assert.equal(expected.ok, true, expected.message);
      assert.equal(run(), true, JSON.stringify(command));
      assert.equal(rs.source(), expected.source);
      assert.deepEqual(rs.workbook(), host.parseDocument(expected.source).workbook);
    }
  } finally {
    editor.dispose();
    rs.close();
  }
  const irregular = source.replace("| ^ | ^ | 3 |", "| ^ | 2 | 3 |");
  const conflict = host.open(irregular);
  try {
    assert.equal(conflict.insertColumn(0, 0, 0, layout), false);
    assert.equal(conflict.source(), irregular);
    assert.equal(conflict.revision, 0);
  } finally {
    conflict.close();
  }
  const inherited = host.open("@sheet S\n@header | A | B |\n@defaults | Pending | |\n| | 2 |");
  try {
    assert.equal(inherited.insertColumn(0, 0, 0, layout), true);
    const cells = inherited.workbook().sheets[0].rows[1].cells;
    assert.deepEqual(
      cells.map((cell) => cell.raw),
      ["Pending", "", "2"]
    );
  } finally {
    inherited.close();
  }
  const blank = host.open("");
  try {
    assert.equal(blank.insertRow(0, 0, undefined, layout), true);
    assert.equal(blank.workbook().sheets[0].rows.length, 1);
  } finally {
    blank.close();
  }
}
console.log("Native structural inserts preserve ragged rows, saved rules, merges and inherited defaults.");

for (const ending of ["\n", "\r\n"]) {
  const source = ["@sheet First", "| 1 |", "@sheet Data [csv]", "name,amount", "Ana,2", "@width wide [width:36ch]", "@sheet Last", "| 3 |"].join(ending);
  const rs = host.open(source);
  try {
    assert.equal(rs.removeSheet(0, 1, "compact"), true);
    assert.deepEqual(
      rs.workbook().sheets.map((s) => s.name),
      ["First", "Last"]
    );
    assert.ok(rs.source().includes("@width wide [width:36ch]"));
    assert.ok(rs.source().includes(ending + "@sheet Last"));
    assert.equal(rs.undo(rs.revision), true);
    assert.equal(rs.source(), source);
  } finally {
    rs.close();
  }
}
{
  const source = "@sheet Data [csv]\n-> data.csv\n@sheet Local\n| 7 |";
  const inputs = [{ path: "data.csv", resolvedPath: "/workspace/data.csv", text: "a\n8\n" }];
  const rs = host.open(source, false, inputs);
  try {
    assert.equal(rs.removeSheet(0, 0), true);
    assert.equal(rs.snapshot().dependencies.length, 0);
    assert.equal(rs.replace(rs.revision, source), true);
    assert.equal(rs.snapshot().dependencies.length, 1);
    assert.equal(rs.workbook().sheets[0].rows[1].cells[0].value, 8);
    assert.equal(rs.replace(rs.revision, source.replace("data.csv", "other.csv")), false);
  } finally {
    rs.close();
  }
  const blank = host.open("");
  try {
    assert.equal(blank.appendSheet(0), true);
    assert.equal(blank.source(), "@sheet Sheet1\n\n@sheet Sheet2");
  } finally {
    blank.close();
  }
}
console.log("Sheet insertion/removal handles empty documents, foreign sheets, CRLF and retained external authority.");

// Exercise the real session seam rather than only testing the WASM ABI.
const { build } = await import("esbuild");
const { mkdtempSync, rmSync } = await import("node:fs");
const { resolve, join } = await import("node:path");
const { pathToFileURL } = await import("node:url");
const dir = mkdtempSync(resolve(".rust-verified-scalar-"));
try {
  const bundle = join(dir, "adapter.mjs");
  await build({
    stdin: {
      contents:
        'export {createRustCommandBackend} from "./packages/editor-core/src/rust-backend.ts"; export {createNativeSession} from "./packages/editor-core/src/native-session.ts";',
      resolveDir: process.cwd()
    },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: bundle
  });
  const { createRustCommandBackend, createNativeSession } = await import(pathToFileURL(bundle).href);
  for (const layout of ["compact", "pretty"]) {
    const source = "@sheet S\r\n@header | A | B |\r\n| 1 | 2 |\r\n// preserve\r\n| 3 | 4 |";
    const editor = createNativeTestSession({ source, sourceLayout: layout });
    const backend = createRustCommandBackend(host);
    let verified = 0,
      complex = 0;
    const rs = createNativeSession(
      { source, sourceLayout: layout },
      {
        ...backend,
        tryVerifiedScalar(...args) {
          const result = backend.tryVerifiedScalar(...args);
          if (result) verified++;
          return result;
        },
        tryCommand(...args) {
          complex++;
          return backend.tryCommand(...args);
        }
      }
    );
    try {
      for (const mode of ["source", "raw", "content"]) {
        const command = { type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, source: mode === "source" ? "9" : mode === "raw" ? "😀" : "", mode };
        const expected = editor.execute(command),
          actual = rs.execute(command);
        assert.equal(expected.ok, true);
        assert.equal(actual.ok, true);
        assert.equal(actual.source, expected.source);
        for (const field of ["source", "workbook", "sourceMap", "diagnostics"]) assert.deepEqual(actual.document[field], expected.document[field], field);
      }
      assert.equal(verified, 3);
      assert.equal(complex, 0);
      const formula = { type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 1 }, source: "=A*2[bold]", mode: "content" };
      assert.equal(rs.execute(formula).source, editor.execute(formula).source);
      assert.equal(verified, 3);
      assert.equal(complex, 1);
      for (let i = 0; i < 4; i++) {
        assert.equal(rs.undo("visual"), editor.undo("visual"));
        assert.equal(rs.getSnapshot().source, editor.getSnapshot().source);
      }
    } finally {
      editor.dispose();
      backend.dispose();
    }
  }
  // Source-only warnings must not silently route normal editing to the old planner.
  for (const layout of ["compact", "pretty"]) {
    const source = "@sheet S\r\n@header | A | B |\r\n| 2 | 3 |\r\n@unknown preserve-this\r\n@sheet T\r\n| keep |";
    const backend = createRustCommandBackend(host);
    let accepted = 0;
    const retained = createNativeSession(
      { source, sourceLayout: layout },
      {
        ...backend,
        onAccepted() {
          accepted++;
        }
      }
    );
    const reference = createNativeTestSession({ source, sourceLayout: layout });
    try {
      const cases = [
        { type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 1 }, source: "=A*4[bold]", mode: "content" },
        { type: "add-row", sheetIndex: 0, afterRowIndex: 1 },
        { type: "set-sheet-columns", sheetIndex: 0, mode: "fit" },
        { type: "rename-sheet", sheetIndex: 0, name: "Renamed" }
      ];
      for (const command of cases) {
        const expected = reference.execute(command),
          actual = retained.execute(command);
        assert.equal(expected.ok, true, expected.message);
        assert.equal(actual.ok, true, actual.message);
        assert.equal(actual.source, expected.source);
        assert.deepEqual(actual.document.workbook, expected.document.workbook);
        assert.ok(actual.source.includes("@unknown preserve-this"));
      }
      assert.equal(accepted, cases.length);
    } finally {
      reference.dispose();
      backend.dispose();
    }
  }
  // Visual reads of one sheet must not serialize the inactive sheet or source map.
  const reads = [],
    snapshots = [];
  const instrumented = {
    ...host,
    open(...args) {
      const handle = host.open(...args);
      return new Proxy(handle, {
        get(target, key, receiver) {
          if (key === "window")
            return (...args) => {
              reads.push(args);
              return target.window(...args);
            };
          if (key === "snapshot")
            return (...args) => {
              snapshots.push(args);
              return target.snapshot(...args);
            };
          return Reflect.get(target, key, receiver);
        }
      });
    }
  };
  const source = "@sheet First\n@header | A | B |\n|1|2|\n@sheet Second\n@header | X | Y |\n|3|4|";
  const backend = createRustCommandBackend(instrumented);
  const retained = createNativeSession({ source }, backend);
  const oracle = createNativeTestSession({ source });
  try {
    const old = retained.getSnapshot().document;
    assert.deepEqual(
      old.workbook.sheets.map((s) => s.name),
      ["First", "Second"]
    );
    assert.deepEqual(reads, []);
    const reference = oracle.getSnapshot().document.workbook;
    assert.deepEqual(old.workbook.sheets[0], reference.sheets[0]);
    assert.deepEqual(
      reads.map((a) => a[0]),
      [0]
    );
    retained.setSource(source.replace("|3|4|", "|5|6|"));
    assert.deepEqual(old.workbook.sheets[1], reference.sheets[1]);
    assert.deepEqual(
      reads.map((a) => a[0]),
      [0, 1]
    );
    assert.equal(retained.getSnapshot().document.workbook.sheets[1].rows[1].cells[0].raw, "5");
    assert.deepEqual(snapshots, []);
  } finally {
    oracle.dispose();
    backend.dispose();
  }
  // The actual session uses the verified native structural planner. Reading
  // a source map to compare an oracle would be an unnecessary full snapshot.
  for (const layout of ["compact", "pretty"]) {
    snapshots.length = 0;
    const source = "@sheet S\n@header | A | B |\n| 2 | =A*3 |\n// preserve\n| 3 | 4 |";
    let accepted = 0;
    const backend = createRustCommandBackend(instrumented);
    const retained = createNativeSession(
      { source, sourceLayout: layout },
      {
        ...backend,
        onAccepted() {
          accepted++;
        }
      }
    );
    const reference = createNativeTestSession({ source, sourceLayout: layout });
    try {
      const cases = [
        { type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 1 }, source: "=A*4[bold]", mode: "content" },
        { type: "set-sheet-columns", sheetIndex: 0, mode: "fit" },
        { type: "add-row", sheetIndex: 0, afterRowIndex: 1 },
        { type: "add-column", sheetIndex: 0, afterColIndex: 0 },
        { type: "save-view", sheetIndex: 0, name: "All", columns: [{ sort: "asc" }] }
      ];
      for (const command of cases) {
        const expected = reference.execute(command),
          actual = retained.execute(command);
        assert.equal(actual.ok, true, actual.message);
        assert.equal(expected.ok, true, expected.message);
        assert.equal(actual.source, expected.source);
        assert.deepEqual(actual.document.workbook, expected.document.workbook);
      }
      assert.equal(accepted, cases.length);
      assert.deepEqual(snapshots, []);
      // UI view locks still reject changes atomically; the subsequent
      // command must use the original revision, not the rejected candidate.
      const locked = "@sheet Locked\n@view Active [default] | @sort asc |\n@header | A | B |\n| 2 | 3 |";
      retained.setSource(locked);
      const failed = retained.execute({ type: "add-row", sheetIndex: 0 });
      assert.equal(failed.ok, false);
      assert.equal(retained.getSnapshot().source, locked);
      assert.equal(retained.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, mode: "content", source: "9" }).ok, true);
      assert.equal(accepted, cases.length + 1);
      const batchSource = "@sheet Batch\n@header | A | B |\n| 2 | 3 |\n// preserve\n| 4 | 5 |";
      retained.setSource(batchSource);
      reference.setSource(batchSource);
      const batch = {
        type: "batch",
        commands: [
          { type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, source: "9", mode: "content" },
          { type: "batch", commands: [{ type: "update-cell", address: { sheetIndex: 0, rowIndex: 2, colIndex: 1 }, source: "=A*2", mode: "source" }] },
          { type: "set-sheet-columns", sheetIndex: 0, mode: "fit" }
        ]
      };
      const expected = reference.execute(batch),
        actual = retained.execute(batch);
      assert.equal(expected.ok, true, expected.message);
      assert.equal(actual.ok, true, actual.message);
      assert.equal(actual.source, expected.source);
      assert.deepEqual(actual.document.workbook, expected.document.workbook);
      assert.equal(accepted, cases.length + 2);
      const invalid = { type: "batch", commands: [batch.commands[0], { type: "remove-sheet", sheetIndex: 42 }] };
      const before = retained.getSnapshot();
      assert.equal(retained.execute(invalid).ok, false);
      assert.equal(retained.getSnapshot(), before);
      assert.equal(backend.tryParse(before.source).source, before.source);
      assert.equal(retained.undo("visual"), true);
      assert.equal(retained.getSnapshot().source, batchSource);
      assert.equal(retained.redo("visual"), true);
      assert.equal(retained.getSnapshot().source, actual.source);
    } finally {
      reference.dispose();
      backend.dispose();
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("Verified public session and direct native ABI dispatch; scalar delta and lazy projection contracts.");

for (const layout of ["compact", "pretty"]) {
  const source = '@sheet Sales\n@header | Week[0d] | Amount |\n@defaults | | 5 |\n| 1 | |\n@sheet Broken [json]\n[{"name":"A"}]XY';
  const rs = host.open(source),
    editor = createNativeTestSession({ source, sourceLayout: layout });
  try {
    const before = rs.workbook().sheets[1];
    const command = { type: "update-cell", address: { sheetIndex: 0, rowIndex: 0, colIndex: 0 }, source: "Visual edit", mode: "source" };
    const expected = editor.execute(command);
    assert.equal(expected.ok, true, expected.message);
    assert.equal(rs.editCell(0, 0, 0, 0, "Visual edit", "source", layout), true);
    assert.equal(rs.source(), expected.source);
    assert.deepEqual(rs.workbook().sheets[1], before);
    assert.equal(rs.summary().diagnostics[0].code, "foreign-format-error");
    const revision = rs.revision;
    assert.equal(rs.editCell(revision, 1, 0, 0, "changed", "content", layout), false);
    assert.equal(rs.revision, revision);
  } finally {
    editor.dispose();
    rs.close();
  }
}
console.log("An incomplete foreign sheet does not prevent verified edits in unrelated native sheets.");
