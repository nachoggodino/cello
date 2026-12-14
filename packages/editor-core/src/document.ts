import { diagnosticSeverity, parseDocument } from "../../core/src/internal.js";
import type { ParsedCelloDocument } from "../../core/src/internal.js";
import type { DocumentSummary } from "../../core/src/shared/types.js";
import type { EditorCommandResult, EditorDiagnostic, EditorDocument, EditorSheet, EditorSheetSourceLocation, EditorWorkbook } from "./model.js";
import { DEFAULT_SHEET_NAME, rejectExternalSource } from "./options.js";
import type { CreateEditorWorkbookOptions } from "./options.js";
import { createEditorWorkbookFromAst } from "./workbook.js";
import { aliasesEqual, persistedWorkbooksEqual, sheetEqual, viewsEqual } from "./equality.js";
import { emitEditorView } from "./syntax-emitter.js";
import { formatChangedSource } from "./layout-scope.js";
import { planDefaultsPatches, planNativeRowPatches } from "./patch-planner/native.js";
import { applySourcePatches, getSourceLineEnding } from "./patch-planner/source.js";
import { createImplicitSheetLocation, planForeignSheet, planSheetDeclaration, planSheetStructure, readonlySheetFailure } from "./patch-planner/sheets.js";
import type { PatchPlan, SourcePatch } from "./patch-planner/types.js";

/** Temporary cutover seam: the Rust host can supply a canonical parsed document. */
export type ParseEditorDocument = (source: string) => ParsedCelloDocument | undefined;

export type DescribeEditorDocument = (source: string, retainInputs?: boolean) => {
  summary: DocumentSummary;
  materialize(): ParsedCelloDocument;
  materializeWorkbook?(): EditorWorkbook;
} | undefined;

export function createEditorDocument(source: string, options: CreateEditorWorkbookOptions = {}, backend?: ParseEditorDocument, describe?: DescribeEditorDocument, projection?: EditorWorkbook, retainInputs?: boolean): EditorDocument {
  const retained = describe?.(source, retainInputs);
  if (retained) {
    const { summary, materialize } = retained;
    assertStrict(summary.diagnostics,options.strict);
    // External snapshots already have authoritative provenance; project
    // the editor-specific read-only metadata and host diagnostics once.
    if (summary.hasExternalSources) return { ...createEditorDocument(source, options, materialize), summary };
    if (!summary.sheets.length) summary.sheets.push({ name: DEFAULT_SHEET_NAME, views: [] });
    let full: EditorDocument | undefined;
    const load = () => full ??= createEditorDocument(source, options, materialize);
    const document: EditorDocument = {
      source, summary, diagnostics: summary.diagnostics,
      cachedProjection: () => projection ?? full?.workbook,
      get workbook() { return projection ??= retained.materializeWorkbook?.() ?? load().workbook; },
      get sourceMap() { return load().sourceMap; }
    };
    // These are explicit queries, not enumerable state. React development
    // instrumentation must not evaluate them while diffing component props.
    return Object.defineProperties(document, { workbook: { enumerable: false }, sourceMap: { enumerable: false } });
  }
  const candidate = backend?.(source);
  const parsed = candidate?.source === source ? candidate : parseDocument(source, createParseOptions(options));
  assertStrict(parsed.workbook.diagnostics,options.strict);
  const sourceMap = parsed.sourceMap.sheets.length > 0 ? parsed.sourceMap : { sheets: [createImplicitSheetLocation()] };
  const diagnostics = collectEditorDiagnostics(parsed.workbook.diagnostics, sourceMap.sheets, options.readExternalSource !== undefined);
  const workbook = createEditorWorkbookFromAst(parsed.workbook);
  applyExternalSourceMetadata(workbook, sourceMap.sheets, options.readExternalSource !== undefined);
  return { source, workbook, sourceMap, diagnostics };
}

