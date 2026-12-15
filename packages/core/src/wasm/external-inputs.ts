import type { ParseOptions } from "../shared/types.js";
import type { WasmHost, WasmExternalInput } from "./host.js";
import { resolveExternalSourcePath } from "../shared/external-path.js";

// Capability reads are cached only for this operation, including failures.
// Paths resolving to the same file share one authorized read.
export function cachedOptions<T extends ParseOptions>(options: T): T {
  const read = options.readExternalSource;
  if (!read) return options;
  const cache = new Map<string, { text: string } | { error: unknown }>();
  return {
    ...options,
    readExternalSource(path, context) {
      let entry = cache.get(context.resolvedPath);
      if (!entry) {
        try {
          entry = { text: read(path, context) };
        } catch (error) {
          entry = { error };
        }
        cache.set(context.resolvedPath, entry);
      }
      if ("error" in entry) throw entry.error;
      return entry.text;
    }
  };
}
export function externalInputs(host: WasmHost, source: string, options: ParseOptions): WasmExternalInput[] {
  // Only the canonical Rust parser determines which declarations are legal.
  // The host returns an authorized result or a bounded failure; Rust owns
  // the diagnostic, dependency and read-only source-map semantics.
  // The host may lower the per-file byte limit, but may not bypass the
  // hard WASM transport bound with a higher custom limit.
  const hardMaxBytes = 10 * 1024 * 1024;
  if ((options.externalLimits?.maxBytes ?? hardMaxBytes) > hardMaxBytes) {
    options = { ...options, externalLimits: { ...options.externalLimits, maxBytes: hardMaxBytes } };
  }
  return host.externalRequests(source).map((path) => {
    if (!options.readExternalSource) return { path, error: "This host did not provide external-source file access." };
    try {
      return { path, ...loadExternalSourceText(options, path) };
    } catch (error) {
      return { path, error: error instanceof Error ? error.message : String(error) };
    }
  });
}

function loadExternalSourceText(options: ParseOptions, rawPath: string): { resolvedPath: string; text: string } {
  const baseDir = options.baseDir ?? ".";
  const resolvedPath = resolveExternalSourcePath(baseDir, rawPath);
  const readExternalSource = options.readExternalSource;
  if (!readExternalSource) {
    throw new Error("External-source file access is unavailable.");
  }
  const text = readExternalSource(rawPath, { baseDir, resolvedPath }).replace(/\r\n?/g, "\n");
  assertExternalTextLimits(text, options);
  return { resolvedPath, text };
}

function assertExternalTextLimits(text: string, options: ParseOptions): void {
  if (text.includes("\uFFFD")) {
    throw new Error("External source is not valid UTF-8 text.");
  }
  const maxBytes = options.externalLimits?.maxBytes ?? 10 * 1024 * 1024;
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new Error(`External source exceeds the ${maxBytes}-byte limit.`);
  }
}
