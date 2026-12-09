import { parseViewFilter, projectTableView, viewCell } from "../shared/table-view-engine.js";
import type { TableViewCellValue, TableViewProjection, TableViewRow } from "../shared/table-view-engine.js";
import type { ViewColumnRule } from "../shared/types.js";

/** Bind the same controls in standalone HTML and in the script-disabled preview. */
export function initializeWorkbookTableViews(root: HTMLElement): void {
  if (root.dataset.celloViewsInitialized === "true") return;
  root.dataset.celloViewsInitialized = "true";
  root.querySelectorAll<HTMLElement>(".cello-sheet").forEach(initializeSheetTableView);
}

function initializeSheetTableView(sheet: HTMLElement): void {
  const table = sheet.querySelector("table");
  const tbody = table?.tBodies.item(0);
  const toggle = sheet.querySelector<HTMLButtonElement>(".cello-view-button");
  const win = sheet.ownerDocument.defaultView;
  if (!table || !tbody || !toggle || !win) return;
  if (toggle.disabled) {
    const count = sheet.querySelector(".cello-view-count");
    if (count) count.textContent = `${Array.from(tbody.rows).filter((row) => row.cells[1]?.tagName !== "TH").length} rows`;
    return;
  }
  new SheetViewController(sheet, table, tbody, toggle, win).initialize();
}

class SheetViewController {
  private readonly rows: TableViewRow[];
  private readonly rowByIndex = new Map<number, HTMLTableRowElement>();
  private readonly total: number;
  private readonly selector: HTMLSelectElement | null;
  private readonly count: Element | null;
  private readonly triggers: HTMLButtonElement[];
  private readonly popover: HTMLElement | null;
  private readonly input: HTMLInputElement | null;
  private readonly label: Element | null;
  private readonly filterError: HTMLElement | null;
  private readonly sortButtons: HTMLButtonElement[];
  private enabled = false;
  private rules: ViewColumnRule[] = [];
  private activeTrigger: HTMLButtonElement | undefined;

  constructor(
    sheet: HTMLElement,
    private readonly table: HTMLTableElement,
    private readonly tbody: HTMLTableSectionElement,
    private readonly toggle: HTMLButtonElement,
    private readonly win: Window & typeof globalThis
  ) {
    this.rows = Array.from(tbody.rows, (row, rowIndex) => {
      this.rowByIndex.set(rowIndex, row);
      const header = row.cells[1]?.tagName === "TH";
      return { rowIndex, header, cells: header ? [] : readViewCells(row) };
    });
    this.total = this.rows.filter((row) => !row.header).length;
    this.selector = sheet.querySelector(".cello-view-select");
    this.count = sheet.querySelector(".cello-view-count");
    this.triggers = Array.from(table.querySelectorAll(".cello-column-filter"));
    this.popover = sheet.querySelector(".cello-filter-popover");
    this.input = this.popover?.querySelector("input") ?? null;
    this.label = this.popover?.querySelector(".cello-filter-label") ?? null;
    this.filterError = this.popover?.querySelector(".cello-filter-error") ?? null;
    this.sortButtons = Array.from(this.popover?.querySelectorAll<HTMLButtonElement>("[data-sort]") ?? []);
  }

  initialize(): void {
    this.selector?.addEventListener("change", () => {
      this.chooseView();
    });
    this.toggle.addEventListener("click", () => {
      this.enabled = !this.enabled;
      this.closePopover();
      this.apply();
    });
    this.bindFilterControls();
    this.chooseView();
  }

  private chooseView(): void {
    const option = this.selector?.selectedOptions[0];
    this.rules = option?.dataset.rules ? (JSON.parse(option.dataset.rules) as ViewColumnRule[]) : [];
    this.enabled = Boolean(option?.value);
    this.closePopover();
    this.apply();
  }

  private apply(): void {
    this.table.classList.toggle("cello-view-enabled", this.enabled);
    const projection = projectTableView(this.rows, this.enabled ? this.rules : []);
    this.applyRows(projection);
    if (this.count) this.count.textContent = this.enabled ? `${this.total - projection.hiddenRowCount} of ${this.total} rows` : `${this.total} rows`;
    this.toggle.classList.toggle("active", this.enabled);
    this.toggle.setAttribute("aria-pressed", String(this.enabled));
    this.triggers.forEach((button) => {
      const rule = this.rules[Number(button.dataset.col)];
      const active = this.enabled && Boolean(rule?.filter || rule?.sort);
      button.classList.toggle("active", active);
      button.setAttribute("aria-label", `${active ? "Edit active" : "Set"} filter and sort for column ${button.dataset.label ?? ""}`);
    });
  }

  private applyRows(projection: TableViewProjection): void {
    const visible = new Set(projection.visibleRowIndices);
    const fragment = this.tbody.ownerDocument.createDocumentFragment();
    const moveRow = (index: number, hidden: boolean) => {
      const row = this.rowByIndex.get(index);
      if (!row) return;
      row.hidden = hidden;
      fragment.append(row);
    };
    projection.visibleRowIndices.forEach((index) => {
      moveRow(index, false);
    });
    this.rows.forEach((row) => {
      if (!visible.has(row.rowIndex)) moveRow(row.rowIndex, true);
    });
    this.tbody.append(fragment);
  }

