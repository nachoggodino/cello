import type { CelloSourceSpan } from "./types.js";

export interface SourcePatch {
  span: CelloSourceSpan;
  text: string;
}

/** All spans refer to the original source. Preserve the order of coincident insertions. */
export function applySourcePatches(source: string, patches: readonly SourcePatch[]): string {
  const parts: string[] = [];
  let end = source.length;
  for (const { span, text } of [...patches].sort((a, b) => b.span.start - a.span.start)) {
    parts.push(source.slice(span.end, end), text);
    end = span.start;
  }
  parts.push(source.slice(0, end));
  return parts.reverse().join("");
}
