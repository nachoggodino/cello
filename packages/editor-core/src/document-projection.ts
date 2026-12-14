import { diagnosticSeverity } from "../../core/src/shared/types.js";
import type { ParsedCelloDocument, DocumentSummary } from "../../core/src/shared/types.js";
import type { EditorDiagnostic, EditorDocument, EditorSheetSourceLocation, EditorWorkbook } from "./model.js";
import { DEFAULT_SHEET_NAME } from "./options.js";
import type { CreateEditorWorkbookOptions } from "./options.js";
import { createEditorWorkbookFromAst } from "./workbook.js";

function createImplicitSheetLocation(): EditorSheetSourceLocation {
  return {sheetSpan:{start:0,end:0},rows:[],views:[],externalSources:[],editable:true,format:{kind:"cello"}};
}

/** Temporary cutover seam: the Rust host can supply a canonical parsed document. */
export type ParseEditorDocument = (source: string) => ParsedCelloDocument | undefined;

export type DescribeEditorDocument = (source: string, retainInputs?: boolean) => {
  summary: DocumentSummary;
  materialize(): ParsedCelloDocument;
  materializeWorkbook?(): EditorWorkbook;
} | undefined;

export function createNativeDocument(source: string, options: CreateEditorWorkbookOptions, describe: DescribeEditorDocument, projection?: EditorWorkbook, retainInputs?: boolean): EditorDocument {
  const retained=describe(source,retainInputs);
  if (!retained) throw new Error("Native document unavailable.");
  const {summary,materialize}=retained;
  if (summary.hasExternalSources) return {...projectParsedDocument(source,materialize(),options),summary};
  if (!summary.sheets.length) summary.sheets.push({name:options.anonymousSheetName ?? DEFAULT_SHEET_NAME,views:[]});
  let full: EditorDocument | undefined;
  const load=()=>full ??= projectParsedDocument(source,materialize(),options);
  const document:EditorDocument={
    source,summary,diagnostics:summary.diagnostics,
    cachedProjection:()=>projection ?? full?.workbook,
    get workbook(){return projection ??= retained.materializeWorkbook?.() ?? load().workbook;},
    get sourceMap(){return load().sourceMap;}
  };
  return Object.defineProperties(document,{workbook:{enumerable:false},sourceMap:{enumerable:false}});
}

export function projectParsedDocument(source:string,parsed:ParsedCelloDocument,options:CreateEditorWorkbookOptions):EditorDocument {
  if(parsed.source!==source) throw new Error("Native document unavailable.");
  const sourceMap = parsed.sourceMap.sheets.length > 0 ? parsed.sourceMap : { sheets: [createImplicitSheetLocation()] };
  const diagnostics = collectEditorDiagnostics(parsed.workbook.diagnostics, sourceMap.sheets, options.readExternalSource !== undefined);
  const workbook = createEditorWorkbookFromAst(parsed.workbook);
  applyExternalSourceMetadata(workbook, sourceMap.sheets, options.readExternalSource !== undefined);
  return { source, workbook, sourceMap, diagnostics };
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
