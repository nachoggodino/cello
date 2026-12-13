//! Native document source maps, including UTF-16 offsets and default provenance.
use crate::semantic::{self, string, ws, Workbook};
use std::fmt::Write as _;

#[derive(Clone, Copy, Debug)]
struct Span { start: usize, end: usize }

#[derive(Debug)]
struct CellLocation {
    span: Span,
    token: Span,
    kind: &'static str,
    origin: &'static str,
    default: Option<Span>,
}

#[derive(Debug)]
struct RowLocation {
    line: usize,
    span: Span,
    kind: &'static str,
    cells: Vec<CellLocation>,
}

#[derive(Debug)]
struct Declaration { line: usize, span: Span, name: Span }

#[derive(Debug)]
struct SheetLocation {
    span: Span,
    declaration: Option<Declaration>,
    rows: Vec<RowLocation>,
    defaults: Option<RowLocation>,
}

#[derive(Debug)]
pub struct Document<'a> {
    source: &'a str,
    workbook: Workbook<'a>,
    sheets: Vec<SheetLocation>,
}

fn width(s: &str) -> usize { s.encode_utf16().count() }

fn location(raw: &str, start: usize, end: usize, default_active: bool, default: Option<Span>) -> CellLocation {
    let leading = width(raw) - width(raw.trim_start_matches(ws));
    let trailing = width(raw) - width(raw.trim_end_matches(ws));
    let span = Span { start: start + leading, end: (end - trailing).max(start + leading) };
    let empty = span.start == span.end;
    CellLocation {
        span, token: Span { start, end }, default,
        kind: if empty { "explicit-empty" } else { "explicit-value" },
        origin: if empty { if default_active { "default-derived" } else { "empty" } } else { "explicit" },
    }
}

pub fn parse_document(source: &str) -> Result<Document<'_>, &'static str> {
    let workbook = semantic::parse(source)?;
    let mut sheets: Vec<SheetLocation> = Vec::new();
    let mut defaults: Vec<bool> = Vec::new();
    let mut offset = 0;
    for (index, raw) in source.split('\n').enumerate() {
        let start = offset;
        offset += width(raw) + 1;
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        let end = start + width(line);
        let span = Span { start, end };
        let trimmed = line.trim_matches(ws);
        if trimmed.is_empty() || trimmed.starts_with("//") { continue; }
        if let Some(name) = trimmed.strip_prefix("@sheet ") {
            let name = name.trim_matches(ws);
            let name_start = start + width(line) - width(line.trim_start_matches(ws)) + width(trimmed) - width(name);
            sheets.push(SheetLocation {
                span, declaration: Some(Declaration { line: index + 1, span, name: Span { start: name_start, end: name_start + width(name) } }),
                rows: Vec::new(), defaults: None,
            });
            defaults.clear();
            continue;
        }
        if sheets.is_empty() {
            sheets.push(SheetLocation { span: Span { start: 0, end: 0 }, declaration: None, rows: Vec::new(), defaults: None });
        }
        let sheet = sheets.last_mut().unwrap();
        sheet.span.end = end;
        let first = line.find('|').ok_or("missing pipe")?;
        let prefix = line[..first].trim_matches(ws);
        let kind = match prefix { "@header" => "header", "@defaults" => "defaults", _ => "row" };
        let mut pipe_offset = start + width(&line[..first]);
        let mut segments = line[first..].split('|');
        segments.next();
        let mut segments = segments.peekable();
        let mut cells = Vec::new();
        while let Some(raw) = segments.next() {
            if segments.peek().is_none() { break; }
            let token_start = pipe_offset + 1;
            let token_end = token_start + width(raw);
            let col = cells.len();
            let active = kind == "row" && defaults.get(col).copied().unwrap_or(false);
            let default = if active { sheet.defaults.as_ref().and_then(|row| row.cells.get(col)).map(|cell| cell.span) } else { None };
            cells.push(location(raw, token_start, token_end, active, default));
            pipe_offset = token_end;
        }
        match kind {
            "header" => defaults = vec![false; cells.len()],
            "defaults" => {
                if defaults.len() < cells.len() { defaults.resize(cells.len(), false); }
                for (col, cell) in cells.iter().enumerate() {
                    if cell.kind == "explicit-value" { defaults[col] = true; }
                }
            }
            _ => {}
        }
        for col in cells.len()..defaults.len() {
            let active = kind == "row" && defaults[col];
            let default = if active { sheet.defaults.as_ref().and_then(|row| row.cells.get(col)).map(|cell| cell.span) } else { None };
            let span = Span { start: pipe_offset, end: pipe_offset };
            cells.push(CellLocation { span, token: span, kind: "omitted", origin: if active { "default-derived" } else { "absent" }, default });
        }
        let row = RowLocation { line: index + 1, span, kind, cells };
        if kind == "defaults" { sheet.defaults = Some(row); } else { sheet.rows.push(row); }
    }
    Ok(Document { source, workbook, sheets })
}

fn span_json(out: &mut String, span: Span) { write!(out, r#"{{"start":{},"end":{}}}"#, span.start, span.end).unwrap(); }

fn row_json(out: &mut String, row: &RowLocation) {
    write!(out, r#"{{"line":{},"sourceKind":"{}","lineSpan":"#, row.line, row.kind).unwrap();
    span_json(out, row.span);
    out.push_str(r#","cells":["#);
    for (i, cell) in row.cells.iter().enumerate() {
        if i > 0 { out.push(','); }
        out.push_str(r#"{"span":"#); span_json(out, cell.span);
        out.push_str(r#","tokenSpan":"#); span_json(out, cell.token);
        write!(out, r#","sourceKind":"{}","valueOrigin":"{}""#, cell.kind, cell.origin).unwrap();
        if let Some(span) = cell.default { out.push_str(r#","defaultSpan":"#); span_json(out, span); }
        out.push('}');
    }
    out.push_str("]}");
}

impl Document<'_> {
    pub fn cell_count(&self) -> usize { self.workbook.cell_count() }
    pub fn json(&self) -> String {
        let mut out = String::from(r#"{"source":"#);
        string(&mut out, self.source);
        out.push_str(r#","workbook":"#); out.push_str(&self.workbook.json());
        out.push_str(r#","sourceMap":{"sheets":["#);
        for (i, sheet) in self.sheets.iter().enumerate() {
            if i > 0 { out.push(','); }
            out.push_str(r#"{"sheetSpan":"#); span_json(&mut out, sheet.span);
            out.push_str(r#","editable":true,"format":{"kind":"cello"},"views":[],"externalSources":[],"rows":["#);
            for (j, row) in sheet.rows.iter().enumerate() {
                if j > 0 { out.push(','); }
                row_json(&mut out, row);
            }
            out.push(']');
            if let Some(d) = &sheet.declaration {
                write!(out, r#","declaration":{{"line":{},"lineSpan":"#, d.line).unwrap();
                span_json(&mut out, d.span);
                out.push_str(r#","nameSpan":"#); span_json(&mut out, d.name);
                out.push('}');
            }
            if let Some(row) = &sheet.defaults { out.push_str(r#","defaults":"#); row_json(&mut out, row); }
            out.push('}');
        }
        out.push_str(r#"]},"dependencies":[]}"#);
        out
    }
}
