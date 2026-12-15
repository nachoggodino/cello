import { afterEach } from "vitest";
import { host } from "./native-core.js";
import { createNativeSession } from "../packages/editor-core/src/native-session.js";
import { createRustCommandBackend } from "../packages/editor-core/src/rust-backend.js";
import type { RustCommandBackend } from "../packages/editor-core/src/rust-backend.js";
import type { CreateEditorSessionOptions } from "../packages/editor-core/src/session-model.js";

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) dispose();
});

export function createTestSession(options: CreateEditorSessionOptions, decorate: (backend: RustCommandBackend) => RustCommandBackend = (backend) => backend) {
  const backend = createRustCommandBackend(host, {
    ...(options.strict === undefined ? {} : { strict: options.strict }),
    ...(options.anonymousSheetName === undefined ? {} : { anonymousSheetName: options.anonymousSheetName }),
    ...(options.baseDir === undefined ? {} : { baseDir: options.baseDir }),
    ...(options.readExternalSource === undefined ? {} : { readExternalSource: options.readExternalSource })
  });
  disposers.push(() => backend.dispose());
  return createNativeSession(options, decorate(backend));
}
