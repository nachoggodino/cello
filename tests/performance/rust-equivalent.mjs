// Deliberately mirrors the restricted Rust algorithm, without a semantic AST.
export function formatPlain(source, layout) {
  const pretty = layout === "pretty";
  const output = [];
  let rows = [];
  let seenSheet = false;
  let seenHeader = false;
  let seenRow = false;
  const trim = (value) => value.replace(/^[ \t]+|[ \t]+$/g, "");
  const plain = (value) => /^[A-Za-z0-9 \t._+\-]*$/.test(value);
  function flush() {
    if (!rows.length) return;
    let prefixWidth = 0;
    const widths = [];
    if (pretty) {
      for (const { prefix, cells } of rows) {
        prefixWidth = Math.max(prefixWidth, prefix.length);
        for (let i = 0; i < cells.length; i++) widths[i] = Math.max(widths[i] ?? 0, cells[i].length);
      }
    }
    for (const { prefix, cells, ending } of rows) {
      const leading = pretty ? prefix + (prefixWidth ? " ".repeat(prefixWidth - prefix.length + 1) : "") : prefix + (prefix ? " " : "");
      const body = pretty ? cells.map((cell, i) => " " + cell.padEnd(widths[i]) + " ").join("|") : cells.join("|");
      output.push(leading + "|" + body + "|" + ending);
    }
    rows = [];
  }
  for (const raw of source.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const ending = raw.endsWith("\r\n") ? "\r\n" : raw.endsWith("\n") ? "\n" : "";
    const content = trim(raw.slice(0, raw.length - ending.length));
    if (!content || content.startsWith("//")) {
      flush();
      output.push(raw);
      continue;
    }
    if (content.startsWith("@sheet ")) {
      const name = content.slice(7);
      if (seenSheet || !trim(name) || !plain(name)) throw new Error("unsupported sheet declaration");
      seenSheet = true;
      flush();
      output.push(raw);
      continue;
    }
    const pipe = content.indexOf("|");
    if (!seenSheet || pipe < 0 || !content.endsWith("|") || pipe === content.length - 1) throw new Error("unsupported line");
    const prefix = trim(content.slice(0, pipe));
    if (prefix === "@header") {
      if (seenHeader || seenRow) throw new Error("unsupported header position");
      seenHeader = true;
    } else if (prefix) {
      throw new Error("unsupported row prefix");
    } else {
      seenRow = true;
    }
    const cells = content.slice(pipe + 1, -1).split("|").map(trim);
    if (!cells.every(plain)) throw new Error("unsupported cell syntax");
    rows.push({ prefix, cells, ending });
  }
  flush();
  return output.join("");
}
