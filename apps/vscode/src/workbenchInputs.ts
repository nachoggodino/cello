import { getRustRuntime } from "./rustRuntime.js";
import { createExternalSourceResolver } from "./externalSources.js";
import type { ExternalSourceContext } from "./externalSources.js";
import type { ExternalInput } from "./workbenchProtocol.js";

export function readWorkbenchInputs(source: string, context: ExternalSourceContext): ExternalInput[] {
  const inputs = new Map<string, ExternalInput>();
  try {
    const resolver = createExternalSourceResolver(context);
    getRustRuntime().prepareValidation(source, {
      structuralOnly: true,
      baseDir: resolver.baseDir,
      readExternalSource(path, readContext) {
        try {
          const content = resolver.readExternalSource(path, readContext);
          if (new TextEncoder().encode(content).byteLength > 10 * 1024 * 1024) throw new Error("External source exceeds the 10 MiB limit.");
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
  return [...inputs.values()];
}
