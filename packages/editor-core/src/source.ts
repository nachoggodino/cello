import { isCellModifier, parseTrailingModifiers } from "../../core/src/internal.js";
import type { EditorCell } from "./model.js";

const mergeLeftToken = "<";
const mergeUpToken = "^";

export function isJsonNumber(raw: string): boolean {
  return /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw);
}

export function getCellSourceText(cell: EditorCell): string {
  return cell.raw + getCellModifierSourceText(cell);
}

export function getCellContentText(cell: EditorCell): string {
  return cell.raw;
}

export function getCellModifierSourceText(cell: EditorCell): string {
  return cell.modifiers.map((modifier) => `[${modifier.raw}]`).join("");
}

export function composeCellSource(content: string, modifierSource: string): string {
  return `${content}${modifierSource}`;
}

export function parseCellSource(source: string): EditorCell {
  const { base, modifiers } = parseTrailingModifiers(source, source.startsWith("=") ? isCellModifier : undefined);
  return {
    raw: base,
    modifiers: isMergeToken(base) ? [] : modifiers
  };
}

export function isMergeToken(value: string): boolean {
  return value === mergeLeftToken || value === mergeUpToken;
}

export function getMergeToken(direction: "left" | "up"): string {
  return direction === "left" ? mergeLeftToken : mergeUpToken;
}
