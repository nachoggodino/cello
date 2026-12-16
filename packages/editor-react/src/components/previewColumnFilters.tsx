import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { ViewColumnRule } from "../../../core/src/shared/types.js";
import { columnLetter } from "../../../core/src/shared/utils.js";
import { ColumnViewButton } from "./tableViews.js";
import { defaultLabels } from "../labels.js";
import { updateColumnViewRules } from "../table-view-selection.js";
import { createColumnAnchors, readColumnAnchors } from "../previewColumnGeometry.js";
import type { ColumnAnchor } from "../previewColumnGeometry.js";

interface PreviewColumnFiltersProps {
  headers: HTMLTableCellElement[];
  rules: readonly ViewColumnRule[];
  filterValid: (source: string) => boolean;
  onChange: (rules: ViewColumnRule[]) => void;
}

export function PreviewColumnFilters({ headers, rules, filterValid, onChange }: PreviewColumnFiltersProps) {
  const frame = headers[0]?.ownerDocument.defaultView?.frameElement;
  const iframe = frame instanceof HTMLIFrameElement ? frame : null;
  const anchors = useColumnAnchors(headers, iframe);
  const target = iframe?.parentElement;
  if (!target) return null;
  return createPortal(
    <div className="celloPreviewColumnOverlay" role="group" aria-label="Preview column filters">
      {anchors.map(({ index, left, top }) => (
        <div className="celloPreviewColumnAnchor" key={index} style={{ left, top }}>
          <ColumnViewButton
            colIndex={index}
            columnLabel={columnLetter(index + 1)}
            enabled
            labels={defaultLabels}
            anchorKey={`${left}:${top}`}
            rule={rules[index]}
            filterValid={filterValid}
            onChange={(rule) => {
              onChange(updateColumnViewRules(rules, index, rule));
            }}
          />
        </div>
      ))}
    </div>,
    target
  );
}

// WebKit blocks events in a scriptless sandbox, including parent-installed listeners.
// Reserve passive slots in the rendered table; the host owns all interactive controls.
function useColumnAnchors(headers: HTMLTableCellElement[], frame: HTMLIFrameElement | null): ColumnAnchor[] {
  const [anchors, setAnchors] = useState<ColumnAnchor[]>([]);
  useLayoutEffect(() => {
    if (!frame) return;
    const markers = createColumnAnchors(headers);
    let previous = "";
    const update = () => {
      const next = readColumnAnchors(markers, frame);
      const signature = JSON.stringify(next);
      if (signature !== previous) {
        previous = signature;
        setAnchors(next);
      }
    };
    update();
    // The sandbox also prevents reliable scroll events in WebKit. Poll only while
    // filtering is active, and publish geometry only when it actually changes.
    const interval = window.setInterval(update, 80);
    window.addEventListener("resize", update);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("resize", update);
      for (const marker of markers) marker.remove();
    };
  }, [headers, frame]);
  return anchors;
}
