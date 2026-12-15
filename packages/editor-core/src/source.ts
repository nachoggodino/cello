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

export function isMergeToken(value: string): boolean {
  return value === mergeLeftToken || value === mergeUpToken;
}

