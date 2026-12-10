/** A quoted filter is one token, even when its JSON string contains view separators or rule markers. */
export function scanViewRuleSyntax(source: string): IterableIterator<RegExpExecArray> {
  return source.matchAll(/@whereq[ \t]+("(?:[^"\\]|\\.)*")|@(where|sort)\b|\|/giu);
}

/** Keep simple expressions readable and use JSON quoting only for ambiguous content. */
export function emitViewFilter(filter: string): string {
  return filter !== filter.trim() || /[|\r\n]|@(whereq?|sort)\b/iu.test(filter) ? `@whereq ${JSON.stringify(filter)}` : `@where ${filter}`;
}
