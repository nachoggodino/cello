import { useEffect, useState } from "react";
import { evaluateEditorWorkbookSource } from "../../../editor-core/src/internal.js";
import type { ComputedCellValues, EvaluateEditorWorkbookOptions } from "../../../editor-core/src/internal.js";

type WorkbookParseOptions = NonNullable<EvaluateEditorWorkbookOptions["parse"]>;

const emptyValues: ComputedCellValues = {};

export function useComputedValues(source: string, workbookOptions: WorkbookParseOptions): ComputedCellValues {
  const [result, setResult] = useState<{ source: string; values: ComputedCellValues }>();

  useEffect(() => {
    if (!source.includes("=")) return;
    let cancelled = false;
    void evaluateEditorWorkbookSource(source, { parse: workbookOptions }).then(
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
  }, [source, workbookOptions]);

  return result?.source === source ? result.values : emptyValues;
}
