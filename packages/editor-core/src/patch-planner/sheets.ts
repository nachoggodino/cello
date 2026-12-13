import type { SheetFormat } from "../../../core/src/internal.js";
import type { EditorCell, EditorDocument, EditorSheet, EditorSheetSourceLocation, EditorWorkbook } from "../model.js";
import { isJsonNumber } from "../source.js";
import { rowEqual, sheetEqual, sheetFormatsEqual, sheetLayoutsEqual, sheetsEqual } from "../equality.js";
import { emitDelimitedRow, emitEditorSheet, emitEditorSheetDeclaration, emitEditorSheetName, emitForeignEditorSheet } from "../syntax-emitter.js";
import { expandRemovedSheetSpan, getSourceLineEnding, toLineEndings } from "./source.js";
import type { PatchPlan, SourcePatch } from "./types.js";

export interface SheetStructurePlan {
  handled: boolean;
  plan: PatchPlan;
}

export function createImplicitSheetLocation(): EditorSheetSourceLocation {
  return {
    sheetSpan: { start: 0, end: 0 },
    rows: [],
    views: [],
    externalSources: [],
    editable: true,
    format: { kind: "cello" }
  };
}

export function planSheetStructure(document: EditorDocument, nextWorkbook: EditorWorkbook, lineEnding: string): SheetStructurePlan {
  const current = document.workbook;
  const addition = planSheetAddition(document, nextWorkbook, lineEnding);
  if (addition) {
    return { handled: true, plan: addition };
  }
  if (shouldMaterializeImplicitWorkbook(document, nextWorkbook)) {
    return { handled: true, plan: materializeImplicitWorkbook(document, nextWorkbook, lineEnding) };
  }
  if (nextWorkbook.sheets.length === current.sheets.length - 1) {
    return { handled: true, plan: planSheetRemoval(document, nextWorkbook) };
  }
  if (nextWorkbook.sheets.length !== current.sheets.length) {
    return {
      handled: true,
      plan: { reason: "unsupported-source-region", message: "This sheet count change cannot be source-preserved yet." }
    };
  }
  return { handled: false, plan: [] };
}

export function planSheetDeclaration(source: string, sourceSheet: EditorSheetSourceLocation, current: EditorSheet, next: EditorSheet): SourcePatch | undefined {
  const nameChanged = current.name !== next.name;
  const layoutChanged = !sheetLayoutsEqual(current.layout, next.layout);
  if (!nameChanged && !layoutChanged) {
    return undefined;
  }
  if (!sourceSheet.declaration) {
    return {
      span: { start: sourceSheet.sheetSpan.start, end: sourceSheet.sheetSpan.start },
      text: `${emitEditorSheetDeclaration(next)}${getSourceLineEnding(source)}`
    };
  }
  if (nameChanged && !layoutChanged) {
    return { span: sourceSheet.declaration.nameSpan, text: emitEditorSheetName(next.name) };
  }
  return { span: sourceSheet.declaration.lineSpan, text: emitEditorSheetDeclaration(next) };
}

export function planForeignSheet(document: EditorDocument, sourceSheet: EditorSheetSourceLocation, current: EditorSheet, next: EditorSheet, lineEnding: string): PatchPlan {
  if (document.diagnostics.some((diagnostic) => diagnostic.severity === "error" && diagnostic.sheet === current.name)) {
    return {
      reason: "source-provenance-required",
      message: `Sheet "${current.name}" has format errors, so its source region cannot be rewritten safely.`
    };
  }
  if (!sheetFormatsEqual(current.format, next.format)) {
    return {
      reason: "unsupported-source-region",
      message: "Keep the declared sheet format when editing."
    };
  }
  if (hasNativeOnlyFeatures(next)) {
    return {
      reason: "unsupported-source-region",
      message: `${formatLabel(current.format)} sheets accept literal values only.`
    };
  }
  if (current.format.kind === "json") return planJsonEdits(document.source, sourceSheet, current, next);
  if (current.format.kind === "delimited") {
    if (next.rows.some((row) => row.cells.some((cell) => /[\r\n]/.test(cell.raw))))
      return { reason: "unsupported-source-region", message: "Multiline delimited fields are unsupported." };
    if (current.rows.length === next.rows.length) return planDelimitedRows(document.source, sourceSheet, current, next, current.format.delimiter);
  }
  return [{ span: sourceSheet.sheetSpan, text: toLineEndings(emitForeignEditorSheet(next), lineEnding) }];
}

