import type { EditorDocumentCommand } from "./document-command-model.js";
import type { CellRange } from "./ranges.js";
import { TEXT_TONES } from "./model.js";

/** Current schema version for commands persisted or sent across automation boundaries. */
export const EDITOR_COMMAND_SCHEMA_VERSION = 1 as const;

/** Stable envelope for a persisted editor command. */
export interface PersistedEditorCommand {
  schemaVersion: typeof EDITOR_COMMAND_SCHEMA_VERSION;
  command: EditorDocumentCommand;
}

export type PersistedEditorCommandErrorCode = "invalid-envelope" | "unsupported-version" | "invalid-command";

export type PersistedEditorCommandParseResult = { ok: true; value: PersistedEditorCommand } | { ok: false; error: { code: PersistedEditorCommandErrorCode; message: string } };

/** Wraps an in-memory command for persistence or automation. */
export function createPersistedEditorCommand(command: EditorDocumentCommand): PersistedEditorCommand {
  return { schemaVersion: EDITOR_COMMAND_SCHEMA_VERSION, command };
}

/** Parses and structurally validates a command received from an untrusted boundary. */
export function parsePersistedEditorCommand(input: unknown): PersistedEditorCommandParseResult {
  if (!isRecord(input) || !hasOnlyKeys(input, ["schemaVersion", "command"]) || !("schemaVersion" in input) || !("command" in input)) {
    return failure("invalid-envelope", "Persisted editor commands require schemaVersion and command.");
  }
  if (input.schemaVersion !== EDITOR_COMMAND_SCHEMA_VERSION) {
    return failure("unsupported-version", `Unsupported editor command schema version: ${String(input.schemaVersion)}.`);
  }
  if (!isCommand(input.command, new Set())) {
    return failure("invalid-command", "The persisted editor command payload is invalid.");
  }
  return { ok: true, value: { schemaVersion: EDITOR_COMMAND_SCHEMA_VERSION, command: input.command } };
}

function failure(code: PersistedEditorCommandErrorCode, message: string): PersistedEditorCommandParseResult {
  return { ok: false, error: { code, message } };
}

type Validator = (value: unknown, ancestors: ReadonlySet<object>) => boolean;
type Shape = Record<string, Validator>;

function isCommand(value: unknown, ancestors: ReadonlySet<object>): value is EditorDocumentCommand {
  if (!isRecord(value) || typeof value.type !== "string" || ancestors.has(value)) return false;
  const type = value.type as EditorDocumentCommand["type"];
  const shapes = (commandShapes ??= buildCommandShapes());
  if (!Object.hasOwn(shapes, type)) return false;
  return matchesShape(value, shapes[type], new Set(ancestors).add(value), "type");
}

function matchesShape(value: Record<string, unknown>, shape: Shape, ancestors: ReadonlySet<object>, discriminant?: string): boolean {
  return Object.keys(value).every((key) => key === discriminant || Object.hasOwn(shape, key)) && Object.entries(shape).every(([key, check]) => check(value[key], ancestors));
}

function object(shape: Shape): Validator {
  return (value, ancestors) => isRecord(value) && matchesShape(value, shape, ancestors);
}

function arrayOf(check: Validator, minimum = 0): Validator {
  return (value, ancestors) => Array.isArray(value) && value.length >= minimum && value.every((item: unknown) => check(item, ancestors));
}

function optional(check: Validator): Validator {
  return (value, ancestors) => value === undefined || check(value, ancestors);
}

function oneOf(...options: string[]): Validator {
  return (value) => typeof value === "string" && options.includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

type CommandShapes = Record<EditorDocumentCommand["type"], Shape>;
let commandShapes: CommandShapes | undefined;

const string: Validator = (value) => typeof value === "string";
const boolean: Validator = (value) => typeof value === "boolean";
const index: Validator = (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value < 0xffffffff;

function hasOrderedBounds(value: CellRange): boolean {
  return value.startRow <= value.endRow && value.startCol <= value.endCol;
}

function buildCommandShapes(): CommandShapes {
  const { sheet, column, address, range, target, viewRule } = commandFields();
  // Keep the persisted shape exhaustive against the public command union.
  return {
    "update-cell": { address, source: string, mode: oneOf("source", "content", "raw") },
    "update-default": { ...column, source: string, ensureHeader: optional(boolean) },
    "update-header": { ...column, source: string },
    "update-modifiers": { target, source: string },
    "toggle-modifier": { target, key: oneOf("bold", "italic", "strike") },
    "set-color": { target, key: oneOf("bg", "color"), value: string },
    "set-unit": { target, value: oneOf("", "€", "$", "£", "%") },
    "set-digits": { target, value: optional((value) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100) },
    "remove-row": { ...sheet, rowIndex: index },
    "remove-column": column,
    "unmerge-cell": { address },
    "set-tone": { target, value: oneOf(...TEXT_TONES) },
    "set-sheet-columns": { ...sheet, mode: optional(oneOf("normal", "fit")) },
    "set-sheet-rows": { ...sheet, mode: optional(oneOf("wrap", "ellipsis")) },
    "toggle-column-fit": column,
    "set-column-width": { ...column, value: optional(string) },
    "toggle-row-wrap": { address },
    "set-row-height": { address, value: optional(string) },
    "merge-cell": { address, direction: oneOf("left", "up") },
    "save-view": { ...sheet, name: string, columns: arrayOf(viewRule) },
    "add-row": { ...sheet, afterRowIndex: optional(index) },
    "add-column": { ...sheet, afterColIndex: optional(index) },
    "add-sheet": {},
    "remove-sheet": sheet,
    "rename-sheet": { ...sheet, name: string },
    "clear-range": { range, includeModifiers: boolean },
    "fill-range": { range, source: string },
    "paste-matrix": { start: address, matrix: arrayOf(arrayOf(string, 1), 1) },
    batch: { commands: arrayOf(isCommand, 1) }
  };
}

function commandFields() {
  const sheet = { sheetIndex: index };
  const column = { ...sheet, colIndex: index };
  const address = object({ ...column, rowIndex: index });
  const rangeBounds = object({ ...sheet, startRow: index, endRow: index, startCol: index, endCol: index });
  const range: Validator = (value, ancestors) => rangeBounds(value, ancestors) && hasOrderedBounds(value as CellRange);
  const addressTarget = object({ scope: oneOf("cell", "row"), addresses: arrayOf(address, 1) });
  const columnTarget = object({ scope: oneOf("column"), ...sheet, colIndexes: arrayOf(index, 1) });
  const target: Validator = (value, ancestors) => addressTarget(value, ancestors) || columnTarget(value, ancestors);
  const viewRule = object({ filter: optional(string), sort: optional(oneOf("asc", "desc")) });

  return { sheet, column, address, range, target, viewRule };
}
