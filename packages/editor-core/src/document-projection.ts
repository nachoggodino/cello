import { diagnosticSeverity } from "../../core/src/shared/types.js";
import type { ParsedCelloDocument, DocumentSummary } from "../../core/src/shared/types.js";
import type { EditorDiagnostic, EditorDocument, EditorSheetSourceLocation, EditorWorkbook } from "./model.js";
import { DEFAULT_SHEET_NAME } from "./options.js";
import type { CreateEditorWorkbookOptions } from "./options.js";

function createImplicitSheetLocation(): EditorSheetSourceLocation {
  return { sheetSpan: { start: 0, end: 0 }, rows: [], views: [], externalSources: [], editable: true, format: { kind: "cello" } };
}

export type DescribeEditorDocument = (
  source: string,
  retainInputs?: boolean
) =>
  | {
      summary: DocumentSummary;
      materialize(): ParsedCelloDocument;
      materializeWorkbook(): EditorWorkbook;
    }
  | undefined;

export function createNativeDocument(
  source: string,
  options: CreateEditorWorkbookOptions,
  describe: DescribeEditorDocument,
  projection?: EditorWorkbook,
  retainInputs?: boolean
): EditorDocument {
  const retained = describe(source, retainInputs);
  if (!retained) throw new Error("Native document unavailable.");
  const { summary } = retained;
  let parsed: ParsedCelloDocument | undefined;
  const load = () => {
    parsed ??= retained.materialize();
    if (parsed.source !== source) throw new Error("Native document unavailable.");
    return parsed;
  };
  const sourceMap = () => {
    const map = load().sourceMap;
    return map.sheets.length ? map : { sheets: [createImplicitSheetLocation()] };
  };
  if (summary.hasExternalSources) {
    return externalDocument(source, retained, load(), sourceMap(), options.readExternalSource !== undefined);
  }
  if (!summary.sheets.length) summary.sheets.push({ name: options.anonymousSheetName ?? DEFAULT_SHEET_NAME, views: [] });
  const document: EditorDocument = {
    source,
    summary,
    diagnostics: summary.diagnostics,
    cachedProjection: () => projection,
    get workbook() {
      return (projection ??= retained.materializeWorkbook());
    },
    get sourceMap() {
      return sourceMap();
    }
  };
  return Object.defineProperties(document, { workbook: { enumerable: false }, sourceMap: { enumerable: false } });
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

function externalDocument(
  source: string,
  retained: NonNullable<ReturnType<DescribeEditorDocument>>,
  parsed: ParsedCelloDocument,
  map: EditorDocument["sourceMap"],
  supported: boolean
): EditorDocument {
  const diagnostics = collectEditorDiagnostics(parsed.workbook.diagnostics, map.sheets, supported);
  const workbook = retained.materializeWorkbook();
  applyExternalSourceMetadata(workbook, map.sheets, supported);
  return { source, summary: retained.summary, workbook, sourceMap: map, diagnostics };
}
