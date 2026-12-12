import type { EditorCommandFailure } from "../model.js";
import type { SourcePatch } from "../../../core/src/shared/source-patches.js";
export type { SourcePatch };

export type PatchFailure = Pick<EditorCommandFailure, "reason" | "message">;
export type PatchPlan = SourcePatch[] | PatchFailure;
