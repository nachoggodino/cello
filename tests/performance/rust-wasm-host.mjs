export async function makeFormatter(bytes) {
  const start = performance.now();
  const { instance } = await WebAssembly.instantiate(bytes);
  const initializationMs = performance.now() - start;
  const { memory, allocate, release, format } = instance.exports;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  function formatSource(source, layout) {
    const input = encoder.encode(source);
    const ptr = allocate(input.length);
    try {
      new Uint8Array(memory.buffer, ptr, input.length).set(input);
      const packed = format(ptr, input.length, layout === "pretty" ? 1 : 0);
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
  return { formatSource, initializationMs, memoryBytes: () => memory.buffer.byteLength };
}
