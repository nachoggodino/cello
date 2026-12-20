//! Transform the authored tokens in editable native rows. Formula results,
//! inferred defaults and values loaded from external files are never serialized.
use super::{
    format_document, parse_owned_inputs, semantic, ws, Format, Layout, OwnedDocument, SheetLocation,
};
use crate::foreign::DocumentInputs;
use crate::formula::structural::{Axis, Shift};
use std::{
    borrow::Cow,
    collections::{BTreeMap, BTreeSet},
    sync::Arc,
};
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Copy)]
pub(crate) enum Operation {
    Insert(Axis, Option<usize>),
    Remove(Axis, usize),
    Unmerge(usize, usize),
}

impl Operation {
    fn shift(self, rows: usize, cols: usize) -> Result<Option<Shift>> {
        let axis = match self {
            Self::Insert(axis, _) | Self::Remove(axis, _) => axis,
            _ => return Ok(None),
        };
        let len = if axis == Axis::Row { rows } else { cols };
        let error = if axis == Axis::Row {
            "row address"
        } else {
            "column address"
        };
        let (at, delete) = match self {
            Self::Insert(_, after) => {
                if after.is_some_and(|i| i >= len) || axis == Axis::Column && len >= 1024 {
                    return Err(error);
                }
                (after.map_or(len, |i| i + 1), false)
            }
            Self::Remove(_, i) if i < len => (i, true),
            _ => return Err(error),
        };
        Ok(Some(Shift { axis, at, delete }))
    }
}

struct Row<'a> {
    line: usize,
    prefix: &'a str,
    cells: Vec<Cow<'a, str>>,
    dirty: bool,
}
impl<'a> Row<'a> {
    fn read(line: usize, text: &'a str) -> Result<Self> {
        let (prefix, body) = text
            .trim_matches(ws)
            .split_once('|')
            .ok_or("missing pipe")?;
        let body = body.strip_suffix('|').ok_or("incomplete native row")?;
        Ok(Self {
            line,
            prefix: prefix.trim_matches(ws),
            cells: body
                .split('|')
                .map(|s| Cow::Borrowed(s.trim_matches(ws)))
                .collect(),
            dirty: false,
        })
    }
    fn references(&mut self, edit: Shift, local: bool, target: &str, first: bool) {
        if self.prefix == "@header" {
            return;
        }
        for cell in &mut self.cells {
            if !cell.starts_with('=') {
                continue;
            }
            let (expr, _) = semantic::trailing(cell, true);
            let mut next = edit.rewrite(expr, local, target, first);
            if next != expr {
                next.push_str(&cell[expr.len()..]);
                *cell = Cow::Owned(next);
                self.dirty = true;
            }
        }
    }
    fn column(&mut self, edit: Shift) {
        if edit.delete {
            if edit.at >= self.cells.len() {
                return;
            }
            self.cells.remove(edit.at);
            if self.cells.is_empty() {
                self.cells.push(Cow::Borrowed(""));
            }
        } else {
            if edit.at > self.cells.len() {
                return;
            }
            self.cells.insert(edit.at, Cow::Borrowed(""));
        }
        self.dirty = true;
    }
    fn emit(&self) -> String {
        let gap = if self.prefix.starts_with('@') {
            " "
        } else {
            ""
        };
        format!("{}{gap}|{}|", self.prefix, self.cells.join("|"))
    }
}

