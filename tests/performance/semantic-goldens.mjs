import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const { referenceCommit, records } = JSON.parse(readFileSync(new URL("../fixtures/semantic-goldens.json", import.meta.url), "utf8"));
export { referenceCommit };
const hash = (text) => createHash("sha256").update(text).digest("hex");
// Preserve negative zero and ignore object property ordering only.
const canonical = (value) => {
  if (Object.is(value, -0)) return "-0";
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.keys(value)
        .filter((k) => value[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ":" + canonical(value[k]))
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
};
function record(source, externalCase) {
  const key = externalCase ? "external:" + externalCase : hash(source);
  const expected = records[key];
  assert(expected, "No independent semantic golden for " + key);
  assert.equal(hash(source), expected.sourceHash, "Golden source changed: " + expected.name);
  return expected;
}
export function expectedDocument(source, externalCase) {
  const expected = record(source, externalCase);
  assert(expected.expectedDocument, "No inline document golden: " + expected.name);
  return JSON.parse(expected.expectedDocument);
}
export function assertDocument(source, actual, externalCase) {
  const expected = record(source, externalCase);
  if (expected.expectedDocument) assert.deepEqual(actual, JSON.parse(expected.expectedDocument), expected.name);
  assert.equal(hash(canonical(actual)), expected.documentHash, "Document golden: " + expected.name);
}
export function assertWorkbook(source, actual) {
  const expected = record(source);
  assert.equal(hash(canonical(actual)), expected.workbookHash, "Workbook golden: " + expected.name);
}
export function assertFormat(source, layout, actual) {
  const expected = record(source);
  const fixture = expected.format[layout];
  assert(fixture && !fixture.rejected, "Missing successful formatter golden: " + expected.name);
  if (fixture.expected !== undefined) assert.equal(actual, fixture.expected, expected.name + " " + layout);
  assert.equal(hash(actual), fixture.sha256, expected.name + " " + layout);
}
