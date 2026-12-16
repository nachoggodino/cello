export interface ColumnAnchor {
  index: number;
  left: number;
  top: number;
}

export function createColumnAnchors(headers: readonly HTMLTableCellElement[]): HTMLSpanElement[] {
  return headers.map((header) => {
    const marker = header.ownerDocument.createElement("span");
    marker.setAttribute("aria-hidden", "true");
    marker.style.cssText = "display:inline-block;width:22px;height:22px;margin-left:4px;vertical-align:middle";
    header.append(marker);
    return marker;
  });
}

export function readColumnAnchors(markers: readonly HTMLSpanElement[], frame: HTMLIFrameElement): ColumnAnchor[] {
  const viewport = frame.contentDocument?.documentElement;
  const width = viewport?.clientWidth ?? frame.clientWidth;
  const height = viewport?.clientHeight ?? frame.clientHeight;
  return markers.flatMap((marker, index) => {
    const rect = marker.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0 || rect.left < 0 || rect.top < 0 || rect.right > width || rect.bottom > height) return [];
    return [{ index, left: rect.left, top: rect.top }];
  });
}
