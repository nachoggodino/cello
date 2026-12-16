import type { CelloWorkbenchView } from "./CelloWorkbench.js";

const paths: Record<CelloWorkbenchView, string> = {
  source: "M8 6l-6 6 6 6m8-12 6 6-6 6M14 4l-4 16",
  split: "M3 4h18v16H3zM12 4v16",
  preview: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6",
  visual: "M3 4h18v16H3zM3 9h18M3 14h18M9 4v16M15 4v16"
};

export function WorkbenchIcon({ name }: { name: CelloWorkbenchView }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={paths[name]} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
    </svg>
  );
}
