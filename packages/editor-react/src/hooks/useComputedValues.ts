import { useEffect, useState } from "react";
import { evaluateEditorWorkbookSource, evaluateEditorWorkbookAst } from "../../../editor-core/src/internal.js";
import type { ComputedCellValues, EvaluateEditorWorkbookOptions } from "../../../editor-core/src/internal.js";

import type { WorkbookAst } from "../../../core/src/shared/types.js";

type WorkbookParseOptions = NonNullable<EvaluateEditorWorkbookOptions["parse"]>;

const emptyValues: ComputedCellValues = {};

export function useComputedValues(source: string, workbookOptions: WorkbookParseOptions, getWorkbook?: (source: string) => WorkbookAst | undefined): ComputedCellValues {
  const [result, setResult] = useState<{ source: string; values: ComputedCellValues }>();

  useEffect(() => {
    if (!source.includes("=")) return;
    let cancelled = false;
    const ast = workbookOptions.strict !== true ? getWorkbook?.(source) : undefined;
    const evaluation = ast ? evaluateEditorWorkbookAst(ast) : evaluateEditorWorkbookSource(source, { parse: workbookOptions });
    void evaluation.then(
      (values) => {
        if (!cancelled) setResult({ source, values });
      },
      () => {
        if (!cancelled) setResult(undefined);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [source, workbookOptions, getWorkbook]);

  return result?.source === source ? result.values : emptyValues;
}
