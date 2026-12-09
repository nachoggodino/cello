import { TABLE_VIEW_ENGINE_SCRIPT } from "./table-view-engine.generated.js";

export const TABLE_VIEW_STYLES = `    .cello-viewbar { display:flex; align-items:center; gap:8px; min-height:36px; margin-bottom:8px; color:#6b7280; font-size:12px; }
    .cello-view-button, .cello-view-select, .cello-column-filter, .cello-filter-popover button, .cello-filter-popover input { font:inherit; }
    .cello-view-button, .cello-view-select, .cello-column-filter, .cello-filter-popover button { border:1px solid #d1d5db; border-radius:4px; color:#374151; background:#fff; cursor:pointer; }
    .cello-view-button { min-height:30px; padding:5px 9px; font-weight:600; }
    .cello-view-button.active, .cello-column-filter.active, .cello-filter-popover button.active { border-color:#e7662f; color:#9a3412; background:#fff7ed; }
    .cello-view-select { min-height:30px; padding:4px 28px 4px 8px; }
    .cello-view-count { margin-left:auto; font-variant-numeric:tabular-nums; }
    .cello-view-warning { color:#9a3412; }
    .cello-column-index { position:relative; }
    .cello-column-index-inner { display:flex; align-items:center; justify-content:center; gap:3px; }
    .cello-column-filter { display:none; width:22px; height:22px; padding:0; align-items:center; justify-content:center; }
    .cello-view-enabled .cello-column-filter { display:inline-flex; }
    .cello-column-filter svg { width:12px; height:12px; fill:currentColor; }
    .cello-filter-popover { position:fixed; z-index:30; box-sizing:border-box; width:min(260px, calc(100vw - 24px)); max-height:calc(100vh - 16px); overflow:auto; padding:10px; border:1px solid #d1d5db; border-radius:6px; background:#fff; box-shadow:0 6px 8px rgba(17,24,39,.14); }
    .cello-filter-popover[hidden], .cello-filter-error[hidden] { display:none; }
    .cello-filter-popover label { display:grid; gap:5px; color:#4b5563; font-size:12px; font-weight:600; }
    .cello-filter-popover input { box-sizing:border-box; width:100%; min-height:34px; padding:6px 8px; border:1px solid #d1d5db; border-radius:4px; color:#111827; }
    .cello-filter-error { display:block; margin-top:6px; color:#9a3412; }
    .cello-filter-actions { display:flex; gap:6px; margin-top:8px; }
    .cello-filter-actions button { flex:1; min-height:30px; padding:5px 7px; }
    .cello-view-button:focus-visible, .cello-view-select:focus-visible, .cello-column-filter:focus-visible, .cello-filter-popover button:focus-visible, .cello-filter-popover input:focus-visible { outline:2px solid #e7662f; outline-offset:2px; }`;

export const WORKBOOK_SCRIPT = `    (() => {
    const currentScript = document.currentScript;
    const root = currentScript?.previousElementSibling;
    if (!(root instanceof HTMLElement) || !root.classList.contains("cello-workbook")) {
      return;
    }
    const tabs = Array.from(root.querySelectorAll(".cello-tab"));
    const sheets = Array.from(root.querySelectorAll(".cello-sheet"));
    function activateSheet(id) {
      const nextTab = tabs.find((tab) => tab.getAttribute("data-sheet") === id) ?? tabs[0];
      if (!nextTab) {
        return;
      }
      const nextId = nextTab.getAttribute("data-sheet");
      tabs.forEach((tab) => tab.classList.toggle("active", tab === nextTab));
      sheets.forEach((sheet) => sheet.classList.toggle("active", sheet.getAttribute("data-sheet") === nextId));
    }
    tabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        activateSheet(tab.getAttribute("data-sheet"));
      });
    });
    activateSheet(tabs.find((tab) => tab.classList.contains("active"))?.getAttribute("data-sheet"));
    ${TABLE_VIEW_ENGINE_SCRIPT}
    initializeWorkbookTableViews(root);
    })();`;
