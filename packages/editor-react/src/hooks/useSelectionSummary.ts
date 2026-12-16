import { useEffect } from "react";
import type { VisualSelectionSummary } from "../types.js";

export function useSelectionSummary(onChange: ((summary: VisualSelectionSummary) => void) | undefined, rows: number, columns: number): void {
  useEffect(() => {
    onChange?.({ cells: rows * columns, rows, columns });
  }, [onChange, rows, columns]);
}
