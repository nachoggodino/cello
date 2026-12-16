// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { createColumnAnchors, readColumnAnchors } from "../../../packages/editor-react/src/previewColumnGeometry.js";

describe("preview column geometry", () => {
  it("reserves noninteractive slots and excludes scrolled or clipped headers", () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    try {
      const doc = frame.contentDocument!;
      Object.defineProperties(doc.documentElement, {
        clientWidth: { value: 200 },
        clientHeight: { value: 100 }
      });
      const headers = Array.from({ length: 5 }, () => doc.createElement("th"));
      const markers = createColumnAnchors(headers);
      const rects = [
        new DOMRect(30, 12, 22, 22),
        new DOMRect(195, 12, 22, 22),
        new DOMRect(-8, 12, 22, 22),
        new DOMRect(30, 90, 22, 22),
        new DOMRect(0, 0, 0, 0)
      ];
      markers.forEach((marker, index) => {
        expect(headers[index]!.contains(marker)).toBe(true);
        expect(marker.getAttribute("aria-hidden")).toBe("true");
        expect(marker.tagName).toBe("SPAN");
        vi.spyOn(marker, "getBoundingClientRect").mockReturnValue(rects[index]!);
      });
      expect(readColumnAnchors(markers, frame)).toEqual([{ index: 0, left: 30, top: 12 }]);
      markers.forEach((marker) => {
        marker.remove();
      });
      expect(headers.every((header) => !header.hasChildNodes())).toBe(true);
    } finally {
      frame.remove();
    }
  });
});