  private bindFilterControls(): void {
    this.triggers.forEach((trigger) => {
      trigger.addEventListener("click", () => {
        this.openPopover(trigger);
      });
    });
    this.input?.addEventListener("input", () => {
      this.changeFilter();
    });
    this.sortButtons.forEach((button) => {
      button.addEventListener("click", () => {
        this.changeSort(button.dataset.sort);
      });
    });
    this.popover?.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.closePopover(true);
    });
    this.tbody.ownerDocument.addEventListener("mousedown", (event) => {
      if (event.target instanceof this.win.Element && !event.target.closest(".cello-filter-popover, .cello-column-filter")) this.closePopover();
    });
    this.win.addEventListener("resize", () => {
      if (this.activeTrigger) this.positionPopover(this.activeTrigger);
    });
  }

  private openPopover(trigger: HTMLButtonElement): void {
    if (!this.popover) return;
    const opening = this.activeTrigger !== trigger || this.popover.hidden;
    this.closePopover();
    if (!opening) return;
    this.activeTrigger = trigger;
    trigger.setAttribute("aria-expanded", "true");
    this.updatePopoverControls(trigger.dataset.label ?? "", this.rules[Number(trigger.dataset.col)]);
    this.positionPopover(trigger);
    this.input?.focus();
    this.input?.select();
  }

  private updatePopoverControls(label: string, rule: ViewColumnRule | undefined): void {
    this.popover?.setAttribute("aria-label", `Filter and sort column ${label}`);
    if (this.label) this.label.textContent = `Filter ${label}`;
    if (this.input) {
      this.input.setAttribute("aria-label", `Filter column ${label}`);
      this.input.value = rule?.filter ?? "";
    }
    this.setFilterError(rule?.filter ?? "");
    this.sortButtons.forEach((button) => {
      button.classList.toggle("active", button.dataset.sort === (rule?.sort ?? ""));
    });
  }

  private setFilterError(source: string): void {
    const invalid = Boolean(source && !parseViewFilter(source));
    if (this.filterError) this.filterError.hidden = !invalid;
    this.input?.setAttribute("aria-invalid", String(invalid));
  }

  private closePopover(restoreFocus = false): void {
    if (this.popover) this.popover.hidden = true;
    this.activeTrigger?.setAttribute("aria-expanded", "false");
    if (restoreFocus) this.activeTrigger?.focus();
    this.activeTrigger = undefined;
  }

  private positionPopover(trigger: HTMLButtonElement): void {
    if (!this.popover) return;
    this.popover.hidden = false;
    const triggerRect = trigger.getBoundingClientRect();
    const popoverRect = this.popover.getBoundingClientRect();
    const left = Math.max(8, Math.min(triggerRect.left, this.win.innerWidth - popoverRect.width - 8));
    const below = triggerRect.bottom + 5;
    const above = triggerRect.top - popoverRect.height - 5;
    const top = below + popoverRect.height <= this.win.innerHeight - 8 ? below : Math.max(8, above);
    this.popover.style.left = `${left}px`;
    this.popover.style.top = `${top}px`;
  }

  private updateRule(rule: ViewColumnRule): void {
    if (!this.activeTrigger) return;
    if (rule.sort) this.rules.forEach((candidate) => delete candidate.sort);
    this.rules[Number(this.activeTrigger.dataset.col)] = rule;
    this.enabled = true;
    if (this.selector) this.selector.value = "";
    this.apply();
  }

  private changeFilter(): void {
    if (!this.activeTrigger || !this.input) return;
    const source = this.input.value.trim();
    this.setFilterError(source);
    const rule = { ...this.rules[Number(this.activeTrigger.dataset.col)] };
    if (source) rule.filter = source;
    else delete rule.filter;
    this.updateRule(rule);
  }

  private changeSort(direction: string | undefined): void {
    if (!this.activeTrigger) return;
    const rule = { ...this.rules[Number(this.activeTrigger.dataset.col)] };
    if (direction === "asc" || direction === "desc") rule.sort = direction;
    else delete rule.sort;
    this.updateRule(rule);
    this.closePopover(true);
  }
}

function readViewCells(row: HTMLTableRowElement): TableViewCellValue[] {
  const cells: TableViewCellValue[] = [];
  const [types = "", ...numbers] = (row.dataset.v ?? "").split(" ");
  let column = 0;
  let numberIndex = 0;
  for (const [index, cell] of Array.from(row.cells).slice(1).entries()) {
    const display = cell.textContent ?? "";
    const type = types[index];
    const value = type === "v" ? Number(numbers[numberIndex++]) : readViewValue(type, display);
    cells[column] = viewCell(value, display);
    column += cell.colSpan;
  }
  return cells;
}

function readViewValue(type: string | undefined, display: string): string | number | boolean | null {
  if (type === "n") return Number(display);
  if (type === "0") return null;
  if (type === "t" || type === "f") return type === "t";
  return display;
}
