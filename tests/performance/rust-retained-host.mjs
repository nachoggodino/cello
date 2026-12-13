export async function makeRetainedHost(bytes) {
  const start = performance.now();
  const { instance } = await WebAssembly.instantiate(bytes);
  const initializationMs = performance.now() - start;
  const e = instance.exports;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  function input(value, fn) {
    const bytes = encoder.encode(value);
    const ptr = e.allocate(bytes.length);
    try {
      new Uint8Array(e.memory.buffer, ptr, bytes.length).set(bytes);
      return fn(ptr, bytes.length);
    } finally { e.release(ptr, bytes.length); }
  }
  function output(packed) {
    if (packed === 0n) throw new Error("invalid document operation");
    const ptr = Number(packed & 0xffffffffn);
    const len = Number(packed >> 32n & 0xffffffffn);
    try {
      return decoder.decode(new Uint8Array(e.memory.buffer, ptr, len));
    } finally { e.release(ptr, len); }
  }
  function open(source) {
    const id = input(source, e.open_document);
    if (!id) throw new Error("unsupported source");
    let closed = false;
    function live() { if (closed) throw new Error("closed document"); }
    return {
      get revision() { live(); return Number(e.document_revision(id)); },
      source() { live(); return output(e.document_source(id)); },
      window(sheet, start, count) { live(); return JSON.parse(output(e.document_window(id, sheet, start, count))); },
      edit(expected, sheet, row, col, value, layout = "compact") {
        live();
        if (!Number.isInteger(expected) || expected < 0 || expected > 0xffffffff) throw new Error("invalid revision");
        return Boolean(input(value, (ptr, len) => e.document_edit_scalar(id, expected, sheet, row, col, ptr, len, layout === "pretty" ? 1 : 0)));
      },
      close() { if (!closed) { e.close_document(id); closed = true; } }
    };
  }
  return { open, initializationMs, memoryBytes: () => e.memory.buffer.byteLength };
}
