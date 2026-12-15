import type { ClientMessage, DocumentSnapshot } from "../src/workbenchProtocol.js";

type Edit = Extract<ClientMessage, { type: "edit" }>;
export type SyncResult = "unchanged" | "replace" | "conflict";

/** Only one edit is in flight. A newer native document never silently replaces a draft. */
export class DocumentSync {
  private pending: Edit | undefined;
  private sequence = 0;
  private saveRequested = false;
  private conflicted = false;

  constructor(
    private current: DocumentSnapshot,
    private readonly send: (message: ClientMessage) => void
  ) {}

  get snapshot(): DocumentSnapshot {
    return this.current;
  }

  get conflict(): boolean {
    return this.conflicted;
  }

  flush(source: string): void {
    if (this.conflicted || this.pending) return;
    if (source !== this.current.source) {
      this.pending = { type: "edit", version: this.current.version, source, requestId: ++this.sequence };
      this.send(this.pending);
    } else if (this.saveRequested) {
      this.saveRequested = false;
      this.send({ type: "save", version: this.current.version });
    }
  }

  requestSave(source: string): void {
    this.saveRequested = true;
    this.flush(source);
  }

  receive(next: DocumentSnapshot, local: string): SyncResult {
    if (next.version < this.current.version) return "unchanged";
    const previous = this.current;
    this.current = next;
    if (this.conflicted) return "conflict";
    if (this.pending) return this.acknowledge(next, previous);
    if (next.source === local) return "unchanged";
    if (local !== previous.source) return this.markConflict();
    return "replace";
  }

  private acknowledge(next: DocumentSnapshot, previous: DocumentSnapshot): SyncResult {
    const pending = this.pending;
    if (!pending) return "unchanged";
    if (next.requestId !== pending.requestId) {
      return next.version === previous.version && next.source === previous.source ? "unchanged" : this.markConflict();
    }
    this.pending = undefined;
    if (next.rejected || next.source !== pending.source) return this.markConflict();
    return "unchanged";
  }

  reload(): DocumentSnapshot {
    this.pending = undefined;
    this.conflicted = false;
    this.saveRequested = false;
    return this.current;
  }

  private markConflict(): SyncResult {
    this.conflicted = true;
    this.pending = undefined;
    this.saveRequested = false;
    return "conflict";
  }
}
