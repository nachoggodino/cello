import type { CalculationInput } from "./calculation.js";

/** A host owns exactly one live HyperFormula graph, never a document AST. */
export interface CalculationOwner {
  revision: number;
  closed: boolean;
  evaluatedRevision: number;
  release?: () => void;
  builds: number;
  updates: number;
  updatedCells: number;
}
export function createCalculationOwner(): CalculationOwner {
  return { revision: -1, evaluatedRevision: -1, closed: false, builds: 0, updates: 0, updatedCells: 0 };
}
const owners = new WeakMap<CalculationInput, { owner: CalculationOwner; revision: number; materialize?: () => CalculationInput }>();
export function bindCalculation(input: CalculationInput, owner: CalculationOwner, revision: number, materialize?: () => CalculationInput): CalculationInput {
  if (owner.closed || revision < owner.revision) return input;
  owner.revision = revision;
  if (input.ambiguous || (!input.delta && !input.sheets.length)) owner.release?.();
  else owners.set(input, { owner, revision, ...(materialize ? { materialize } : {}) });
  return input;
}
export function currentCalculationOwner(input: CalculationInput): CalculationOwner | undefined {
  const state = owners.get(input);
  return state && !state.owner.closed && state.revision === state.owner.revision ? state.owner : undefined;
}
export function materializeCalculation(input: CalculationInput): CalculationInput | undefined {
  return owners.get(input)?.materialize?.();
}
export function closeCalculationOwner(owner: CalculationOwner): void {
  owner.closed = true;
  owner.release?.();
}
