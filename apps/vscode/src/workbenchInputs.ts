import { getRustRuntime } from "./rustRuntime.js";
import { createExternalSourceResolver } from "./externalSources.js";
import type { ExternalSourceContext, ExternalSourceCache } from "./externalSources.js";
import type { ExternalInput } from "./workbenchProtocol.js";

const maxExternalBytes = 10 * 1024 * 1024;

/** Cache only inputs referenced by the latest document. The Rust parser owns discovery. */
export class WorkbenchInputs {
  private cache: ExternalSourceCache = new Map();

  read(source: string, context: ExternalSourceContext): ExternalInput[] {
    const nextCache: ExternalSourceCache = new Map();
    const inputs = new Map<string, ExternalInput>();
    // The literal import marker is required by BYLAWS; skip discovery for ordinary workbooks.
    if (source.includes("->")) {
      try {
        const resolver = createExternalSourceResolver(context, { maxBytes: maxExternalBytes, previous: this.cache, current: nextCache });
        getRustRuntime().prepareValidation(source, {
          structuralOnly: true,
          baseDir: resolver.baseDir,
          readExternalSource(path, readContext) {
            try {
              const content = resolver.readExternalSource(path, readContext);
              inputs.set(path, { path, text: content });
              return content;
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              inputs.set(path, { path, error: message });
              throw error;
            }
          }
        });
      } catch {
        // The local Rust session reports parser failures, including unavailable inputs.
      }
    }
    this.cache = nextCache;
    return [...inputs.values()];
  }
}