function planDelimitedRows(source: string, location: EditorSheetSourceLocation, current: EditorSheet, next: EditorSheet, delimiter: string): PatchPlan {
  const declaration = planSheetDeclaration(source, location, current, next);
  const patches: SourcePatch[] = declaration ? [declaration] : [];
  for (const [index, row] of next.rows.entries()) {
    if (rowEqual(row, current.rows[index])) continue;
    const span = location.rows[index]?.lineSpan;
    if (!span) return { reason: "stale-source-map", message: "Missing delimited row." };
    patches.push({ span, text: emitDelimitedRow(row, delimiter) });
  }
  return patches;
}

export function readonlySheetFailure(current: EditorSheet, sourceSheet: EditorSheetSourceLocation): PatchPlan {
  const external = sourceSheet.externalSources.length > 0;
  return {
    reason: external ? "external-source-unavailable" : "unsupported-source-region",
    message: buildReadonlySheetMessage(current.name, sourceSheet.format, external)
  };
}

function planSheetAddition(document: EditorDocument, nextWorkbook: EditorWorkbook, lineEnding: string): SourcePatch[] | undefined {
  const current = document.workbook;
  if (nextWorkbook.sheets.length !== current.sheets.length + 1 || !sheetsEqual(nextWorkbook.sheets.slice(0, -1), current.sheets)) {
    return undefined;
  }
  if (document.source.length === 0) {
    return [{ span: { start: 0, end: 0 }, text: toLineEndings(nextWorkbook.sheets.map(emitEditorSheet).join("\n\n"), lineEnding) }];
  }
  const patches: SourcePatch[] = [];
  const firstSourceSheet = document.sourceMap.sheets[0];
  const firstCurrentSheet = current.sheets[0];
  if (firstSourceSheet && firstCurrentSheet && !firstSourceSheet.declaration) {
    patches.push({
      span: { start: firstSourceSheet.sheetSpan.start, end: firstSourceSheet.sheetSpan.start },
      text: `${emitEditorSheetDeclaration(firstCurrentSheet)}${lineEnding}`
    });
  }
  const appendedSheet = nextWorkbook.sheets.at(-1);
  if (!appendedSheet) {
    return [];
  }
  const emittedSheet = toLineEndings(emitEditorSheet(appendedSheet), lineEnding);
  patches.push({
    span: { start: document.source.length, end: document.source.length },
    text: `${document.source.endsWith(lineEnding) ? lineEnding : lineEnding + lineEnding}${emittedSheet}`
  });
  return patches;
}

function planSheetRemoval(document: EditorDocument, nextWorkbook: EditorWorkbook): PatchPlan {
  const removedIndex = document.workbook.sheets.findIndex((sheet, index) => !sheetsEqual([sheet], [nextWorkbook.sheets[index] as EditorSheet]));
  const sourceSheet = document.sourceMap.sheets[removedIndex];
  if (!sourceSheet) {
    return { reason: "stale-source-map", message: "The removed sheet could not be mapped to source." };
  }
  return [{ span: expandRemovedSheetSpan(document.source, sourceSheet.sheetSpan), text: "" }];
}

function shouldMaterializeImplicitWorkbook(document: EditorDocument, nextWorkbook: EditorWorkbook): boolean {
  return document.sourceMap.sheets.some(
    (sourceSheet, sheetIndex) =>
      !sourceSheet.declaration && sourceSheet.rows.length === 0 && !sourceSheet.defaults && !sheetEqual(document.workbook.sheets[sheetIndex], nextWorkbook.sheets[sheetIndex])
  );
}

