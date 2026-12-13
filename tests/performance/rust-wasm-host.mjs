export async function makeFormatter(bytes) {
  const start = performance.now();
  const { instance } = await WebAssembly.instantiate(bytes);
  const initializationMs = performance.now() - start;
  const { memory, allocate, release, format_semantic, parse_native_document } = instance.exports;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  function invoke(source, operation) {
    const input = encoder.encode(source);
    const ptr = allocate(input.length);
    try {
      new Uint8Array(memory.buffer, ptr, input.length).set(input);
      const packed = operation(ptr, input.length);
      if (packed === 0n) throw new Error("unsupported source");
      const outPtr = Number(packed & 0xffffffffn);
      const outLen = Number(packed >> 32n & 0xffffffffn);
      try {
        return decoder.decode(new Uint8Array(memory.buffer, outPtr, outLen));
      } finally {
        release(outPtr, outLen);
      }
    } finally {
      release(ptr, input.length);
    }
  }
  function formatSource(source, layout) { return invoke(source, (ptr, len) => format_semantic(ptr, len, layout === "pretty" ? 1 : 0)); }
  function parseDocument(source) { return JSON.parse(invoke(source, parse_native_document)); }
  return { formatSource, parseDocument, initializationMs, memoryBytes: () => memory.buffer.byteLength };
}
