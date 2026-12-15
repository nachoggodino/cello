//! Native document source maps, including UTF-16 offsets and default provenance.
use crate::semantic::{self, string, ws, Workbook};
use std::fmt::Write as _;
use crate::foreign::{Format, ExternalInput, ExternalFailure, external_path, external_text};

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
    views: Vec<ViewLocation>,
    format: Format,
    name: String,
    external: Vec<ExternalLocation>,
}

#[derive(Debug)]
struct ExternalLocation { path: String, resolved: Option<String>, line: usize, span: Span }

#[derive(Debug)]
struct ViewLocation { name: String, name_span: Span, row: RowLocation }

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
    parse_document_with_external(source, &[])
}

pub fn parse_document_with_external<'a>(source: &'a str, external: &[ExternalInput<'a>]) -> Result<Document<'a>, &'static str> {
    parse_document_with_resolutions(source,external,&[])
}

pub(crate) fn parse_owned_inputs<'a>(source:&'a str,inputs:&'a crate::foreign::DocumentInputs)->Result<Document<'a>,&'static str>{
    let external:Vec<_>=inputs.external.iter().filter_map(|input|input.borrowed()).collect();
    let failures:Vec<_>=inputs.external.iter().filter_map(|input|input.failure()).collect();
    parse_document_with_policy(source,&external,&failures,&inputs.policy)
}

pub(crate) fn parse_document_with_resolutions<'a>(source:&'a str,external:&[ExternalInput<'a>],failures:&[ExternalFailure<'a>])->Result<Document<'a>,&'static str>{
    parse_document_with_policy(source,external,failures,&semantic::DEFAULT_POLICY)
}
fn parse_document_with_policy<'a>(source:&'a str,external:&[ExternalInput<'a>],failures:&[ExternalFailure<'a>],policy:&'a semantic::ParsePolicy)->Result<Document<'a>,&'static str>{
    let workbook=semantic::parse_with_policy(source,external,failures,policy)?;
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
        if let Some(body) = semantic::declaration(trimmed) {
            let (name,format)=semantic::sheet_declaration(body)?;
            if name.is_empty(){continue;}
            let raw_name = body.split('[').next().unwrap_or(body);
            let mapped_name=raw_name.trim_matches(ws);
            let name_start = start + width(line) - width(line.trim_start_matches(ws)) + width(trimmed) - width(body) + width(raw_name) - width(raw_name.trim_start_matches(ws));
            sheets.push(SheetLocation {
                span, declaration: Some(Declaration { line: index + 1, span, name: Span { start: name_start, end: name_start + width(mapped_name) } }),
                rows: Vec::new(), defaults: None, views: Vec::new(), format, name: name.to_owned(), external: Vec::new(),
            });
            defaults.clear();
            continue;
        }
        if semantic::alias_declaration(trimmed).is_some() { continue; }
        if sheets.is_empty() {
            sheets.push(SheetLocation { span: Span { start: 0, end: 0 }, declaration: None, rows: Vec::new(), defaults: None, views: Vec::new(), format: Format::Native, name: policy.anonymous_name().into(), external: Vec::new() });
        }
        let sheet_index=sheets.len()-1;
        let sheet = sheets.last_mut().unwrap();
        // Malformed native header/default directives produce a warning but
        // do not touch the sheet's mapped region, just like TypeScript.
        if sheet.format==Format::Native && !trimmed.contains('|') &&
            ["@header","@defaults"].iter().any(|marker|trimmed.strip_prefix(marker).is_some_and(|tail|tail.is_empty()||tail.starts_with(ws))){continue;}
        // A view with no name or rule row does not touch the mapped sheet.
        // Valid/recovered rules use the same tolerant parser as semantics.
        if sheet.format==Format::Native && crate::views::is_view(line){
            let Some(view)=crate::views::parse_view_recover(line,|_|{})else{continue;};
            sheet.span.end=end;
            if sheet.views.iter().any(|v|v.name.to_lowercase()==view.name.to_lowercase()){continue;}
            let mut cells=Vec::new();
            for pair in view.pipes.windows(2){
                let left=pair[0]+1;
                let right=pair[1];
                cells.push(location(&line[left..right],start+width(&line[..left]),start+width(&line[..right]),false,None));
            }
            let point=start+width(&line[..*view.pipes.last().ok_or("missing view pipe")?]);
            while cells.len()<view.columns.len(){
                let span=Span{start:point,end:point};
                cells.push(CellLocation{span,token:span,kind:"omitted",origin:"absent",default:None});
            }
            let name_start=start+width(&line[..view.name_offset]);
            sheet.views.push(ViewLocation{name:view.name.to_owned(),name_span:Span{start:name_start,end:name_start+width(view.name)},row:RowLocation{line:index+1,span,kind:"row",cells}});
            continue;
        }
        sheet.span.end = end;
        if let Some(path) = external_path(trimmed) {
            let resolved=if workbook.external_rejected(index+1){None}
                else{Some(external_text(&sheet.format,path,external)?.resolved_path.to_owned())};
            sheet.external.push(ExternalLocation { path: path.into(), resolved, line: index + 1, span });
            continue;
        }
        if sheet.format != Format::Native {
            if matches!(sheet.format, Format::Delimited { .. }) {
                let kind = if workbook.foreign_header_line(sheet_index)==Some(index+1) { "header" } else { "row" };
                sheet.rows.push(RowLocation { line: index + 1, span, kind, cells: Vec::new() });
            }
            continue;
        }
        let Some(first) = line.find('|') else { continue; };
        let directive=semantic::native_directive(trimmed);
        let kind=directive.map_or("row",|(kind,_)|kind);
        let semantic_tokens=directive.map(|(_,body)|semantic::tokens(body));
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
        let semantic_count=if let Some(tokens)=semantic_tokens {
            match kind {
                "header" => defaults=vec![false;tokens.len()],
                "defaults" => {
                    if defaults.len()<tokens.len(){defaults.resize(tokens.len(),false);}
                    for (col,token) in tokens.iter().enumerate(){if !token.is_empty(){defaults[col]=true;}}
                }
                _ => {}
            }
            tokens.len()
        } else {
            // Every complete data token already has a location. Only an unfinished
            // nonblank suffix can add a semantic cell without a complete span.
            cells.len()+usize::from(!trimmed.ends_with('|'))
        };
        for col in cells.len()..defaults.len().max(semantic_count) {
            let active=kind=="row"&&defaults.get(col).copied().unwrap_or(false);
            let default = if active { sheet.defaults.as_ref().and_then(|row| row.cells.get(col)).map(|cell| cell.span) } else { None };
            let span = Span { start: pipe_offset, end: pipe_offset };
            cells.push(CellLocation { span, token: span, kind: "omitted", origin: if active { "default-derived" } else { "absent" }, default });
        }
        let row = RowLocation { line: index + 1, span, kind, cells };
        if kind == "defaults" { sheet.defaults = Some(row); } else { sheet.rows.push(row); }
    }
    Ok(Document { source, workbook, sheets })
}