// Only change rectangles intersected by this operation. When the original
// owner is deleted the first surviving cell takes over its authored token.
fn repair(
    rows: &mut [Row<'_>],
    region: (usize, usize, usize, usize),
    op: Operation,
    shift: Option<Shift>,
    owner: String,
) -> Result<bool> {
    let (r, c, mut h, mut w) = region;
    match op {
        Operation::Unmerge(y, x) if y < r || y >= r + h || x < c || x >= c + w => return Ok(false),
        Operation::Unmerge(..) => {}
        _ => {
            let edit = shift.ok_or("invalid structural command")?;
            let (start, size) = if edit.axis == Axis::Column {
                (c, &mut w)
            } else {
                (r, &mut h)
            };
            if edit.at < start || edit.at >= start + *size || !edit.delete && edit.at == start {
                return Ok(false);
            }
            if edit.delete {
                *size -= 1;
            } else {
                *size += 1;
            }
        }
    }
    if h == 0 || w == 0 {
        return Ok(true);
    }
    for y in r..r + h {
        let row = rows.get_mut(y).ok_or("invalid merge bounds")?;
        for x in c..c + w {
            let token = row.cells.get_mut(x).ok_or("invalid merge bounds")?;
            if (y, x) == (r, c) {
                if token.as_ref() != owner {
                    *token = Cow::Owned(owner.clone());
                    row.dirty = true;
                }
                continue;
            }
            if !matches!(token.as_ref(), "" | "^" | "<") {
                return Err("non-rectangular merge");
            }
            let marker = if shift.is_none() {
                ""
            } else if y > r {
                "^"
            } else {
                "<"
            };
            if token != marker {
                *token = Cow::Borrowed(marker);
                row.dirty = true;
            }
        }
    }
    Ok(true)
}

type Changes = BTreeMap<usize, Option<String>>;
fn defaults(sheet: &SheetLocation, lines: &[&str]) -> Vec<usize> {
    let Some(last) = &sheet.defaults else {
        return vec![];
    };
    let first = sheet.declaration.as_ref().map_or(0, |d| d.line);
    (first..last.line)
        .filter(|&i| {
            semantic::native_directive(lines[i].trim_matches(ws))
                .is_some_and(|(k, _)| k == "defaults")
        })
        .map(|i| i + 1)
        .collect()
}

pub(crate) fn apply(
    source: &str,
    inputs: &Arc<DocumentInputs>,
    si: usize,
    op: Operation,
    layout: Layout,
) -> Result<OwnedDocument> {
    let doc = parse_owned_inputs(source, inputs)?;
    if doc.workbook.blocks_edit() || doc.ambiguous_identity() {
        return Err("parse diagnostics");
    }
    if doc.sheets.is_empty() && si == 0 && matches!(op, Operation::Insert(Axis::Row, None)) {
        return super::with_native_row_edits(
            source,
            inputs,
            &[super::ScalarEdit {
                sheet: 0,
                row: 0,
                col: 0,
                replacement: "",
            }],
            layout,
            |s, w| {
                let next = OwnedDocument::parse_shared_inputs(s, inputs.clone())?;
                if !next.borrow_dependent().matches_persisted(w) {
                    return Err("structural postcondition failed");
                }
                Ok(next)
            },
        );
    }
    let sheet = doc.sheets.get(si).ok_or("sheet address")?;
    if sheet.format != Format::Native || !sheet.external.is_empty() {
        return Err("editable native sheet required");
    }
    let lines: Vec<_> = source.split('\n').collect();
    let mut changes = Changes::new();
    let mut insertion = None;
    let mut rows = sheet
        .rows
        .iter()
        .map(|r| Row::read(r.line, lines[r.line - 1]))
        .collect::<Result<Vec<_>>>()?;
    let width = sheet
        .rows
        .iter()
        .chain(sheet.defaults.iter())
        .map(|r| r.cells.len())
        .max()
        .unwrap_or(0);
    let shift = op.shift(rows.len(), width)?;
    if let Some(edit) = shift {
        // Resolve the target against original sheet order, including !!.
        for (i, s) in doc.sheets.iter().enumerate() {
            if s.format != Format::Native || !s.external.is_empty() {
                continue;
            }
            let local = i == si;
            let declarations = defaults(s, &lines);
            for line in declarations
                .iter()
                .copied()
                .chain(s.rows.iter().filter(|_| !local).map(|r| r.line))
            {
                if !local && !lines[line - 1].contains('!') {
                    continue;
                }
                let mut row = Row::read(line, lines[line - 1])?;
                row.references(edit, local, &sheet.name, si == 0);
                if local && edit.axis == Axis::Column {
                    row.column(edit);
                }
                if row.dirty {
                    changes.insert(line, Some(row.emit()));
                }
            }
        }
        for row in &mut rows {
            row.references(edit, true, &sheet.name, si == 0);
        }
    }
    let mut owners = Vec::new();
    for region in doc.workbook.merged_regions(si) {
        let (r, c, _, _) = region;
        let token = rows
            .get(r)
            .and_then(|row| row.cells.get(c))
            .ok_or("invalid merge bounds")?;
        owners.push((region, token.to_string()));
    }
    if let Some(edit) = shift {
        if edit.axis == Axis::Column {
            for row in &mut rows {
                row.column(edit);
            }
            for view in &sheet.views {
                let mut parsed =
                    crate::views::parse_view(lines[view.row.line - 1].trim_end_matches('\r'))?
                        .ok_or("invalid view")?;
                if let Some(value) = parsed.shift_column(edit.at, edit.delete)? {
                    changes.insert(view.row.line, Some(value));
                }
            }
        } else if edit.delete {
            let removed = rows.remove(edit.at);
            if removed.prefix == "@header" {
                if rows.iter().any(|r| r.prefix == "@header") {
                    return Err("ambiguous header section");
                }
                for line in defaults(sheet, &lines) {
                    changes.insert(line, None);
                }
            }
            changes.insert(removed.line, None);
        } else {
            let mut after = if edit.at == 0 {
                sheet
                    .declaration
                    .as_ref()
                    .ok_or("missing insertion anchor")?
                    .line
            } else {
                rows[edit.at - 1].line
            };
            let next = rows.get(edit.at).map_or(usize::MAX, |r| r.line);
            for line in defaults(sheet, &lines) {
                if line > after && line < next {
                    after = line;
                }
            }
            insertion = Some(after);
            rows.insert(
                edit.at,
                Row {
                    line: 0,
                    prefix: "",
                    cells: vec![Cow::Borrowed(""); width.max(1)],
                    dirty: true,
                },
            );
        }
    }
    let mut found = false;
    for (region, owner) in owners {
        found |= repair(&mut rows, region, op, shift, owner)?;
    }
    if shift.is_none() && !found {
        return Err("invalid unmerge target");
    }
    for row in rows.iter().filter(|r| r.dirty) {
        changes.insert(row.line, Some(row.emit()));
    }
    let (next, touched) = splice(&lines, changes, insertion, source.contains("\r\n"))?;
    let candidate = parse_owned_inputs(&next, inputs)?;
    let count = candidate.sheets.get(si).map_or(0, |s| s.rows.len());
    if count != rows.len()
        || !candidate
            .workbook
            .compatible_edit_diagnostics(&doc.workbook)
        || candidate.sheets.len() != doc.sheets.len()
            && !(rows.is_empty() && sheet.declaration.is_none() && doc.sheets.len() == 1)
    {
        return Err("structural postcondition failed");
    }
    let formatted = if matches!(layout, Layout::Pretty) && !touched.is_empty() {
        let pretty = format_document(&candidate, layout, None)?;
        pretty
            .split_inclusive('\n')
            .zip(next.split_inclusive('\n'))
            .enumerate()
            .map(|(i, (new, old))| if touched.contains(&i) { new } else { old })
            .collect::<String>()
    } else {
        next.clone()
    };
    let result = OwnedDocument::parse_shared_inputs(formatted, inputs.clone())?;
    if !result
        .borrow_dependent()
        .matches_workbook(&candidate.workbook)
    {
        return Err("structural postcondition failed");
    }
    Ok(result)
}

fn splice(
    lines: &[&str],
    mut changes: Changes,
    insert: Option<usize>,
    crlf: bool,
) -> Result<(String, BTreeSet<usize>)> {
    let mut out = String::new();
    let mut touched = BTreeSet::new();
    let mut number = 0;
    let mut separator = "";
    for (i, line) in lines.iter().enumerate() {
        let key = i + 1;
        let change = changes.remove(&key);
        if matches!(change, Some(None)) {
            continue;
        }
        out.push_str(separator);
        let raw = line.strip_suffix('\r').unwrap_or(line);
        separator = if line.ends_with('\r') || i + 1 == lines.len() && crlf {
            "\r\n"
        } else {
            "\n"
        };
        if let Some(Some(text)) = change {
            touched.insert(number);
            out.push_str(&text);
        } else {
            out.push_str(raw);
        }
        number += 1;
        if insert == Some(key) {
            out.push_str(separator);
            touched.insert(number);
            out.push_str(&changes.remove(&0).flatten().ok_or("missing row")?);
            number += 1;
        }
    }
    if !changes.is_empty() {
        return Err("structural address");
    }
    Ok((out, touched))
}
