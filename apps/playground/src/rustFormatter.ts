// Experimental opt-in adapter. The ordinary playground never loads this module.
type WasmFormatter = {
  memory: WebAssembly.Memory;
  allocate: (length: number) => number;
  release: (pointer: number, length: number) => void;
  format_semantic: (pointer: number, length: number, pretty: number) => bigint;
};

type Formatter = (source: string, layout: "compact" | "pretty") => string | undefined;
let loading: Promise<Formatter> | undefined;

async function initialize(): Promise<Formatter> {
  const response = await fetch(import.meta.env.BASE_URL + "cello-core-experiment.wasm");
  if (!response.ok) throw new Error("Rust formatter unavailable");
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
  const wasm = instance.exports as unknown as WasmFormatter;
  if (typeof wasm.format_semantic !== "function") throw new Error("Unsupported Rust formatter ABI");
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  return (source, layout) => {
    // JS can contain unpaired UTF-16 surrogates, which UTF-8 would silently replace.
    for (let index = 0; index < source.length; index += 1) {
      const code = source.charCodeAt(index);
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = source.charCodeAt(++index);
        if (!(next >= 0xdc00 && next <= 0xdfff)) return undefined;
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        return undefined;
      }
    }
    const input = encoder.encode(source);
    const pointer = wasm.allocate(input.length);
    try {
      new Uint8Array(wasm.memory.buffer, pointer, input.length).set(input);
      const packed = wasm.format_semantic(pointer, input.length, layout === "pretty" ? 1 : 0);
      if (packed === 0n) return undefined;
      const out = Number(packed & 0xffffffffn);
      const length = Number((packed >> 32n) & 0xffffffffn);
      try {
        return decoder.decode(new Uint8Array(wasm.memory.buffer, out, length));
      } finally {
        wasm.release(out, length);
      }
    } finally {
      wasm.release(pointer, input.length);
    }
  };
}

export async function loadRustFormatter(): Promise<Formatter | undefined> {
  try {
    loading ??= initialize();
    return await loading;
  } catch {
    loading = undefined;
    return undefined;
  }
}