function materializeImplicitWorkbook(document: EditorDocument, nextWorkbook: EditorWorkbook, lineEnding: string): SourcePatch[] {
  if (document.source.length === 0) {
    return [{ span: { start: 0, end: 0 }, text: toLineEndings(nextWorkbook.sheets.map(emitEditorSheet).join("\n\n"), lineEnding) }];
  }
  const sheet = nextWorkbook.sheets[0];
  if (!sheet) {
    return [];
  }
  const emitted = emitEditorSheet(sheet);
  const [declaration = emitEditorSheetDeclaration(sheet), ...bodyLines] = emitted.split("\n");
  const patches: SourcePatch[] = [{ span: { start: 0, end: 0 }, text: `${declaration}${lineEnding}` }];
  if (bodyLines.length > 0) {
    patches.push({
      span: { start: document.source.length, end: document.source.length },
      text: `${document.source.endsWith(lineEnding) ? "" : lineEnding}${bodyLines.join(lineEnding)}`
    });
  }
  return patches;
}

function hasNativeOnlyFeatures(sheet: EditorSheet): boolean {
  return (
    sheet.defaults.some((cell) => cell.raw.length > 0 || cell.modifiers.length > 0) ||
    sheet.rows.some((row) => row.modifiers.length > 0 || row.cells.some((cell) => cell.modifiers.length > 0))
  );
}

function buildReadonlySheetMessage(name: string, format: SheetFormat, external: boolean): string {
  const action = external ? "Edit the external file" : "Edit the source";
  return `Sheet "${name}" (${formatLabel(format)}) is read-only. ${action} or convert it to native Cello syntax.`;
}

function formatLabel(format: SheetFormat): string {
  return format.kind === "delimited" ? (format.alias ?? "delimited").toUpperCase() : format.kind.toUpperCase();
}

// The parser already validated a flat array. Locate just its scalar tokens so edits
// leave unprojected keys, missing fields, comments and numeric precision intact.
function planJsonEdits(source: string, location: EditorSheetSourceLocation, current: EditorSheet, next: EditorSheet): PatchPlan {
  const declaration = planSheetDeclaration(source, location, current, next);
  const patches: SourcePatch[] = declaration ? [declaration] : [];
  const header = current.rows[0];
  if (!location.declaration || !header || !sameJsonStructure(current, next)) {
    return { reason: "source-provenance-required", message: "Edit the JSON structure in source mode to preserve the original records." };
  }
  const columns = new Map(header.cells.map((cell, index) => [cell.raw, index]));
  const start = location.declaration.lineSpan.end;
  const body = source.slice(start, location.sheetSpan.end);
  for (const { rowIndex, column, span } of jsonFields(body, start, columns)) {
    const text = changedScalar(current.rows[rowIndex]?.cells[column], next.rows[rowIndex]?.cells[column]?.raw);
    if (text !== undefined) patches.push({ span, text });
  }
  return patches;
}

function* jsonFields(body: string, start: number, columns: Map<string, number>) {
  let rowIndex = 0;
  const tokens = /\/\/[^\n]*|\{|("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*"|[^\s,}]+)/g;
  for (const token of body.matchAll(tokens)) {
    if (token[0] === "{") rowIndex++;
    const [, key, scalar] = token;
    if (!key || !scalar) continue;
    const end = start + token.index + token[0].length;
    const column = columns.get(JSON.parse(key) as string);
    if (column !== undefined) yield { rowIndex, column, span: { start: end - scalar.length, end } };
  }
}

function changedScalar(cell: EditorCell | undefined, raw: string | undefined): string | undefined {
  if (!cell || raw === undefined || raw === cell.raw) return;
  return emitJsonScalar(cell.literalValue, raw);
}

function emitJsonScalar(previous: unknown, raw: string): string {
  if (typeof previous === "number" && isJsonNumber(raw)) return raw;
  if (typeof previous === "boolean" && (raw === "true" || raw === "false")) return raw;
  if (raw === "" && typeof previous !== "string") return "null";
  return JSON.stringify(raw);
}

function sameJsonStructure(current: EditorSheet, next: EditorSheet): boolean {
  return current.rows.length === next.rows.length && current.rows[0]?.kind === "header" && rowEqual(current.rows[0], next.rows[0]);
}
