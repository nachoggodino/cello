import { useEffect, useState } from "react";
import type { ComputedCellValues } from "../../../editor-core/src/internal.js";



const emptyValues: ComputedCellValues = {};

export function useComputedValues(source: string, getEvaluation: (source: string) => Promise<ComputedCellValues> | undefined): ComputedCellValues {
  const [result, setResult] = useState<{ source: string; values: ComputedCellValues }>();

  useEffect(() => {
    if (!source.includes("=")) return;
    let cancelled = false;
    const evaluation = getEvaluation(source);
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
  }, [source, getEvaluation]);

  return result?.source === source ? result.values : emptyValues;
}
