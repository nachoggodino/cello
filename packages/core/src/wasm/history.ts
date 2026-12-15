import { requireIndexes, historyMode } from "./abi.js";
import type { WasmTransport, HistoryMode } from "./abi.js";
export function createHistory(transport: WasmTransport, limit: number) {
    const { e } = transport;
    requireIndexes(limit);
    const id = e.history_open(limit) >>> 0;
    if (!id) throw new Error("invalid history limit");
    let closed = false;
    const live = () => { if (closed) throw new Error("closed history"); };
    return {
      record(before: string, after: string, mode: HistoryMode, recording: "push" | "merge" = "push", group?: string) {
        live();
        const flags = (group === undefined ? 0 : 1) | (recording === "merge" ? 2 : 0);
        return transport.inputBytes(transport.encodeUnits(before), (bp, bl) =>
          transport.inputBytes(transport.encodeUnits(after), (ap, al) =>
            transport.inputBytes(transport.encodeUnits(group ?? ""), (gp, gl) => Boolean(e.history_record(id, bp, bl, ap, al, historyMode(mode), gp, gl, flags)))
          )
        );
      },
      travel(source: string, mode: HistoryMode, redo: boolean) {
        live();
        const packed = transport.inputBytes(transport.encodeUnits(source), (ptr, len) => e.history_travel(id, ptr, len, historyMode(mode), Number(redo)));
        return packed === 0n ? undefined : transport.decodeUnits(packed);
      },
      depth(mode: HistoryMode) {
        live();
        const value = e.history_depth(id, historyMode(mode));
        if (value === -1n || value === 0xffffffffffffffffn) throw new Error("invalid history");
        return { undoDepth: Number(value & 0xffffffffn), redoDepth: Number((value >> 32n) & 0xffffffffn) };
      },
      clear() {
        live();
        if (!e.history_clear(id)) throw new Error("invalid history");
      },
      close() {
        if (closed) return;
        e.history_close(id);
        closed = true;
      }
    };
  }
