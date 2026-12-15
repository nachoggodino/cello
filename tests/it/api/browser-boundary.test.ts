import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const browserEntrySources = [
  "packages/core/src/runtime.ts",
  "packages/core/src/evaluator/native.ts",
  "packages/core/src/renderer/shell.ts",
  "packages/core/src/wasm/host.ts",
  "packages/editor-core/src/native-runtime.ts",
  "packages/editor-core/src/native-session.ts",
  "packages/editor-core/src/public.ts",
  "packages/editor-react/src/index.ts"
];

describe("browser package boundary", () => {
  it("does not import Node built-ins from browser entry modules", () => {
    for (const relativePath of browserEntrySources) {
      expect(readFileSync(resolve(root, relativePath), "utf8"), relativePath).not.toMatch(/from ["'](?:node:|fs["']|path["']|url["'])/);
    }
  });
});
