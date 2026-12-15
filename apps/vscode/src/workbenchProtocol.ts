export interface ExternalInput {
  path: string;
  text?: string;
  error?: string;
}

export interface DocumentSnapshot {
  type: "snapshot";
  source: string;
  version: number;
  fileName: string;
  inputs: ExternalInput[];
  requestId?: number;
  rejected?: boolean;
}

export type ClientMessage =
  | { type: "ready" }
  | { type: "edit"; version: number; source: string; requestId: number }
  | { type: "save"; version: number }
  | { type: "export"; format: "cel" | "html"; content: string };

export function parseClientMessage(value: unknown): ClientMessage | undefined {
  if (!value || typeof value !== "object" || !("type" in value)) return undefined;
  if (value.type === "ready") return { type: "ready" };
  if (value.type === "edit" && "version" in value && "source" in value && "requestId" in value) {
    if (typeof value.source !== "string" || !isVersion(value.version) || !isVersion(value.requestId)) return undefined;
    return { type: "edit", version: value.version, source: value.source, requestId: value.requestId };
  }
  if (value.type === "save" && "version" in value && isVersion(value.version)) return { type: "save", version: value.version };
  if (value.type === "export" && "format" in value && "content" in value && typeof value.content === "string") {
    if (value.format === "cel" || value.format === "html") return { type: "export", format: value.format, content: value.content };
  }
  return undefined;
}

function isVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function normalizeSource(source: string): string {
  return source.replace(/\r\n?/g, "\n");
}

export function minimalTextEdit(before: string, after: string) {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  if (splitsCharacter(before, start) || splitsCharacter(after, start)) start -= 1;
  let end = before.length;
  let newEnd = after.length;
  while (end > start && newEnd > start && before[end - 1] === after[newEnd - 1]) {
    end -= 1;
    newEnd -= 1;
  }
  if (splitsCharacter(before, end) || splitsCharacter(after, newEnd)) {
    end += 1;
    newEnd += 1;
  }
  return { start, end, text: after.slice(start, newEnd) };
}

function splitsCharacter(value: string, offset: number): boolean {
  const previous = value.charCodeAt(offset - 1);
  const current = value.charCodeAt(offset);
  return (previous === 13 && current === 10) || (previous >= 0xd800 && previous <= 0xdbff && current >= 0xdc00 && current <= 0xdfff);
}
