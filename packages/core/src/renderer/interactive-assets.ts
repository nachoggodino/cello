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
    .cello-filter-popover[hidden] { display:none; }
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
    function wildcardMatch(value, pattern) {
      const parts = pattern.split("*");
      let offset = 0;
      if (!pattern.startsWith("*") && !value.startsWith(parts[0] || "")) return false;
      for (const part of parts) {
        if (!part) continue;
        const found = value.indexOf(part, offset);
        if (found < 0) return false;
        offset = found + part.length;
      }
      return pattern.endsWith("*") || value.endsWith(parts[parts.length - 1] || "");
    }
    function parseFilter(source) {
      const query = source.trim();
      if (!query) return null;
      const lower = query.toLowerCase();
      if (lower === "is:blank" || lower === "is:notblank") return { kind:lower };
      const comparison = query.match(/^(>=|<=|>|<)\\s*(.*)$/);
      if (comparison) {
        const sourceOperand = (comparison[2] || "").trim();
        const operand = Number(sourceOperand);
        return sourceOperand && Number.isFinite(operand) ? { kind:"compare", operator:comparison[1], operand } : { kind:"invalid" };
      }
      if (query.startsWith("=")) return { kind:"exact", operand:query.slice(1).trim().toLowerCase() };
      return { kind:query.includes("*") ? "wildcard" : "contains", operand:lower };
    }
    function matches(cell, filter) {
      if (filter.kind === "invalid") return false;
      const text = String(cell?.text ?? "").trim();
      if (filter.kind === "is:blank") return text === "" || cell?.value === null;
      if (filter.kind === "is:notblank") return text !== "" && cell?.value !== null;
      if (filter.kind === "compare") {
        if (cell?.type !== "number" || typeof cell.value !== "number") return false;
        const value = cell.value;
        if (!Number.isFinite(value)) return false;
        if (filter.operator === ">") return value > filter.operand;
        if (filter.operator === ">=") return value >= filter.operand;
        if (filter.operator === "<") return value < filter.operand;
        return value <= filter.operand;
      }
      const normalized = text.toLowerCase();
      if (filter.kind === "exact") return normalized === filter.operand;
      if (filter.kind === "contains") return normalized.includes(filter.operand);
      return wildcardMatch(normalized, filter.operand);
    }
    function isBlank(cell) {
      return cell?.value === null || String(cell?.text ?? "").trim() === "";
    }
    function compareCells(a, b) {
      if (typeof a?.value === "number" && typeof b?.value === "number") return a.value - b.value;
      if (typeof a?.value === "boolean" && typeof b?.value === "boolean") return Number(a.value) - Number(b.value);
      return String(a?.text ?? "").localeCompare(String(b?.text ?? ""), "en", { numeric:true, sensitivity:"base" });
    }
    root.querySelectorAll(".cello-sheet").forEach((sheet) => {
      const table = sheet.querySelector("table");
      const tbody = table?.tBodies[0];
      const toggle = sheet.querySelector(".cello-view-button");
      const selector = sheet.querySelector(".cello-view-select");
      const count = sheet.querySelector(".cello-view-count");
      if (!table || !tbody || !toggle) return;
      const originalRows = Array.from(tbody.rows);
      if (toggle.disabled) {
        if (count) count.textContent = originalRows.filter((row) => row.dataset.header !== "true").length + " rows";
        return;
      }
      let enabled = toggle.classList.contains("active");
      let rules = [];
      const valuesByRow = new Map(originalRows.map((row) => [row, JSON.parse(row.dataset.celloValues || "[]")]));
      const readValues = (row) => valuesByRow.get(row) || [];
      const apply = () => {
        table.classList.toggle("cello-view-enabled", enabled);
        const filters = rules.flatMap((rule, colIndex) => {
          const filter = rule?.filter ? parseFilter(rule.filter) : null;
          return filter && filter.kind !== "invalid" ? [{ colIndex, filter }] : [];
        });
        const sort = rules.flatMap((rule, colIndex) => rule?.sort ? [{ colIndex, direction:rule.sort }] : [])[0];
        let shown = 0;
        let total = 0;
        let section = [];
        const flush = () => {
          const matching = section.filter((row) => !enabled || filters.every(({ colIndex, filter }) => matches(readValues(row)[colIndex], filter)));
          total += section.length;
          shown += matching.length;
           if (enabled && sort) matching.sort((a, b) => {
             const aCell = readValues(a)[sort.colIndex];
             const bCell = readValues(b)[sort.colIndex];
             if (isBlank(aCell) !== isBlank(bCell)) return isBlank(aCell) ? 1 : -1;
             const compared = compareCells(aCell, bCell);
            return (sort.direction === "asc" ? compared : -compared) || Number(a.dataset.sourceRow) - Number(b.dataset.sourceRow);
          });
          matching.forEach((row) => { row.hidden = false; tbody.append(row); });
          section.filter((row) => !matching.includes(row)).forEach((row) => { row.hidden = true; tbody.append(row); });
          section = [];
        };
        originalRows.forEach((row) => {
          if (row.dataset.header === "true") { flush(); row.hidden = false; tbody.append(row); }
          else section.push(row);
        });
        flush();
        if (count) count.textContent = enabled ? shown + " of " + total + " rows" : total + " rows";
        toggle.classList.toggle("active", enabled);
        toggle.setAttribute("aria-pressed", String(enabled));
        table.querySelectorAll(".cello-column-filter").forEach((button) => {
          const rule = rules[Number(button.dataset.col)] || {};
          const active = enabled && Boolean(rule.filter || rule.sort);
          button.classList.toggle("active", active);
          button.setAttribute("aria-label", (active ? "Edit active" : "Set") + " filter and sort for column " + button.dataset.label);
        });
      };
      const chooseView = () => {
        const option = selector?.selectedOptions[0];
        rules = option?.dataset.rules ? JSON.parse(option.dataset.rules) : [];
        enabled = Boolean(option?.value);
        apply();
      };
      selector?.addEventListener("change", chooseView);
      if (selector?.value) chooseView();
      toggle.addEventListener("click", () => { enabled = !enabled; apply(); });
      const popover = sheet.querySelector(".cello-filter-popover");
      const input = popover?.querySelector("input");
      const popoverLabel = popover?.querySelector(".cello-filter-label");
      const filterError = popover?.querySelector(".cello-filter-error");
      let activeTrigger = null;
      let activeColumn = -1;
      const closePopover = (restoreFocus = false) => {
        if (!(popover instanceof HTMLElement)) return;
        popover.hidden = true;
        activeTrigger?.setAttribute("aria-expanded", "false");
        if (restoreFocus) activeTrigger?.focus();
        activeTrigger = null;
        activeColumn = -1;
      };
      const positionPopover = (trigger) => {
        if (!(popover instanceof HTMLElement)) return;
        popover.hidden = false;
        const triggerRect = trigger.getBoundingClientRect();
        const popoverRect = popover.getBoundingClientRect();
        const left = Math.max(8, Math.min(triggerRect.left, window.innerWidth - popoverRect.width - 8));
        const below = triggerRect.bottom + 5;
        const above = triggerRect.top - popoverRect.height - 5;
        const top = below + popoverRect.height <= window.innerHeight - 8 ? below : Math.max(8, above);
        popover.style.left = left + "px";
        popover.style.top = top + "px";
      };
      table.querySelectorAll(".cello-column-filter").forEach((trigger) => {
        const colIndex = Number(trigger.dataset.col);
         trigger.addEventListener("click", () => {
           const opening = activeTrigger !== trigger || popover?.hidden;
           closePopover();
           if (!opening || !(popover instanceof HTMLElement)) return;
           activeTrigger = trigger;
           activeColumn = colIndex;
           trigger.setAttribute("aria-expanded", "true");
           const label = trigger.dataset.label || "";
           popover.setAttribute("aria-label", "Filter and sort column " + label);
           if (popoverLabel) popoverLabel.textContent = "Filter " + label;
           if (input) {
             input.setAttribute("aria-label", "Filter column " + label);
             input.value = rules[colIndex]?.filter || "";
             input.focus();
             input.select();
           }
           if (filterError instanceof HTMLElement) filterError.hidden = true;
           popover.querySelectorAll("[data-sort]").forEach((button) => button.classList.toggle("active", button.dataset.sort === (rules[colIndex]?.sort || "")));
           positionPopover(trigger);
        });
      });
      input?.addEventListener("input", () => {
        if (activeColumn < 0) return;
        const source = input.value.trim();
        const filter = parseFilter(source);
        const invalid = filter?.kind === "invalid";
        if (filterError instanceof HTMLElement) filterError.hidden = !invalid;
        input.setAttribute("aria-invalid", String(invalid));
        rules[activeColumn] = { ...(rules[activeColumn] || {}), ...(source ? { filter:source } : {}) };
        if (!source) delete rules[activeColumn].filter;
        enabled = true; if (selector) selector.value = ""; apply();
      });
      popover?.querySelectorAll("[data-sort]").forEach((button) => button.addEventListener("click", () => {
        if (activeColumn < 0) return;
        const direction = button.dataset.sort;
        rules = rules.map((rule) => ({ ...rule, sort:undefined }));
        rules[activeColumn] = { ...(rules[activeColumn] || {}), ...(direction ? { sort:direction } : {}) };
        enabled = true; if (selector) selector.value = ""; apply(); closePopover(true);
      }));
      popover?.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closePopover(true);
      });
      document.addEventListener("mousedown", (event) => {
        if (!(event.target instanceof Element) || event.target.closest(".cello-filter-popover, .cello-column-filter")) return;
        closePopover();
      });
      window.addEventListener("resize", () => { if (activeTrigger) positionPopover(activeTrigger); });
      apply();
    });
    })();`;