fn span_json(out: &mut String, span: Span, offset:usize) { write!(out, r#"{{"start":{},"end":{}}}"#, span.start+offset, span.end+offset).unwrap(); }

fn row_json(out: &mut String, row: &RowLocation, offset:usize, lines:usize) {
    write!(out, r#"{{"line":{},"sourceKind":"{}","lineSpan":"#, row.line+lines, row.kind).unwrap();
    span_json(out, row.span,offset);
    out.push_str(r#","cells":"#);
    cells_json(out, &row.cells,offset);
    out.push('}');
}

fn cells_json(out: &mut String, cells: &[CellLocation],offset:usize) {
    out.push('[');
    for (i, cell) in cells.iter().enumerate() {
        if i > 0 { out.push(','); }
        out.push_str(r#"{"span":"#); span_json(out, cell.span,offset);
        out.push_str(r#","tokenSpan":"#); span_json(out, cell.token,offset);
        write!(out, r#","sourceKind":"{}","valueOrigin":"{}""#, cell.kind, cell.origin).unwrap();
        if let Some(span) = cell.default { out.push_str(r#","defaultSpan":"#); span_json(out, span,offset); }
        out.push('}');
    }
    out.push(']');
}

pub(crate) fn write_independent_workbook(out:&mut String,write_sheets:impl FnOnce(&mut String)){
    out.push_str(r#"{"version":"1.0","aliases":[],"diagnostics":[],"sheets":["#);
    write_sheets(out);
    out.push_str("]}");
}

/// Shared native-independent document envelope for incremental storage.
pub(crate) fn independent_json(source:&str,write_sheets:impl FnOnce(&mut String),write_maps:impl FnOnce(&mut String))->String{
    let mut out=String::from(r#"{"source":"#);
    string(&mut out,source);
    out.push_str(r#","workbook":"#);
    write_independent_workbook(&mut out,write_sheets);
    out.push_str(r#","sourceMap":{"sheets":["#);
    write_maps(&mut out);
    out.push_str(r#"]},"dependencies":[]}"#);
    out
}

impl Document<'_> {
    pub fn cell_count(&self) -> usize { self.workbook.cell_count() }
    pub fn workbook_json(&self)->String{self.workbook.json()}
    pub(crate) fn calculation_json(&self)->String{self.workbook.calculation_json()}
    pub(crate) fn write_calculation_cell(&self,out:&mut String,sheet:usize,row:usize,col:usize,global_row:usize)->Option<()>{self.workbook.write_calculation_cell(out,sheet,row,col,global_row)}
    pub(crate) fn summary_json(&self)->String{self.workbook.summary_json()}
    pub(crate) fn visual_metadata_json(&self)->String{self.workbook.visual_metadata_json()}
    pub(crate) fn write_visual_sheet(&self,out:&mut String,index:usize,row_count:usize){self.workbook.write_visual_sheet(out,index,row_count);}
    pub(crate) fn write_sheet_summary(&self,out:&mut String,index:usize){self.workbook.write_sheet_summary(out,index);}
    pub(crate) fn requires_evaluation_host(&self)->bool{self.workbook.requires_evaluation_host()}
    pub fn json(&self) -> String {self.encode_json(false)}
    pub(crate) fn host_json(&self)->String{self.encode_json(true)}
    fn encode_json(&self,compact:bool)->String{
        let mut out = String::with_capacity(self.workbook.json_capacity()/if compact{2}else{1});
        out.push_str(r#"{"source":"#);
        string(&mut out, self.source);
        out.push_str(r#","workbook":"#);self.workbook.write_json(&mut out,compact);
        out.push_str(r#","sourceMap":{"sheets":["#);
        for i in 0..self.sheets.len(){
            if i>0{out.push(',');}
            self.write_sheet_map(&mut out,i,0,0,None,|out|self.append_map_rows(out,i,0,0,0));
        }
        out.push_str(r#"]},"dependencies":["#);
        let mut first = true;
        for sheet in &self.sheets {
            for external in &sheet.external {
                let Some(resolved)=&external.resolved else{continue;};
                if !first { out.push(','); }
                first = false;
                out.push_str(r#"{"sheet":"#); string(&mut out, &sheet.name);
                out.push_str(r#","path":"#); string(&mut out, &external.path);
                out.push_str(r#","resolvedPath":"#); string(&mut out, resolved);
                write!(out, r#","sourceLine":{}}}"#, external.line).unwrap();
            }
        }
        out.push_str("]}");
        out
    }

    pub(crate) fn write_workbook_sheet(&self,out:&mut String,index:usize,calculation:bool,write_rows:impl FnOnce(&mut String)){
        self.workbook.write_sheet_json(out,index,calculation,write_rows);
    }
    pub(crate) fn append_workbook_rows(&self,out:&mut String,index:usize,start:usize,row_offset:usize,line_offset:usize,calculation:bool){
        self.workbook.append_sheet_rows(out,index,start,row_offset,line_offset,calculation);
    }
    pub(crate) fn map_end(&self,index:usize)->usize{self.sheets[index].span.end}

    /// All coordinates are rebased while emitting, without constructing
    /// another JSON AST or mutating the retained source map.
    pub(crate) fn write_sheet_map(&self,out:&mut String,index:usize,offset:usize,lines:usize,end:Option<usize>,write_rows:impl FnOnce(&mut String)){
        let sheet=&self.sheets[index];
        out.push_str(r#"{"sheetSpan":"#);
        span_json(out,Span{start:sheet.span.start,end:end.unwrap_or(sheet.span.end)},offset);
        out.push_str(if !sheet.external.is_empty() { r#","editable":false,"format":"# } else { r#","editable":true,"format":"# });
        sheet.format.write_json(out);
        out.push_str(r#","views":["#);
        for (j, view) in sheet.views.iter().enumerate() {
            if j > 0 { out.push(','); }
            out.push_str(r#"{"name":"#); string(out, &view.name);
            write!(out, r#","line":{},"lineSpan":"#, view.row.line+lines).unwrap();
            span_json(out, view.row.span,offset);
            out.push_str(r#","nameSpan":"#); span_json(out, view.name_span,offset);
            out.push_str(r#","cells":"#); cells_json(out, &view.row.cells,offset);
            out.push('}');
        }
        out.push_str(r#"],"externalSources":["#);
        for (i,external) in sheet.external.iter().enumerate() {
            if i>0{out.push(',');}
            out.push_str(r#"{"path":"#); string(out, &external.path);
            write!(out, r#","line":{},"lineSpan":"#, external.line+lines).unwrap();
            span_json(out, external.span,offset);
            out.push('}');
        }
        out.push_str(r#"],"rows":["#);
        write_rows(out);
        out.push(']');
        if let Some(d) = &sheet.declaration {
            write!(out, r#","declaration":{{"line":{},"lineSpan":"#, d.line+lines).unwrap();
            span_json(out, d.span,offset);
            out.push_str(r#","nameSpan":"#); span_json(out, d.name,offset);
            out.push('}');
        }
        if let Some(row) = &sheet.defaults { out.push_str(r#","defaults":"#); row_json(out, row,offset,lines); }
        out.push('}');
    }
    pub(crate) fn append_map_rows(&self,out:&mut String,index:usize,start:usize,offset:usize,lines:usize){
        for row in self.sheets[index].rows.iter().skip(start){
            if !out.ends_with('['){out.push(',');}
            row_json(out,row,offset,lines);
        }
    }
}

use crate::Layout;

struct FormatRow<'a> {
    line: usize,
    span: Span,
    prefix: &'a str,
    cells: Vec<&'a str>,
    ending: &'a str,
}

fn emit_block(block: &mut Vec<FormatRow<'_>>, output: &mut String, layout: Layout, range: Option<Span>, originals: &[&str]) {
    if block.is_empty() { return; }
    if range.is_some_and(|r| !block.iter().any(|row| r.start <= row.span.end && row.span.start <= r.end)) {
        for row in block.drain(..) { output.push_str(originals[row.line - 1]); }
        return;
    }
    let mut prefix_width = 0;
    let mut widths = Vec::new();
    if matches!(layout, Layout::Pretty) {
        for row in block.iter() {
            prefix_width = prefix_width.max(width(row.prefix));
            if widths.len() < row.cells.len() { widths.resize(row.cells.len(), 0usize); }
            for (i, cell) in row.cells.iter().enumerate() { widths[i] = widths[i].max(width(cell)); }
        }
    }
    for row in block.drain(..) {
        output.push_str(row.prefix);
        match layout {
            Layout::Compact if row.prefix.starts_with('@') => output.push(' '),
            Layout::Pretty if prefix_width > 0 => {
                for _ in width(row.prefix)..=prefix_width { output.push(' '); }
            }
            _ => {}
        }
        output.push('|');
        for (i, cell) in row.cells.iter().enumerate() {
            if matches!(layout, Layout::Pretty) { output.push(' '); }
            output.push_str(cell);
            if matches!(layout, Layout::Pretty) {
                for _ in width(cell)..=widths[i] { output.push(' '); }
            }
            output.push('|');
        }
        output.push_str(row.ending);
    }
}

/// Formatting never requires filesystem authority. Native sheets are
/// formatted around immutable foreign regions, including external arrows.
fn parse_for_format(source:&str)->Result<Document<'_>,&'static str>{
    match parse_document(source){
        Ok(document)=>Ok(document),
        Err(error)=>{
            let paths=semantic::external_request_paths(source)?;
            if paths.is_empty(){return Err(error);}
            // A synthetic failed read supplies no data and grants no capability.
            // It exists solely to obtain the canonical read-only source map.
            let failures:Vec<_>=paths.into_iter().map(|path|ExternalFailure{path,message:"Formatting does not read external files."}).collect();
            parse_document_with_resolutions(source,&[],&failures)
        }
    }
}

/// Format only rows recognized by the semantic parser and source map.
pub fn format_native(source: &str, layout: Layout, range: Option<(usize, usize)>) -> Result<String, &'static str> {
    format_document(&parse_for_format(source)?, layout, range)
}

/// Public formatting verifies semantics inside Rust instead of exporting two
/// full ASTs to the host merely to compare them.
pub fn format_verified(source: &str, layout: Layout) -> Result<String, &'static str> {
    format_verified_range(source,layout,None)
}

pub fn format_verified_range(source:&str,layout:Layout,range:Option<(usize,usize)>)->Result<String,&'static str>{
    if range.is_some_and(|(start,end)|start>end){return Err("invalid format range");}
    let before = parse_for_format(source)?;
    let output = format_document(&before, layout, range)?;
    if output != source && parse_for_format(&output)?.workbook != before.workbook {
        return Err("format semantic postcondition failed");
    }
    Ok(output)
}

fn format_document(doc: &Document<'_>, layout: Layout, range: Option<(usize, usize)>) -> Result<String, &'static str> {
    let source = doc.source;
    let originals: Vec<_> = source.split_inclusive('\n').collect();
    let mut locations: Vec<Option<&RowLocation>> = vec![None; originals.len()];
    for sheet in &doc.sheets {
        if sheet.format != Format::Native || !sheet.external.is_empty() { continue; }
        for row in sheet.rows.iter().chain(sheet.defaults.iter()) {
            locations[row.line - 1] = Some(row);
        }
    }
    let range = range.map(|(start, end)| Span { start, end });
    let mut output = String::with_capacity(source.len());
    let mut block = Vec::new();
    for (index, raw) in originals.iter().enumerate() {
        let Some(location) = locations[index] else {
            emit_block(&mut block, &mut output, layout, range, &originals);
            output.push_str(raw);
            continue;
        };
        let (line, ending) = if let Some(line) = raw.strip_suffix("\r\n") { (line, "\r\n") }
            else if let Some(line) = raw.strip_suffix('\n') { (line, "\n") }
            else if let Some(line) = raw.strip_suffix('\r') { (line, "\r") }
            else { (*raw, "") };
        let first = line.find('|').ok_or("row pipe")?;
        let prefix = line[..first].trim_matches(ws);
        if !semantic::native_prefix(prefix) || (location.kind=="row" && matches!(prefix,"@header"|"@defaults")) || (location.kind=="header"&&prefix!="@header") || (location.kind=="defaults"&&prefix!="@defaults") {
            emit_block(&mut block, &mut output, layout, range, &originals);
            output.push_str(raw);
            continue;
        }
        // Incomplete rows are valid editor input but their last token has
        // no unambiguous source-map interval. Never discard it when formatting.
        if !line.trim_end_matches(ws).ends_with('|'){return Err("incomplete native row cannot be formatted safely");}
        let mut parts = line[first..].split('|');
        parts.next();
        let mut parts = parts.peekable();
        let mut cells = Vec::new();
        while let Some(cell) = parts.next() {
            if parts.peek().is_none() { break; }
            cells.push(cell.trim_matches(ws));
        }
        if cells.is_empty() {
            emit_block(&mut block, &mut output, layout, range, &originals);
            output.push_str(raw);
            continue;
        }
        block.push(FormatRow { line: index + 1, span: location.span, prefix, cells, ending });
    }
    emit_block(&mut block, &mut output, layout, range, &originals);
    Ok(output)
}

/// A scalar command targets an existing unstyled, unmerged explicit native value.
#[derive(Clone, Copy, Debug)]
pub struct ScalarEdit<'a> {
    pub sheet: usize,
    pub row: usize,
    pub col: usize,
    pub replacement: &'a str,
}

pub fn update_scalar(source: &str, sheet: usize, row: usize, col: usize, replacement: &str, layout: Layout) -> Result<String, &'static str> {
    update_scalars(source, &[ScalarEdit { sheet, row, col, replacement }], layout)
}

/// Apply independent scalar updates atomically. Parse and validate the document
/// once per stage, not once per cell. Duplicate addresses fail closed.
pub fn update_scalars(source: &str, edits: &[ScalarEdit<'_>], layout: Layout) -> Result<String, &'static str> {
    let before=parse_document(source)?;
    let Some(next)=before.scalar_source(edits,layout)? else{return Ok(source.to_owned());};
    if !parse_document(&next)?.matches_scalar_update(&before,edits)?{return Err("semantic postcondition failed");}
    Ok(next)
}

impl Document<'_> {
/// Reuse the already parsed document for planning scalar edits.
pub(crate) fn scalar_source(&self, edits: &[ScalarEdit<'_>], layout: Layout) -> Result<Option<String>, &'static str> {
    self.edit_source(edits,layout,false)
}
pub(crate) fn edit_source(&self, edits: &[ScalarEdit<'_>], layout: Layout, token:bool) -> Result<Option<String>, &'static str> {
    if edits.len() > 10_000 { return Err("batch limit"); }
    if edits.is_empty() { return Ok(None); }
    let source=self.source;
    let mut seen = std::collections::BTreeSet::new();
    let mut locations = Vec::with_capacity(edits.len());
    let mut omitted=std::collections::BTreeMap::<(usize,usize),Vec<(usize,&str)>>::new();
    for edit in edits {
        if !seen.insert((edit.sheet, edit.row, edit.col)) { return Err("duplicate batch address"); }
        let sheet = self.sheets.get(edit.sheet).ok_or("sheet address")?;
        if !sheet.external.is_empty(){return Err("external sheet is read only");}
        let loc = sheet.rows.get(edit.row).and_then(|r| r.cells.get(edit.col)).ok_or("cell address")?;
        if !token&&!matches!((loc.kind,loc.origin),("explicit-value","explicit")|("explicit-empty","empty")) { return Err("not an explicit scalar"); }
        self.workbook.validate_edit(edit.sheet, edit.row, edit.col, edit.replacement,token)?;
        if token&&self.workbook.token_unchanged(edit.sheet,edit.row,edit.col,edit.replacement)?{continue;}
        if edit.replacement.is_empty() && loc.origin=="default-derived"{return Err("clear would inherit default");}
        if loc.kind=="omitted"{
            if !token{return Err("omitted scalar");}
            omitted.entry((edit.sheet,edit.row)).or_default().push((edit.col,edit.replacement));
        }else{
            locations.push((loc.span.start, loc.span.end, loc.token.end, edit.replacement));
        }
    }
    let ascii = source.is_ascii();
    // Map requested UTF-16 offsets to byte offsets in a single traversal.
    let mut offsets: Vec<_> = locations.iter().flat_map(|(a,b,c,_)| [*a,*b,*c]).collect();
    offsets.sort_unstable();
    offsets.dedup();
    let mut bytes = Vec::with_capacity(offsets.len());
    if ascii { bytes.extend_from_slice(&offsets); }
    else {
        let mut chars = source.char_indices().peekable();
        let mut current = 0;
        for &target in &offsets {
            while current < target {
                let (_, ch) = chars.next().ok_or("invalid offset")?;
                current += ch.len_utf16();
            }
            if current != target { return Err("split surrogate"); }
            bytes.push(chars.peek().map_or(source.len(), |(i,_)| *i));
        }
    }
    let lookup = |offset: usize| -> usize { bytes[offsets.binary_search(&offset).unwrap()] };
    let mut patches = Vec::with_capacity(locations.len());
    for (start, end, token_end, replacement) in locations {
        let (start,end,token_end) = (lookup(start),lookup(end),lookup(token_end));
        if &source[start..end] == replacement { continue; }
        let trailing = &source[end..token_end];
        let end = if width(trailing) > 1 && trailing.chars().all(ws) {
            end + trailing.char_indices().last().map_or(0, |(i,_)| i)
        } else { end };
        patches.push((start,end,replacement.to_owned()));
    }
    for ((sheet,row),changes) in omitted{
        let row=&self.sheets[sheet].rows[row];
        let first=row.cells.iter().position(|c|c.kind=="omitted").ok_or("missing omitted cell")?;
        let last=changes.iter().map(|(col,_)|*col).max().ok_or("empty omitted edits")?;
        let point=byte_at_utf16(source,row.cells[first].span.start)?;
        let row_end=byte_at_utf16(source,row.span.end)?;
        if source.as_bytes().get(point)!=Some(&b'|')||!source[point+1..row_end].chars().all(ws){return Err("missing closing pipe");}
        let mut tokens=vec!["";last-first+1];
        for (col,replacement) in changes{tokens[col-first]=replacement;}
        let text=if matches!(layout,Layout::Compact){format!("|{}",tokens.join("|"))}else{format!("| {} ",tokens.join(" | "))};
        patches.push((point,point,text));
    }
    if patches.is_empty() { return Ok(None); }
    patches.sort_unstable_by_key(|patch| patch.0);
    let mut patched = String::with_capacity(source.len());
    let mut position = 0;
    for (start,end,replacement) in patches {
        if start < position { return Err("overlapping edits"); }
        patched.push_str(&source[position..start]);
        patched.push_str(&replacement);
        position = end;
    }
    patched.push_str(&source[position..]);
    // Compact scalar tokens do not change alignment or row prefixes. When
    // every recognized native row is already compact, the intermediate
    // formatting parse cannot change the patched document.
    if matches!(layout,Layout::Compact) && self.is_native_compact() {
        return Ok(Some(patched));
    }
    let next = format_native(&patched, layout, Some(changed_utf16_range(source, &patched)))?;
    Ok(Some(next))
}

pub(crate) fn ambiguous_identity(&self)->bool{self.workbook.ambiguous_identity()}
pub(crate) fn has_header(&self,sheet:usize)->Result<bool,&'static str>{
    Ok(self.sheets.get(sheet).ok_or("sheet address")?.rows.iter().any(|row|row.kind=="header"))
}
pub(crate) fn foreign_literal(&self,sheet:usize)->bool{
    self.workbook.foreign_literal(sheet)
}
pub(crate) fn needs_row_edit(&self,edit:&ScalarEdit<'_>)->bool{
    self.workbook.needs_row_edit(edit)
}
pub(crate) fn compose_row_edit(&self,si:usize,ri:usize,ci:usize,source:&str,mode:u32)->Result<String,&'static str>{
    self.workbook.compose_row_edit(si,ri,ci,source,mode)
}

pub(crate) fn modifier_token(&self,sheet:usize,row:usize,col:usize,op:&str,key:&str,value:&str)->Result<String,&'static str>{
    self.workbook.modifier_token(sheet,row,col,op,key,value)
}
pub(crate) fn compose_edit(&self,sheet:usize,row:usize,col:usize,source:&str,mode:u32)->Result<String,&'static str>{
    self.workbook.compose_edit(sheet,row,col,source,mode)
}

pub(crate) fn matches_scalar_update(&self,before:&Document<'_>,edits:&[ScalarEdit<'_>])->Result<bool,&'static str>{
    self.matches_edit_update(before,edits,false)
}
pub(crate) fn matches_edit_update(&self,before:&Document<'_>,edits:&[ScalarEdit<'_>],token:bool)->Result<bool,&'static str>{
    self.workbook.matches_scalar_update(&before.workbook,edits,token)
}
}

impl Document<'_> {
    pub(crate) fn matches_workbook(&self, expected: &Workbook<'_>) -> bool {
        self.workbook.matches_semantic_edit(expected)
    }
    pub(crate) fn matches_persisted(&self,expected:&Workbook<'_>)->bool{
        self.workbook.matches_persisted(expected)
    }
}

impl Document<'_> {
    pub fn window_json(&self, sheet: usize, start: usize, count: usize) -> Option<String> {
        self.window_at(sheet,start,count,0)
    }
    pub(crate) fn window_at(&self,sheet:usize,start:usize,count:usize,line_offset:usize)->Option<String>{
        self.workbook.window_json(sheet,start,count,line_offset)
    }
    pub(crate) fn append_window_rows(&self,out:&mut String,sheet:usize,start:usize,count:usize,row_offset:usize,line_offset:usize)->Option<()> {
        self.workbook.append_window_rows(out,sheet,start,count,row_offset,line_offset)
    }
}

impl Document<'_> {
    pub fn projection_json(&self,sheet:usize,rules:&[crate::projection::Rule])->Result<String,&'static str>{ self.workbook.projection_json(sheet,rules) }
    pub fn saved_projection_json(&self,sheet:usize,view:usize)->Result<String,&'static str>{ self.workbook.saved_projection_json(sheet,view) }
}

impl Document<'_> {

    pub fn projection_with_ranks(&self,sheet:usize,rules:&[crate::projection::Rule],ranks:&std::collections::BTreeMap<String,usize>)->Result<String,&'static str>{self.workbook.projection_with_ranks(sheet,rules,Some(ranks))}
    pub(crate) fn projection_row_count(&self,sheet:usize)->Result<usize,&'static str>{self.workbook.projection_row_count(sheet)}
    pub(crate) fn projection_header(&self,sheet:usize,row:usize)->bool{self.workbook.projection_header(sheet,row)}
    pub(crate) fn projection_cell<'a>(&'a self,local_row:usize,sheet:usize,row:usize,col:usize,computed:Option<&'a crate::computed::ComputedValues>)->Result<crate::projection::Scalar<'a>,&'static str>{
        self.workbook.projection_cell(0,local_row,sheet,row,col,computed)
    }
    pub(crate) fn validate_computed_region(&self,sheet:usize,offset:usize,skip:usize,values:&crate::computed::ComputedValues)->Result<usize,&'static str>{self.workbook.validate_computed_region(0,sheet,offset,skip,values)}
    pub fn sort_keys_json(&self,sheet:usize,col:usize,computed:Option<&crate::computed::ComputedValues>)->Result<String,&'static str>{self.workbook.sort_keys_json(sheet,col,computed)}
    pub(crate) fn project_with_values(&self,sheet:usize,rules:&[crate::projection::Rule],ranks:Option<&std::collections::BTreeMap<String,usize>>,computed:Option<&crate::computed::ComputedValues>)->Result<String,&'static str>{self.workbook.projection_with_values(sheet,rules,ranks,computed)}
    pub(crate) fn saved_rules(&self,sheet:usize,view:usize)->Result<Vec<crate::projection::Rule>,&'static str>{self.workbook.saved_rules(sheet,view)}
    pub fn saved_rules_json(&self,sheet:usize,view:usize)->Result<String,&'static str>{self.workbook.saved_rules_json(sheet,view)}
}

fn byte_at_utf16(source:&str,offset:usize)->Result<usize,&'static str>{
    if source.is_ascii(){return (offset<=source.len()).then_some(offset).ok_or("invalid offset");}
    let mut current=0;
    for (byte,ch) in source.char_indices(){
        if current==offset{return Ok(byte);}
        current+=ch.len_utf16();
        if current>offset{return Err("split surrogate");}
    }
    if current==offset{Ok(source.len())}else{Err("invalid offset")}
}

/// Locate the exact source spans of scalars in a validated array of flat
/// JSON objects. Ignore full-line Cello comments and aliases exactly as the
/// parser does. Duplicate keys resolve to the last occurrence, like JSON.parse.
fn json_field_spans(source:&str,start:usize,end:usize)->Result<std::collections::BTreeMap<(usize,String),(usize,usize)>,&'static str>{
    let mut tokens=Vec::<(usize,usize)>::new();
    let mut offset=start;
    for line in source[start..end].split_inclusive('\n'){
        let trimmed=line.trim_matches(ws);
        if trimmed.starts_with("//")||semantic::alias_declaration(trimmed).is_some(){offset+=line.len();continue;}
        let bytes=line.as_bytes();
        let mut i=0;
        while i<bytes.len(){
            let ch=line[i..].chars().next().ok_or("invalid JSON source")?;
            if ws(ch){i+=ch.len_utf8();continue;}
            let begin=i;
            match bytes[i]{
                b'['|b']'|b'{'|b'}'|b','|b':'=>i+=1,
                b'"'=>{
                    i+=1;
                    loop{
                        match bytes.get(i).copied().ok_or("unclosed JSON token")?{
                            b'\\'=>i+=2,
                            b'"'=>{i+=1;break;},
                            _=>i+=1,
                        }
                    }
                }
                _=>{
                    while i<bytes.len()&&!matches!(bytes[i],b' '|b'\t'|b'\r'|b'\n'|b','|b'}'|b']'){i+=1;}
                }
            }
            if begin==i{return Err("invalid JSON token");}
            tokens.push((offset+begin,offset+i));
        }
        offset+=line.len();
    }
    let mut fields=std::collections::BTreeMap::new();
    let mut row=0;
    let mut i=0;
    while i<tokens.len(){
        let (a,b)=tokens[i];
        match &source[a..b]{
            "{"=>{row+=1;i+=1;},
            "["|"]"|"}"|","=>i+=1,
            key=>{
                let name:String=serde_json::from_str(key).map_err(|_|"invalid JSON key")?;
                let &(c,d)=tokens.get(i+1).ok_or("missing JSON colon")?;
                if &source[c..d]!=":"{return Err("missing JSON colon");}
                let &(v,w)=tokens.get(i+2).ok_or("missing JSON value")?;
                fields.insert((row,name),(v,w));
                i+=3;
            }
        }
    }
    Ok(fields)
}

/// Literal updates in embedded sheets keep all unrelated source intact.
/// JSON changes replace only the requested scalar spans, preserving precision
/// and fields that are not projected into the visible table.
pub(crate) fn with_foreign_rows<T>(source:&str,inputs:&crate::foreign::DocumentInputs,edits:&[ScalarEdit<'_>],finish:impl FnOnce(String,&Workbook<'_>)->Result<T,&'static str>)->Result<T,&'static str>{
    let mut doc=parse_owned_inputs(source,inputs)?;
    let (row_edits,json_edits):(Vec<_>,Vec<_>)=edits.iter().copied().partition(|e|doc.workbook.row_oriented_foreign(e.sheet));
    let rows=doc.workbook.expect_foreign_rows(&row_edits)?;
    let json=doc.workbook.expect_json_edits(&json_edits)?;
    let mut patches=Vec::new();
    let mut offset=0;
    let by_line:std::collections::BTreeMap<_,_>=rows.into_iter().collect();
    for (i,line) in source.split_inclusive('\n').enumerate(){
        if let Some(replacement)=by_line.get(&(i+1)){
            let body=line.strip_suffix("\r\n").or_else(||line.strip_suffix('\n')).unwrap_or(line);
            patches.push((offset,offset+body.len(),replacement.clone()));
        }
        offset+=line.len();
    }
    let mut maps=std::collections::BTreeMap::new();
    for (sheet,row,key,value) in json{
        if !maps.contains_key(&sheet){
            let loc=doc.sheets.get(sheet).ok_or("sheet address")?;
            let start=byte_at_utf16(source,loc.declaration.as_ref().ok_or("missing JSON declaration")?.span.end)?;
            let end=byte_at_utf16(source,loc.span.end)?;
            maps.insert(sheet,json_field_spans(source,start,end)?);
        }
        let &(a,b)=maps[&sheet].get(&(row,key)).ok_or("missing JSON source field")?;
        patches.push((a,b,value));
    }
    patches.sort_unstable_by_key(|p|p.0);
    let mut next=String::with_capacity(source.len());
    let mut position=0;
    for (start,end,replacement) in patches{
        if start<position{return Err("overlapping edits");}
        next.push_str(&source[position..start]);next.push_str(&replacement);position=end;
    }
    next.push_str(&source[position..]);
    finish(next,&doc.workbook)
}

/// Structural token edits rewrite only changed rows, with an independent
/// persisted-token postcondition. Never materialize inherited cells by accident.
pub(crate) fn with_native_row_edits<T>(source:&str,inputs:&crate::foreign::DocumentInputs,edits:&[ScalarEdit<'_>],layout:Layout,finish:impl FnOnce(String,&Workbook<'_>)->Result<T,&'static str>)->Result<T,&'static str>{
    let mut doc=parse_owned_inputs(source,inputs)?;
    let name=inputs.policy.anonymous_name();
    let plans=doc.workbook.expect_native_row_edits(edits,name)?;
    if plans.is_empty(){return finish(source.to_owned(),&doc.workbook);}
    let ending=if source.contains("\r\n"){"\r\n"}else{"\n"};
    if doc.sheets.is_empty(){
        let mut next=format!("@sheet {name}{ending}");
        next.push_str(source);
        if !next.ends_with(ending){next.push_str(ending);}
        next.push_str(&plans.into_iter().map(|(_,_,text)|text).collect::<Vec<_>>().join(ending));
        return finish(format_changed(source,&next,layout)?,&doc.workbook);
    }
    let mut patches=Vec::new();
    let mut appended=std::collections::BTreeMap::<usize,Vec<String>>::new();
    for (si,ri,text) in plans{
        let sheet=doc.sheets.get(si).ok_or("sheet address")?;
        if let Some(row)=sheet.rows.get(ri){
            if row.cells.iter().any(|c|c.origin=="default-derived"){return Err("structural default provenance");}
            patches.push((byte_at_utf16(source,row.span.start)?,byte_at_utf16(source,row.span.end)?,text));
        }else{appended.entry(si).or_default().push(text);}
    }
    for (si,rows) in appended{
        let sheet=&doc.sheets[si];
        let anchor=sheet.rows.last().or(sheet.defaults.as_ref()).map(|r|r.span.end).or_else(||sheet.declaration.as_ref().map(|d|d.span.end)).ok_or("missing row anchor")?;
        let point=byte_at_utf16(source,anchor)?;
        patches.push((point,point,format!("{ending}{}",rows.join(ending))));
    }
    patches.sort_unstable_by_key(|p|(p.0,p.1));
    let mut next=String::with_capacity(source.len());
    let mut position=0;
    for (start,end,text) in patches{
        if start<position{return Err("overlapping edits");}
        next.push_str(&source[position..start]);next.push_str(&text);position=end;
    }
    next.push_str(&source[position..]);
    finish(format_changed(source,&next,layout)?,&doc.workbook)
}

/// Insert one blank row with an independently constructed expected workbook.
pub(crate) fn with_insert_row<T>(source:&str,external:&crate::foreign::DocumentInputs,sheet_index:usize,after:Option<usize>,layout:Layout,finish:impl FnOnce(String,&Workbook<'_>)->Result<T,&'static str>)->Result<T,&'static str>{
    let mut doc=parse_owned_inputs(source,external)?;
    if doc.sheets.is_empty()&&sheet_index==0&&after.is_none(){
        return with_native_row_edits(source,external,&[ScalarEdit{sheet:0,row:0,col:0,replacement:""}],layout,finish);
    }
    let sheet=doc.sheets.get(sheet_index).ok_or("sheet address")?;
    if !sheet.external.is_empty(){return Err("external sheet is read only");}
    let count=sheet.rows.len();
    let index=match after{Some(i) if i<count=>i+1,Some(_)=>return Err("row address"),None=>count};
    let (offset,line)=if index>0{
        let row=&sheet.rows[index-1];(row.span.end,row.line+1)
    }else{
        let declaration=sheet.declaration.as_ref().ok_or("missing insertion anchor")?;
        (declaration.span.end,declaration.line+1)
    };
    let width=doc.workbook.expect_insert_row(sheet_index,index,line)?;
    let ending=if source.contains("\r\n"){"\r\n"}else{"\n"};
    let row=format!("| {} |",vec!["";width].join(" | "));
    let byte=byte_at_utf16(source,offset)?;
    let mut patched=String::with_capacity(source.len()+ending.len()+row.len());
    patched.push_str(&source[..byte]);patched.push_str(ending);patched.push_str(&row);patched.push_str(&source[byte..]);
    let next=format_native(&patched,layout,Some((offset,offset+ending.len()+row.len())))?;
    finish(next,&doc.workbook)
}


impl Document<'_>{
    pub(crate) fn is_native_compact(&self)->bool{
        let lines:Vec<_>=self.source.split('\n').collect();
        for sheet in &self.sheets{
            if sheet.format!=Format::Native || !sheet.external.is_empty(){continue;}
            for location in sheet.rows.iter().chain(sheet.defaults.iter()){
                let Some(raw)=lines.get(location.line-1)else{return false;};
                let line=raw.strip_suffix('\r').unwrap_or(raw);
                let Some(first)=line.find('|')else{return false;};
                let original=&line[..first];
                let prefix=original.trim_matches(ws);
                if !semantic::native_prefix(prefix){continue;}
                let Some(body)=line[first+1..].strip_suffix('|')else{return false;};
                // A valid empty token is still one cell, e.g. "||".
                if prefix.starts_with('@'){
                    if original.strip_suffix(' ')!=Some(prefix){return false;}
                }else if original!=prefix{return false;}
                if body.split('|').any(|cell|cell.trim_matches(ws)!=cell){return false;}
            }
        }
        true
    }
}

#[cfg(test)]
mod compact_fast_path_tests{
    use super::*;
    #[test]
    fn only_already_compact_native_rows_take_fast_path(){
        for source in ["@sheet S\n@header |A|B|\n|😀|2|","@sheet S\r\n|1|2|\r\n// preserve\r\n|3|4|","@sheet S\n[bold]|x|"]{
            let doc=parse_document(source).unwrap();
            assert!(doc.is_native_compact(),"{source}");
            assert_eq!(format_native(source,Layout::Compact,None).unwrap(),source);
        }
        for source in ["@sheet S\n@header|A|B|\n|1|2|","@sheet S\n| 1 | 2 |","@sheet S\n|1|2|\n// preserve\n| 3 |4|"]{
            assert!(!parse_document(source).unwrap().is_native_compact(),"{source}");
        }
        let source="@sheet S\n@header |A|B|\n|😀|2|\n// preserve\n|x|3|";
        assert_eq!(update_scalar(source,0,1,0,"é",Layout::Compact).unwrap(),"@sheet S\n@header |A|B|\n|é|2|\n// preserve\n|x|3|");
        let source="@sheet S\n@header | A | B |\n| 1 | 2 |";
        assert_eq!(update_scalar(source,0,1,0,"9",Layout::Compact).unwrap(),"@sheet S\n@header |A|B|\n|9|2|");
    }
}

impl Document<'_>{
    pub(crate) fn validate_computed(&self,values:&crate::computed::ComputedValues)->Result<(),&'static str>{self.workbook.validate_computed(values)}
    pub(crate) fn project_evaluated(&self,sheet:usize,rules:&[crate::projection::Rule],values:&crate::computed::ComputedValues)->Result<String,&'static str>{
        self.workbook.projection_with_values(sheet,rules,None,Some(values))
    }
}

pub(crate) fn with_save_view<T>(source:&str,external:&crate::foreign::DocumentInputs,index:usize,name:&str,rules:&[crate::projection::Rule],layout:Layout,finish:impl FnOnce(String,&Workbook<'_>)->Result<T,&'static str>)->Result<T,&'static str>{
    let emitted=crate::views::emit_saved_view(name,rules)?;
    let view=crate::views::parse_view(&emitted)?.ok_or("invalid saved view")?;
    let mut doc=parse_owned_inputs(source,external)?;
    let sheet=doc.sheets.get(index).ok_or("sheet address")?;
    if !sheet.external.is_empty(){return Err("external sheet");}
    let ending=if source.contains("\r\n"){"\r\n"}else{"\n"};
    let anchor=sheet.views.last().map(|v|(v.row.span.end,v.row.line)).or_else(||sheet.declaration.as_ref().map(|d|(d.span.end,d.line)));
    let (byte,line,patch)=if let Some((offset,line))=anchor{
        (byte_at_utf16(source,offset)?,line+1,format!("{ending}{emitted}"))
    }else{
        let byte=byte_at_utf16(source,sheet.span.start)?;
        (byte,source[..byte].bytes().filter(|b|*b==b'\n').count()+1,format!("{emitted}{ending}"))
    };
    doc.workbook.expect_save_view(index,view,line)?;
    let mut next=String::with_capacity(source.len()+patch.len());
    next.push_str(&source[..byte]);next.push_str(&patch);next.push_str(&source[byte..]);
    finish(format_changed(source,&next,layout)?,&doc.workbook)
}

pub(crate) fn with_row_modifiers<T>(source:&str,external:&crate::foreign::DocumentInputs,addresses:&[(usize,usize,usize)],op:&str,key:&str,value:&str,layout:Layout,finish:impl FnOnce(String,&Workbook<'_>)->Result<T,&'static str>)->Result<T,&'static str>{
    let mut doc=parse_owned_inputs(source,external)?;
    let mut patches=Vec::new();
    let mut seen=std::collections::BTreeSet::new();
    for &(si,ri,_) in addresses{
        if !seen.insert((si,ri)){return Err("duplicate row target");}
        let row=doc.sheets.get(si).and_then(|s|s.rows.get(ri)).ok_or("row address")?;
        if row.cells.iter().any(|c|c.origin=="default-derived"){return Err("inherited row provenance");}
        let Some(prefix)=doc.workbook.expect_row_modifiers(si,ri,op,key,value)?else{continue;};
        let start=byte_at_utf16(source,row.span.start)?;
        let end=byte_at_utf16(source,row.span.end)?;
        let line=&source[start..end];
        let first=line.find('|').ok_or("missing pipe")?;
        let body=line[first..].trim_end_matches(ws);
        let text=if prefix.is_empty(){body.to_owned()}else{format!("{prefix} {body}")};
        patches.push((start,end,text));
    }
    patches.sort_unstable_by_key(|p|p.0);
    let mut next=String::with_capacity(source.len());
    let mut cursor=0;
    for (start,end,text) in patches{
        next.push_str(&source[cursor..start]);next.push_str(&text);cursor=end;
    }
    next.push_str(&source[cursor..]);
    finish(format_changed(source,&next,layout)?,&doc.workbook)
}

pub(crate) fn with_default_edit<T>(source:&str,external:&crate::foreign::DocumentInputs,index:usize,col:usize,replacement:&str,layout:Layout,finish:impl FnOnce(String,&Workbook<'_>)->Result<T,&'static str>)->Result<T,&'static str>{
    let mut doc=parse_owned_inputs(source,external)?;
    let sheet=doc.sheets.get(index).ok_or("sheet address")?;
    if sheet.format!=Format::Native||!sheet.external.is_empty(){return Err("native default required");}
    let header=sheet.rows.iter().find(|r|r.kind=="header").ok_or("explicit header required")?;
    let sheet_start=byte_at_utf16(source,sheet.span.start)?;
    let sheet_end=byte_at_utf16(source,sheet.span.end)?;
    if source[sheet_start..sheet_end].lines().filter(|l|semantic::native_directive(l.trim_matches(ws)).is_some_and(|(k,_)|k=="defaults")).count()>1{
        return Err("multiple defaults declarations");
    }
    if sheet.defaults.as_ref().is_some_and(|r|r.line<=header.line){return Err("inactive defaults declaration");}
    let insertion=sheet.defaults.is_none().then_some(header.line+1);
    if !doc.workbook.expect_default_edit(index,col,replacement,insertion)?{return finish(source.to_owned(),&doc.workbook);}
    let (start,end,text)=if let Some(row)=&sheet.defaults{
        let row_end=byte_at_utf16(source,row.span.end)?;
        let row_start=byte_at_utf16(source,row.span.start)?;
        if !source[row_start..row_end].trim_end_matches(ws).ends_with('|'){return Err("incomplete defaults row");}
        let cell=row.cells.get(col).ok_or("default source address")?;
        if cell.kind=="omitted"{
            let first=row.cells.iter().position(|c|c.kind=="omitted").ok_or("omitted default")?;
            let point=byte_at_utf16(source,cell.span.start)?;
            let mut tokens=vec!["";col-first+1];tokens[col-first]=replacement;
            (point,point,format!("| {} ",tokens.join(" | ")))
        }else{
            let start=byte_at_utf16(source,cell.span.start)?;
            let end=byte_at_utf16(source,cell.span.end)?;
            let token_end=byte_at_utf16(source,cell.token.end)?;
            let trailing=&source[end..token_end];
            let end=if width(trailing)>1&&trailing.chars().all(ws){end+trailing.char_indices().last().map_or(0,|(i,_)|i)}else{end};
            (start,end,replacement.to_owned())
        }
    }else{
        let point=byte_at_utf16(source,header.span.end)?;
        let ending=if source.contains("\r\n"){"\r\n"}else{"\n"};
        let mut tokens=vec!["";col+1];tokens[col]=replacement;
        (point,point,format!("{ending}@defaults | {} |",tokens.join(" | ")))
    };
    let mut next=String::with_capacity(source.len()+text.len());
    next.push_str(&source[..start]);next.push_str(&text);next.push_str(&source[end..]);
    finish(format_changed(source,&next,layout)?,&doc.workbook)
}

pub(crate) fn with_geometry_edit<T>(source:&str,external:&crate::foreign::DocumentInputs,si:usize,ri:usize,ci:usize,replacement:&str,layout:Layout,finish:impl FnOnce(String,&Workbook<'_>)->Result<T,&'static str>)->Result<T,&'static str>{
    let mut doc=parse_owned_inputs(source,external)?;
    let row=doc.sheets.get(si).and_then(|s|s.rows.get(ri)).ok_or("row address")?;
    let loc=row.cells.get(ci).ok_or("cell address")?;
    if loc.kind=="omitted"||replacement.is_empty()&&loc.default.is_some(){return Err("ambiguous geometry provenance");}
    let start=byte_at_utf16(source,loc.span.start)?;
    let end=byte_at_utf16(source,loc.span.end)?;
    let token_end=byte_at_utf16(source,loc.token.end)?;
    doc.workbook.expect_geometry_edit(si,ri,ci,replacement)?;
    if &source[start..end]==replacement{return finish(source.to_owned(),&doc.workbook);}
    let trailing=&source[end..token_end];
    let end=if width(trailing)>1&&trailing.chars().all(ws){end+trailing.char_indices().last().map_or(0,|(i,_)|i)}else{end};
    let mut next=String::with_capacity(source.len()+replacement.len());
    next.push_str(&source[..start]);next.push_str(replacement);next.push_str(&source[end..]);
    finish(format_changed(source,&next,layout)?,&doc.workbook)
}

pub(crate) fn with_header_command<T>(source:&str,external:&crate::foreign::DocumentInputs,index:usize,columns:&[usize],op:&str,key:&str,value:&str,layout:Layout,finish:impl FnOnce(String,&Workbook<'_>)->Result<T,&'static str>)->Result<T,&'static str>{
    let mut doc=parse_owned_inputs(source,external)?;
    let sheet=doc.sheets.get(index).ok_or("sheet address")?;
    if sheet.format!=Format::Native||!sheet.external.is_empty()||columns.is_empty(){return Err("native sheet required");}
    let has_header=sheet.rows.iter().any(|r|r.kind=="header");
    let insertion=if !has_header{
        if sheet.defaults.is_some(){return Err("header insertion with defaults");}
        let ending=if source.contains("\r\n"){"\r\n"}else{"\n"};
        let (point,line,before)=if let Some(row)=sheet.rows.first(){(row.span.start,row.line,true)}
        else if let Some(decl)=&sheet.declaration{(decl.span.end,decl.line+1,false)}
        else{return Err("missing header anchor");};
        doc.workbook.expect_insert_header(index,line)?;
        Some((byte_at_utf16(source,point)?,ending,before))
    }else{None};
    let mut changes=std::collections::BTreeMap::<usize,Vec<(usize,String)>>::new();
    let mut seen=std::collections::BTreeSet::new();
    for &col in columns{
        if !seen.insert(col){return Err("duplicate column");}
        let (row,token)=doc.workbook.expect_header_command(index,col,op,key,value)?;
        if let Some(token)=token{changes.entry(row).or_default().push((col,token));}
    }
    let mut patches=Vec::new();
    if let Some((point,ending,before))=insertion{
        let text=doc.workbook.header_source(index,0)?;
        patches.push((point,point,if before{format!("{text}{ending}")}else{format!("{ending}{text}")}));
    }else{
        for (row,edits) in changes{
            let loc=&sheet.rows[row];
            let line_start=byte_at_utf16(source,loc.span.start)?;
            let line_end=byte_at_utf16(source,loc.span.end)?;
            if !source[line_start..line_end].trim_end_matches(ws).ends_with('|'){return Err("incomplete header");}
            for (col,text) in edits{
                let cell=loc.cells.get(col).ok_or("column source address")?;
                if cell.kind=="omitted"{return Err("omitted header");}
                let start=byte_at_utf16(source,cell.span.start)?;
                let end=byte_at_utf16(source,cell.span.end)?;
                let token_end=byte_at_utf16(source,cell.token.end)?;
                let trailing=&source[end..token_end];
                let end=if width(trailing)>1&&trailing.chars().all(ws){end+trailing.char_indices().last().map_or(0,|(i,_)|i)}else{end};
                patches.push((start,end,text));
            }
        }
    }
    patches.sort_unstable_by_key(|p|p.0);
    let mut next=String::with_capacity(source.len());
    let mut cursor=0;
    for (start,end,text) in patches{
        next.push_str(&source[cursor..start]);next.push_str(&text);cursor=end;
    }
    next.push_str(&source[cursor..]);
    finish(format_changed(source,&next,layout)?,&doc.workbook)
}

pub(crate) fn with_sheet_layout<T>(source:&str,external:&crate::foreign::DocumentInputs,index:usize,columns:Option<Option<&'static str>>,rows:Option<Option<&'static str>>,layout:Layout,finish:impl FnOnce(String,&Workbook<'_>)->Result<T,&'static str>)->Result<T,&'static str>{
    let mut doc=parse_owned_inputs(source,external)?;
    let sheet=doc.sheets.get(index).ok_or("sheet address")?;
    let Some(mut text)=doc.workbook.expect_sheet_layout(index,columns,rows)?else{return finish(source.to_owned(),&doc.workbook);};
    let (start,end)=if let Some(declaration)=&sheet.declaration{
        (byte_at_utf16(source,declaration.span.start)?,byte_at_utf16(source,declaration.span.end)?)
    }else{
        let point=byte_at_utf16(source,sheet.span.start)?;
        text.push_str(if source.contains("\r\n"){"\r\n"}else{"\n"});
        doc.workbook.expect_declaration_line();
        (point,point)
    };
    let mut next=String::with_capacity(source.len()+text.len());
    next.push_str(&source[..start]);next.push_str(&text);next.push_str(&source[end..]);
    finish(format_changed(source,&next,layout)?,&doc.workbook)
}

pub(crate) fn with_rename<T>(source:&str,external:&crate::foreign::DocumentInputs,sheet_index:usize,name:&str,layout:Layout,finish:impl FnOnce(String,&Workbook<'_>)->Result<T,&'static str>)->Result<T,&'static str>{
    let mut doc=parse_owned_inputs(source,external)?;
    let sheet=doc.sheets.get(sheet_index).ok_or("sheet address")?;
    if !sheet.external.is_empty(){return Err("external sheet");}
    let name=name.trim_matches(ws);
    doc.workbook.expect_rename(sheet_index,name)?;
    if sheet.name==name{return finish(source.to_owned(),&doc.workbook);}
    let (start,end,text)=if let Some(declaration)=&sheet.declaration{
        (byte_at_utf16(source,declaration.name.start)?,byte_at_utf16(source,declaration.name.end)?,name.to_owned())
    }else{
        let point=byte_at_utf16(source,sheet.span.start)?;
        let ending=if source.contains("\r\n"){"\r\n"}else{"\n"};
        doc.workbook.expect_declaration_line();
        (point,point,format!("@sheet {name}{ending}"))
    };
    let mut next=String::with_capacity(source.len()+text.len());
    next.push_str(&source[..start]);next.push_str(&text);next.push_str(&source[end..]);
    finish(format_changed(source,&next,layout)?,&doc.workbook)
}

pub(crate) fn with_insert_column<T>(source:&str,external:&crate::foreign::DocumentInputs,sheet_index:usize,after:Option<usize>,layout:Layout,finish:impl FnOnce(String,&Workbook<'_>)->Result<T,&'static str>)->Result<T,&'static str>{
    let mut doc=parse_owned_inputs(source,external)?;
    let sheet=doc.sheets.get(sheet_index).ok_or("sheet address")?;
    if !sheet.external.is_empty(){return Err("external sheet is read only");}
    let views=doc.workbook.expect_insert_column(sheet_index,after)?;
    let mut patches=Vec::with_capacity(sheet.rows.len()+views.len()+1);
    for row in sheet.rows.iter().chain(sheet.defaults.iter()){
        if row.cells.iter().any(|c|c.origin=="default-derived"){return Err("structural default provenance");}
        let start=byte_at_utf16(source,row.span.start)?;
        let end=byte_at_utf16(source,row.span.end)?;
        let line=&source[start..end];
        let first=line.find('|').ok_or("missing pipe")?;
        let prefix=line[..first].trim_matches(ws);
        let mut tokens:Vec<_>=line[first+1..].trim_end_matches(ws).strip_suffix('|').ok_or("missing closing pipe")?.split('|').map(|s|s.trim_matches(ws)).collect();
        let i=after.map_or(tokens.len(),|i|(i+1).min(tokens.len()));
        tokens.insert(i,"");
        let text=format!("{}| {} |",if prefix.is_empty(){String::new()}else{format!("{prefix} ")},tokens.join(" | "));
        patches.push((start,end,text));
    }
    for (index,text) in views{
        let row=&sheet.views.get(index).ok_or("view source address")?.row;
        patches.push((byte_at_utf16(source,row.span.start)?,byte_at_utf16(source,row.span.end)?,text));
    }
    patches.sort_unstable_by_key(|p|p.0);
    let mut next=String::with_capacity(source.len()+patches.len()*3);
    let mut cursor=0;
    for (start,end,text) in patches{
        next.push_str(&source[cursor..start]);next.push_str(&text);cursor=end;
    }
    next.push_str(&source[cursor..]);
    let formatted=format_native(&next,layout,Some(changed_utf16_range(source,&next)))?;
    finish(formatted,&doc.workbook)
}

impl Document<'_>{
    pub(crate) fn independent_sheet_name(&self)->Option<&str>{
        if self.sheets.len()!=1||self.sheets[0].declaration.is_none(){return None;}
        self.workbook.independent_sheet_name()
    }
}

pub(crate) fn with_append_sheet<T>(source:&str,external:&crate::foreign::DocumentInputs,_layout:Layout,finish:impl FnOnce(String,&Workbook<'_>)->Result<T,&'static str>)->Result<T,&'static str>{
    let mut doc=parse_owned_inputs(source,external)?;
    if doc.sheets.is_empty(){doc.workbook.materialize_empty_sheet(external.policy.anonymous_name());}
    let name=doc.workbook.next_sheet_name();
    doc.workbook.expect_append_sheet(&name)?;
    let ending=if source.contains("\r\n"){"\r\n"}else{"\n"};
    let mut next=source.to_owned();
    if doc.sheets.is_empty(){
        next.insert_str(0,&format!("@sheet {}{ending}",external.policy.anonymous_name()));
        if source.is_empty(){next.push_str(ending);next.push_str("@sheet ");next.push_str(&name);return finish(next,&doc.workbook);}
    }else if let Some(sheet)=doc.sheets.first().filter(|s|s.declaration.is_none()){
        let point=byte_at_utf16(source,sheet.span.start)?;
        next.insert_str(point,&format!("@sheet {}{ending}",sheet.name));
        doc.workbook.expect_declaration_line();
    }
    if !source.ends_with(ending){next.push_str(ending);}
    next.push_str(ending);next.push_str("@sheet ");next.push_str(&name);
    // Only declarations and separators were added; preserve existing table bytes.
    finish(next,&doc.workbook)
}

pub(crate) fn with_remove_sheet<T>(source:&str,external:&crate::foreign::DocumentInputs,index:usize,_layout:Layout,finish:impl FnOnce(String,&Workbook<'_>)->Result<T,&'static str>)->Result<T,&'static str>{
    let mut doc=parse_owned_inputs(source,external)?;
    let sheet=doc.sheets.get(index).ok_or("sheet address")?;
    let mut start=byte_at_utf16(source,sheet.span.start)?;
    let mut end=byte_at_utf16(source,sheet.span.end)?;
    // Consume separators belonging to the deleted sheet, but keep a line
    // boundary when surviving source follows it. Never join two lines.
    let ending_at=|at:usize|if source[at..].starts_with("\r\n"){2}else if source[at..].starts_with('\n'){1}else{0};
    end+=ending_at(end);
    end+=ending_at(end);
    let aliases:String=source[start..end].split_inclusive('\n')
        .filter(|line|semantic::alias_declaration(line.trim_matches(ws)).is_some()).collect();
    if end==source.len()&&aliases.is_empty(){
        while source[..start].ends_with('\n'){
            start-=1;
            if source[..start].ends_with('\r'){start-=1;}
        }
    }
    doc.workbook.expect_remove_sheet(index)?;
    let mut next=String::with_capacity(source.len()-(end-start));
    next.push_str(&source[..start]);
    next.push_str(&aliases);
    next.push_str(&source[end..]);
    // No surviving table was edited.
    finish(next,&doc.workbook)
}

impl Document<'_>{
    pub fn render_static_body(&self,computed:Option<&crate::computed::ComputedValues>)->Result<String,&'static str>{
        self.workbook.render_static_body(computed)
    }
    pub fn render_body(&self,computed:Option<&crate::computed::ComputedValues>,interactive:bool,hosted:bool)->Result<String,&'static str>{
        self.workbook.render_body(computed,interactive,hosted)
    }
    pub(crate) fn formula_index<'b>(&self,count:usize,row_at:impl Fn(usize)->&'b semantic::Row<'b>)->crate::formula::SheetIndex{
        self.workbook.formula_index(0,count,row_at)
    }
    pub(crate) fn render_row_count(&self)->usize{self.workbook.render_row_count(0)}
    pub(crate) fn render_row(&self,row:usize)->&semantic::Row<'_>{self.workbook.render_row(0,row)}
    pub(crate) fn render_partition<'b>(&'b self,sheet:usize,count:usize,row_at:impl Fn(usize)->&'b semantic::Row<'b>,computed:Option<&crate::computed::ComputedValues>,interactive:bool,hosted:bool,tabs:&mut String,sections:&mut String)->Result<(),&'static str>{
        self.workbook.render_sheet(0,sheet,count,row_at,computed,interactive,hosted,tabs,sections)
    }
}

/// Return the changed range in the same UTF-16 coordinates as the source map.
/// The old implementation allocated two entire UTF-16 copies of the document.
/// Compare the code units in place, including the individual halves of surrogate pairs.
fn changed_utf16_range(previous:&str,next:&str)->(usize,usize){
    if previous.is_ascii() && next.is_ascii(){
        let old=previous.as_bytes();
        let new=next.as_bytes();
        let prefix=old.iter().zip(new).take_while(|(a,b)|a==b).count();
        let suffix=old[prefix..].iter().rev().zip(new[prefix..].iter().rev()).take_while(|(a,b)|a==b).count();
        return (prefix,new.len()-suffix);
    }
    fn reversed_units(text:&str)->impl Iterator<Item=u16>+'_{
        text.chars().rev().flat_map(|ch|{
            let mut units=[0u16;2];
            let len=ch.encode_utf16(&mut units).len();
            units.into_iter().take(len).rev()
        })
    }
    let old_len=previous.encode_utf16().count();
    let new_len=next.encode_utf16().count();
    let prefix=previous.encode_utf16().zip(next.encode_utf16()).take_while(|(a,b)|a==b).count();
    let remaining=old_len.min(new_len)-prefix;
    let suffix=reversed_units(previous).zip(reversed_units(next)).take(remaining).take_while(|(a,b)|a==b).count();
    (prefix,new_len-suffix)
}

fn format_changed(previous:&str,next:&str,layout:Layout)->Result<String,&'static str>{
    if previous==next{return Ok(next.to_owned());}
    format_native(next,layout,Some(changed_utf16_range(previous,next)))
}

#[cfg(test)]
mod changed_range_tests{
    use super::*;
    #[test]
    fn streaming_diff_matches_utf16_reference(){
        let samples=["","a","aa","aaa","a\r\nb","a\nb","é","e\u{301}","😀","😁","𐀀","𐐀","x😀y","x😁y","😀x😀","aé😀\r\nz","aé😁\r\nz"];
        for previous in samples{
            for next in samples{
                let old:Vec<_>=previous.encode_utf16().collect();
                let new:Vec<_>=next.encode_utf16().collect();
                let prefix=old.iter().zip(&new).take_while(|(a,b)|a==b).count();
                let suffix=old[prefix..].iter().rev().zip(new[prefix..].iter().rev()).take_while(|(a,b)|a==b).count();
                assert_eq!(changed_utf16_range(previous,next),(prefix,new.len()-suffix),"{previous:?} -> {next:?}");
            }
        }
    }
}

pub(crate) struct DocumentOwner {
    pub source:String,
    pub inputs:std::sync::Arc<crate::foreign::DocumentInputs>,
}

self_cell::self_cell!(
    pub(crate) struct OwnedDocument {
        owner: DocumentOwner,
        #[covariant]
        dependent: Document,
    }
);

impl OwnedDocument {
    pub(crate) fn parse(source:String)->Result<Self,&'static str>{
        Self::parse_external(source,Vec::new())
    }
    pub(crate) fn parse_external(source:String,external:Vec<crate::foreign::OwnedExternalInput>)->Result<Self,&'static str>{
        Self::parse_shared_inputs(source,std::sync::Arc::new(crate::foreign::DocumentInputs{external,policy:Default::default()}))
    }
    pub(crate) fn parse_shared_inputs(source:String,inputs:std::sync::Arc<crate::foreign::DocumentInputs>)->Result<Self,&'static str>{
        Self::try_new(DocumentOwner{source,inputs},|owner|parse_owned_inputs(&owner.source,&owner.inputs))
    }
}