function assertStrict(diagnostics: readonly EditorDiagnostic[],strict?: boolean): void {
  const error=strict && diagnostics.find(d=>d.severity==="error");
  if(error)throw new Error(`Parse error: ${error.message}${error.line ? ` (line ${error.line})` : ""}`);
}

function createParseOptions(options: CreateEditorWorkbookOptions): NonNullable<Parameters<typeof parseDocument>[1]> {
  return {
    ...(options.anonymousSheetName === undefined ? {} : { anonymousSheetName: options.anonymousSheetName }),
    ...(options.baseDir === undefined ? {} : { baseDir: options.baseDir }),
    readExternalSource: options.readExternalSource ?? rejectExternalSource,
    ...(options.strict === undefined ? {} : { strict: options.strict })
  };
}

function collectEditorDiagnostics(
  parsedDiagnostics: readonly EditorDiagnostic[],
  sourceSheets: readonly EditorSheetSourceLocation[],
  externalSupported: boolean
): EditorDiagnostic[] {
  const diagnostics = [...parsedDiagnostics];
  if (externalSupported) {
    return diagnostics;
  }
  for (const sourceSheet of sourceSheets) {
    diagnostics.push(...sourceSheet.externalSources.map(createUnsupportedExternalDiagnostic));
  }
  return diagnostics;
}

function createUnsupportedExternalDiagnostic(externalSource: EditorSheetSourceLocation["externalSources"][number]): EditorDiagnostic {
  return {
    ...diagnosticSeverity("warning"),
    line: externalSource.line,
    code: "external-source-unsupported",
    stage: "parse",
    category: "external",
    primary: { line: externalSource.line },
    context: { path: externalSource.path },
    message: "External sources are not available in this editor host: " + externalSource.path
  };
}

function applyExternalSourceMetadata(workbook: EditorWorkbook, sourceSheets: readonly EditorSheetSourceLocation[], externalSupported: boolean): void {
  for (const [sheetIndex, sheet] of workbook.sheets.entries()) {
    const externalSource = sourceSheets[sheetIndex]?.externalSources[0];
    if (!externalSource) {
      continue;
    }
    sheet.externalSource = {
      path: externalSource.path,
      status: externalSupported ? "loaded" : "unsupported",
      ...(externalSupported ? {} : { message: "External sources are not available in this editor host." })
    };
  }
}

export function applyWorkbookPatch(document: EditorDocument, nextWorkbook: EditorWorkbook, options: CreateEditorWorkbookOptions = {}, backend?: ParseEditorDocument): EditorCommandResult {
  if (document.diagnostics.some((diagnostic) => diagnostic.code === "duplicate-sheet-identity" || diagnostic.code === "duplicate-alias-identity")) {
    return {
      ok: false,
      reason: "unsupported-source-region",
      message: "Workbook identities are ambiguous; resolve duplicate sheets or aliases before editing.",
      document
    };
  }
  const patchesOrFailure = buildWorkbookPatches(document, nextWorkbook);
  if (!Array.isArray(patchesOrFailure)) {
    return {
      ok: false,
      reason: patchesOrFailure.reason,
      message: patchesOrFailure.message,
      document
    };
  }

  const patchedSource = applySourcePatches(document.source, patchesOrFailure);
  const nextSource = formatChangedSource(document.source, patchedSource, options.sourceLayout);
  const nextDocument = createEditorDocument(nextSource, options, backend);
  if (!persistedWorkbooksEqual(nextDocument.workbook, nextWorkbook)) {
    return {
      ok: false,
      reason: "postcondition-failed",
      message: "The command result did not reparse to the requested workbook, so the source change was discarded.",
      document
    };
  }
  return {
    ok: true,
    source: nextSource,
    document: nextDocument
  };
}

