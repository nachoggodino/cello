import { useEffect, useState } from "react";
import { evaluateEditorWorkbookSource } from "../../../editor-core/src/internal.js";
import type { ComputedCellValues, EvaluateEditorWorkbookOptions } from "../../../editor-core/src/internal.js";


type WorkbookParseOptions = NonNullable<EvaluateEditorWorkbookOptions["parse"]>;

const emptyValues: ComputedCellValues = {};

export function useComputedValues(source: string, workbookOptions: WorkbookParseOptions, getEvaluation?: (source: string) => Promise<ComputedCellValues> | undefined, native = false): ComputedCellValues {
  const [result, setResult] = useState<{ source: string; values: ComputedCellValues }>();

  useEffect(() => {
    if (!source.includes("=")) return;
    let cancelled = false;
    const evaluation = getEvaluation?.(source) ?? (native ? undefined : evaluateEditorWorkbookSource(source, { parse: workbookOptions }));
    if (!evaluation) return;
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
  }, [source, workbookOptions, getEvaluation, native]);

  return result?.source === source ? result.values : emptyValues;
}