function buildWorkbookPatches(document: EditorDocument, nextWorkbook: EditorWorkbook): PatchPlan {
  const current = document.workbook;
  if (!aliasesEqual(current.aliases ?? [], nextWorkbook.aliases ?? [])) {
    return { reason: "unsupported-source-region", message: "Alias edits cannot be source-preserved in visual mode yet." };
  }

  const lineEnding = getSourceLineEnding(document.source);
  const structure = planSheetStructure(document, nextWorkbook, lineEnding);
  if (structure.handled) {
    return structure.plan;
  }
  return planChangedSheets(document, nextWorkbook, lineEnding);
}

function planChangedSheets(document: EditorDocument, nextWorkbook: EditorWorkbook, lineEnding: string): PatchPlan {
  const current = document.workbook;
  const patches: SourcePatch[] = [];
  for (const [sheetIndex, nextSheet] of nextWorkbook.sheets.entries()) {
    const currentSheet = current.sheets[sheetIndex];
    const sourceSheet = document.sourceMap.sheets[sheetIndex];
    if (!currentSheet || !sourceSheet) {
      return { reason: "stale-source-map", message: "The edited sheet could not be mapped to source." };
    }
    if (sheetEqual(nextSheet, currentSheet)) {
      continue;
    }
    if (!sourceSheet.editable) {
      return readonlySheetFailure(currentSheet, sourceSheet);
    }
    const sheetPlan =
      currentSheet.format.kind === "cello"
        ? planNativeSheetPatches(document.source, sourceSheet, currentSheet, nextSheet)
        : planForeignSheet(document, sourceSheet, currentSheet, nextSheet, lineEnding);
    if (!Array.isArray(sheetPlan)) {
      return sheetPlan;
    }
    patches.push(...sheetPlan);
  }
  return patches;
}

function planNativeSheetPatches(source: string, sourceSheet: EditorSheetSourceLocation, current: EditorSheet, next: EditorSheet): PatchPlan {
  const patches: SourcePatch[] = [];
  const declaration = planSheetDeclaration(source, sourceSheet, current, next);
  if (declaration) {
    patches.push(declaration);
  }
  const defaults = planDefaultsPatches(source, sourceSheet, current, next);
  if (!Array.isArray(defaults)) {
    return defaults;
  }
  const views = planViewPatches(source, sourceSheet, current, next);
  if (!Array.isArray(views)) {
    return views;
  }
  const rows = planNativeRowPatches(source, sourceSheet, current, next);
  if (!Array.isArray(rows)) {
    return rows;
  }
  return [...patches, ...defaults, ...views, ...rows];
}

function planViewPatches(source: string, sourceSheet: EditorSheetSourceLocation, current: EditorSheet, next: EditorSheet): PatchPlan {
  if (viewsEqual(current.views, next.views)) return [];
  if (current.views.length === next.views.length && sourceSheet.views.length === current.views.length) {
    return planExistingViewPatches(sourceSheet, current, next);
  }
  if (next.views.length > current.views.length && viewsEqual(current.views, next.views.slice(0, current.views.length))) {
    const anchor = sourceSheet.views.at(-1) ?? sourceSheet.declaration;
    const lineEnding = getSourceLineEnding(source);
    const emitted = next.views.slice(current.views.length).map(emitEditorView).join(lineEnding);
    if (anchor) return [{ span: { start: anchor.lineSpan.end, end: anchor.lineSpan.end }, text: `${lineEnding}${emitted}` }];
    const start = sourceSheet.sheetSpan.start;
    return [{ span: { start, end: start }, text: `${emitted}${lineEnding}` }];
  }
  return { reason: "unsupported-source-region", message: "This saved-view change cannot be source-preserved yet." };
}

function planExistingViewPatches(sourceSheet: EditorSheetSourceLocation, current: EditorSheet, next: EditorSheet): SourcePatch[] {
  const patches: SourcePatch[] = [];
  for (const [index, view] of next.views.entries()) {
    const currentView = current.views[index];
    const sourceView = sourceSheet.views[index];
    if (!currentView || !sourceView || viewsEqual([currentView], [view])) continue;
    patches.push({ span: sourceView.lineSpan, text: emitEditorView(view) });
  }
  return patches;
}
