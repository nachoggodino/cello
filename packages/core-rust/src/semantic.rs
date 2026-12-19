//! Canonical workbook semantics, source syntax, diagnostics and native projections.
use std::fmt::Write as _;
use std::borrow::Cow;
use unicode_normalization::UnicodeNormalization;

pub(crate) fn identity(name:&str)->String{ name.nfc().collect() }
use crate::foreign::{Format, ExternalInput, ExternalFailure, fields, external_path, external_text};

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Modifier {
    pub(crate) raw: String,
    pub(crate) key: String,
    pub(crate) value: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq)]
struct Header<'a> {
    name: Cow<'a, str>,
    modifiers: Vec<Modifier>,
    default: Option<&'a str>,
}

#[derive(Debug, PartialEq)]
enum Value<'a> {
    Text(Cow<'a, str>),
    Number(f64),
    Boolean(bool),
    Null,
}

#[derive(Debug, PartialEq)]
struct Cell<'a> {
    raw: Cow<'a, str>,
    kind: &'static str,
    inferred: &'static str,
    value: Value<'a>,
    modifiers: Vec<Modifier>,
    formula: Option<&'a str>,
    formula_headers: Vec<Cow<'a, str>>,
    colspan: usize,
    rowspan: usize,
}

#[derive(Debug, PartialEq)]
pub(crate) struct Row<'a> {
    line: usize,
    header: bool,
    modifiers: Vec<Modifier>,
    cells: Vec<Cell<'a>>,
}

#[derive(Debug, PartialEq)]
struct Sheet<'a> {
    name: &'a str,
    rows: Vec<Row<'a>>,
    columns: Vec<Header<'a>>,
    layout_columns: Option<&'static str>,
    layout_rows: Option<&'static str>,
    views: Vec<crate::views::View<'a>>,
    format: Format,
    external: bool,
}

#[derive(Debug, PartialEq)]
pub struct Workbook<'a> {
    sheets: Vec<Sheet<'a>>,
    aliases: Vec<Alias<'a>>,
    diagnostics: Vec<Diagnostic<'a>>,
}

#[derive(Debug, PartialEq)]
struct Alias<'a> {
    namespace: &'a str,
    name: &'a str,
    modifiers: Vec<Modifier>,
}

#[derive(Debug, PartialEq)]
struct Diagnostic<'a> {
    code: &'static str,
    message: String,
    location: DiagnosticLocation<'a>,
}

#[derive(Debug, PartialEq)]
enum DiagnosticLocation<'a> {
    Syntax { sheet: &'a str, line: usize, prefix: Option<&'a str> },
    FormulaModifier { sheet: &'a str, line: usize, modifier: String },
    Declaration { line: usize, namespace: Option<&'a str> },
    Identity { sheet: Option<&'a str>, line: Option<usize> },
    View { sheet: &'a str, line: usize },
    ForeignRow { sheet: &'a str, line: usize },
    Json { sheet: &'a str, dependency: Option<(&'a str,usize)>, position: Option<(usize,usize)> },
    External { sheet: &'a str,line:usize,path:&'a str },
}

type Anchor = Option<(usize, usize)>;

pub(crate) fn ws(ch: char) -> bool {
    matches!(ch, '\u{0009}'..='\u{000D}' | '\u{0020}' | '\u{00A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}')
}

fn trim(s: &str) -> &str {
    s.trim_matches(ws)
}

fn modifier(raw: &str) -> Modifier {
    if let Some(value) = raw.strip_prefix("#bg:") {
        let mut parts = value.split(':').map(trim);
        return Modifier {
            raw: raw.into(),
            key: "bgfg".into(),
            value: Some(format!("{}:{}", parts.next().unwrap_or(""), parts.next().unwrap_or(""))),
        };
    }
    let (key, value) = match raw.split_once(':') {
        Some((key, value)) => (key, Some(trim(value).to_owned())),
        None => (raw, None),
    };
    Modifier { raw: raw.into(), key: trim(key).to_lowercase(), value }
}

fn cell_modifier(m: &Modifier) -> bool {
    let k = m.key.as_str();
    matches!(k, "bold" | "italic" | "strike" | "hidden" | "%" | "€" | "$" | "£" | "tone" | "bg" | "bgfg" | "color")
        || k.starts_with('#')
        || k.strip_suffix('d').is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
        || crate::render::named_color(k)
}

fn transform_modifiers(current:&[Modifier],op:&str,key:&str,value:&str,sheet_rows:Option<&str>)->Result<Vec<Modifier>,&'static str>{
    if value.contains(['|','\n','\r'])||key.contains(['[',']','|','\n','\r']){return Err("invalid modifier");}
    let mut next=current.to_vec();
    match op{
        "replace"=>{
            let (base,mods)=trailing(value,false);
            if !base.is_empty(){return Err("invalid modifier source");}
            next=mods;
        },
        "toggle" if matches!(key,"bold"|"italic"|"strike")=>{
            if next.iter().any(|m|m.key==key){next.retain(|m|m.key!=key);}
            else{next.push(modifier(key));}
        },
        "set" if matches!(key,"bg"|"color"|"tone"|"height")=>{
            if value.contains(['[',']'])||trim(value)!=value{return Err("invalid modifier value");}
            let remove=matches!(key,"height"|"color"|"bg")&&value.is_empty()||key=="tone"&&next.iter().any(|m|m.key==key&&m.value.as_deref()==Some(value));
            next.retain(|m|m.key!=key);
            if !remove{next.push(modifier(&format!("{key}:{value}")));}
        },
        "wrap"=>{
            let default=sheet_rows.unwrap_or("wrap");
            let current=next.iter().rev().find_map(|m|match m.key.as_str(){"wrap"=>Some("wrap"),"ellipsis"=>Some("ellipsis"),_=>None}).unwrap_or(default);
            let mode=if current=="wrap"{"ellipsis"}else{"wrap"};
            next.retain(|m|!matches!(m.key.as_str(),"wrap"|"ellipsis"));
            if mode!=default{next.push(modifier(mode));}
        },
        _=>return Err("unsupported modifier operation")
    }
    Ok(next)
}

pub(crate) fn trailing(mut s: &str, formula: bool) -> (&str, Vec<Modifier>) {
    s = s.trim_end_matches(ws);
    let mut modifiers = Vec::new();
    while s.ends_with(']') {
        let Some(open) = s.rfind('[') else { break; };
        let raw = &s[open + 1..s.len() - 1];
        if raw.contains(['[', ']']) { break; }
        let m = modifier(raw);
        if formula && !cell_modifier(&m) { break; }
        modifiers.push(m);
        s = s[..open].trim_end_matches(ws);
    }
    modifiers.reverse();
    (trim(s), modifiers)
}

fn value(raw: &str) -> Result<(&'static str, Value<'_>), &'static str> {
    if raw.is_empty() { return Ok(("empty", Value::Null)); }
    if raw.len() >= 2 && raw.starts_with('"') && raw.ends_with('"') {
        return Ok(("text", Value::Text(Cow::Borrowed(&raw[1..raw.len() - 1]))));
    }
    if raw == "TRUE" { return Ok(("boolean", Value::Boolean(true))); }
    if raw == "FALSE" { return Ok(("boolean", Value::Boolean(false))); }
    let b = raw.as_bytes();
    if b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, b)| i == 4 || i == 7 || b.is_ascii_digit()) {
        return Ok(("date", Value::Text(Cow::Borrowed(raw))));
    }
    if let Some(n)=finite_number(raw){return Ok(("number",Value::Number(n)));}
    Ok(("text", Value::Text(Cow::Borrowed(raw))))
}

/// Shared ECMAScript finite numeric grammar for values and view operands.
pub(crate) fn finite_number(raw:&str)->Option<f64>{
    if raw.is_empty(){return None;}
    // Common CSV and native scalar: parse small decimal integers directly.
    // The bound guarantees exact integer conversion and correctly rounded division.
    let bytes=raw.as_bytes();
    if bytes.len()<=15 {
        let (negative,digits)=if bytes.first()==Some(&b'-'){(true,&bytes[1..])}else{(false,bytes)};
        let mut n=0u64;let mut scale=1u64;let mut point=false;let mut count=0;
        for &b in digits {
            if b.is_ascii_digit(){n=n*10+u64::from(b-b'0');count+=1;if point{scale*=10;}}
            else if b==b'.'&&!point{point=true;}
            else{count=0;break;}
        }
        if count>0{let value=n as f64/scale as f64;return Some(if negative{-value}else{value});}
    }
    if let Some(radix)=match raw.as_bytes().get(..2){
        Some(b"0x"|b"0X")=>Some(16),
        Some(b"0o"|b"0O")=>Some(8),
        Some(b"0b"|b"0B")=>Some(2),
        _=>None,
    }{return radix_number(&raw[2..],radix);}
    raw.parse::<f64>().ok().filter(|n|n.is_finite())
}

fn literal<'a>(raw: &'a str, base: &'a str, modifiers: Vec<Modifier>, header: bool) -> Result<Cell<'a>, &'static str> {
    let (inferred, value) = if header { ("text", Value::Text(Cow::Borrowed(base))) } else { value(base)? };
    Ok(Cell { raw: Cow::Borrowed(raw), kind: if inferred == "empty" { "empty" } else { "value" }, inferred, value, modifiers, formula: None, formula_headers: vec![], colspan: 1, rowspan: 1 })
}

fn cell<'a>(raw: &'a str, headers: &[Header<'a>]) -> Result<Cell<'a>, &'static str> {
    if raw.starts_with('=') {
        let (base, modifiers) = trailing(raw, true);
        Ok(Cell { raw: Cow::Borrowed(raw), kind: "formula", inferred: "text", value: Value::Text(Cow::Borrowed(base)), modifiers, formula: Some(base), formula_headers: headers.iter().map(|h| h.name.clone()).collect(), colspan: 1, rowspan: 1 })
    } else {
        let (base, modifiers) = trailing(raw, false);
        literal(raw, base, modifiers, false)
    }
}

fn merge(raw: &str) -> Cell<'_> {
    Cell { raw: Cow::Borrowed(raw), kind: if raw == "<" { "merge-left" } else { "merge-up" }, inferred: "empty", value: Value::Null, modifiers: vec![], formula: None, formula_headers: vec![], colspan: 0, rowspan: 0 }
}

/// One merge-geometry algorithm for parsed rows and structural edits.
fn row_geometry<'a>(rows:&mut [Row<'a>],cells:&mut [Cell<'a>],previous:&[Anchor])->Vec<Anchor>{
    let ri=rows.len();
    let mut current:Vec<Anchor>=Vec::with_capacity(cells.len());
    for col in 0..cells.len(){
        let kind=cells[col].kind;
        let anchor=match kind{
            "merge-left"=>current.last().copied().flatten(),
            "merge-up"=>previous.get(col).copied().flatten(),
            _=>{current.push(Some((ri,col)));continue;}
        };
        if let Some((r,c))=anchor{
            let target=if r==ri{&mut cells[c]}else{&mut rows[r].cells[c]};
            if kind=="merge-left"{target.colspan=target.colspan.max(col-c+1);}
            else{target.rowspan=ri-r+1;}
        }
        current.push(anchor);
    }
    current
}

fn rebuild_geometry(rows:&mut [Row<'_>]){
    for r in rows.iter_mut(){
        for c in &mut r.cells{
            let span=usize::from(!c.kind.starts_with("merge-"));
            c.colspan=span;c.rowspan=span;
        }
    }
    let mut previous=Vec::new();
    for ri in 0..rows.len(){
        let (before,after)=rows.split_at_mut(ri);
        let row=&mut after[0];
        if row.header{previous.clear();continue;}
        previous=row_geometry(before,&mut row.cells,&previous);
    }
}

fn new_sheet(name: &str) -> Sheet<'_> {
    Sheet { name, rows: vec![], columns: vec![], layout_columns: None, layout_rows: None, views: Vec::new(), format: Format::Native, external: false }
}

fn update_columns<'a>(sheet: &mut Sheet<'a>, headers: &[Header<'a>]) {
    if sheet.columns.len() < headers.len() { sheet.columns.resize(headers.len(), Header::default()); }
    for (index, header) in headers.iter().enumerate() { sheet.columns[index] = header.clone(); }
}

pub(crate) fn tokens(body:&str)->Vec<&str>{
    let mut parts=body.split('|').map(trim).peekable();
    if parts.peek()==Some(&""){parts.next();}
    let mut tokens:Vec<_>=parts.collect();
    if tokens.last()==Some(&""){tokens.pop();}
    tokens
}

pub(crate) fn native_directive(line:&str)->Option<(&'static str,&str)>{
    for (marker,kind) in [("@header","header"),("@defaults","defaults")]{
        if let Some(tail)=line.strip_prefix(marker){
            if tail.is_empty()||tail.starts_with(ws){return Some((kind,trim(tail)));}
        }
    }
    None
}

/// Parses well-formed native sheets with headers, defaults, values, modifiers,
/// formulas and merge markers. Rejects unsupported constructs instead of recovering.
pub(crate) fn declaration(line: &str) -> Option<&str> {
    let tail = line.strip_prefix("@sheet")?;
    if !tail.starts_with(ws) { return None; }
    let body = trim(tail);
    if body.is_empty() { return None; }
    Some(body)
}

pub(crate) fn alias_declaration(line: &str) -> Option<(&str, &str)> {
    for namespace in ["tone", "width", "height"] {
        if let Some(tail) = line.strip_prefix('@').and_then(|line| line.strip_prefix(namespace)) {
            if tail.starts_with(ws) && !trim(tail).is_empty() {
                return Some((namespace, trim(tail)));
            }
        }
    }
    None
}

pub(crate) fn native_prefix(prefix: &str) -> bool {
    prefix == "@header" || prefix == "@defaults" || trailing(prefix, false).0.is_empty()
}

pub fn parse(source: &str) -> Result<Workbook<'_>, &'static str> {
    parse_with_external(source, &[])
}

fn sheet_format_from_modifiers(modifiers:&[Modifier])->Result<Format,&'static str>{
    let selected=modifiers.iter().find(|modifier|{
        if modifier.value.is_some(){
            matches!(modifier.key.as_str(),"csv"|"tsv"|"excel"|"json")||modifier.raw.contains(":noheader")
        }else{
            let raw=modifier.raw.to_lowercase();
            matches!(raw.as_str(),"markdown"|"json"|"csv"|"tsv"|"excel"|"\\t")||raw.encode_utf16().count()==1
        }
    });
    match selected{
        Some(modifier)=>Format::from_modifier(&modifier.raw).ok_or("unsupported sheet format"),
        None=>Ok(Format::Native),
    }
}
pub(crate) fn sheet_declaration(body: &str) -> Result<(&str,Format), &'static str> {
    let (name,modifiers)=trailing(body,false);
    Ok((name,sheet_format_from_modifiers(&modifiers)?))
}

fn header_cell<'a>(h: &Header<'a>) -> Result<Cell<'a>, &'static str> {
    Ok(Cell { raw: h.name.clone(), kind: "value", inferred: "text", value: Value::Text(h.name.clone()), modifiers: h.modifiers.clone(), formula: None, formula_headers: vec![], colspan: 1, rowspan: 1 })
}

fn foreign_cell(raw: Cow<'_, str>) -> Result<Cell<'_>, &'static str> {
    match raw {
        Cow::Borrowed(raw) => literal(raw, raw, vec![], false),
        Cow::Owned(raw) => {
            let (inferred, value) = value(&raw)?;
            let owned = match value {
                Value::Text(text) => Value::Text(Cow::Owned(text.into_owned())),
                Value::Number(n) => Value::Number(n),
                Value::Boolean(b) => Value::Boolean(b),
                Value::Null => Value::Null,
            };
            Ok(Cell { raw: Cow::Owned(raw), kind: if inferred == "empty" { "empty" } else { "value" }, inferred, value: owned, modifiers: vec![], formula: None, formula_headers: vec![], colspan: 1, rowspan: 1 })
        }
    }
}

fn append_foreign<'a>(sheet: &mut Sheet<'a>, headers: &mut Vec<Header<'a>>, _line: &str, values: Vec<Cow<'a, str>>, line_number: usize) -> Result<(), &'static str> {
    let header = !sheet.format.no_header() && sheet.rows.is_empty();
    let cells = if header {
        *headers = values.into_iter().map(|name| Header { name, modifiers: Vec::new(), default: None }).collect();
        update_columns(sheet, headers);
        headers.iter().map(header_cell).collect::<Result<Vec<_>, _>>()?
    } else {
        let cells = values.into_iter().map(foreign_cell).collect::<Result<Vec<_>, _>>()?;
        if sheet.columns.len() < cells.len() {
            for col in sheet.columns.len()..cells.len() { sheet.columns.push(headers.get(col).cloned().unwrap_or_default()); }
        }
        cells
    };
    sheet.rows.push(Row { line: line_number, header, modifiers: vec![], cells });
    Ok(())
}

struct JsonError {
    message:String,
    position:Option<(usize,usize)>,
}
impl From<&'static str> for JsonError{
    fn from(message:&'static str)->Self{Self{message:message.into(),position:None}}
}
#[derive(Debug,PartialEq,Eq)]
pub(crate) struct ParsePolicy{
    pub anonymous_name:Option<String>,
    pub max_rows:usize,
    pub max_columns:usize,
    pub max_cells:usize,
}
pub(crate) static DEFAULT_POLICY:ParsePolicy=ParsePolicy{
    anonymous_name:None,max_rows:100_000,max_columns:1024,max_cells:1_000_000,
};
impl Default for ParsePolicy{
    fn default()->Self{Self{anonymous_name:None,..DEFAULT_POLICY}}
}
impl ParsePolicy{
    pub(crate) fn anonymous_name(&self)->&str{self.anonymous_name.as_deref().unwrap_or("Sheet1")}
    fn table_limits(&self,rows:usize,columns:usize,cells:usize)->Result<(),String>{
        for (value,limit,unit) in [(rows,self.max_rows,"row"),(columns,self.max_columns,"column"),(cells,self.max_cells,"cell")]{
            if value>limit{return Err(format!("Foreign table exceeds the {limit}-{unit} limit."));}
        }
        Ok(())
    }
}
impl From<String> for JsonError{
    fn from(message:String)->Self{Self{message,position:None}}
}

fn json_cell<'a>(input:&serde_json::Value)->Result<Cell<'a>,&'static str>{
    let (inferred, value, raw) = match input {
        serde_json::Value::Null => ("empty", Value::Null, String::new()),
        serde_json::Value::Bool(b) => ("boolean", Value::Boolean(*b), b.to_string()),
        serde_json::Value::Number(n) => {
            let n = n.as_f64().filter(|n| n.is_finite()).ok_or("unsupported JSON number")?;
            let raw = ryu_js::Buffer::new().format(n).to_owned();
            ("number", Value::Number(n), raw)
        }
        serde_json::Value::String(text) => ("text", Value::Text(Cow::Owned(text.clone())), text.clone()),
        _ => return Err("JSON scalar required"),
    };
    Ok(Cell { raw: Cow::Owned(raw), kind: if inferred == "empty" { "empty" } else { "value" }, inferred, value, modifiers: vec![], formula: None, formula_headers: vec![], colspan: 1, rowspan: 1 })
}

// JSON number grammar, independent of representability as a finite f64.
fn json_number_token(raw:&str)->bool{
    let bytes=raw.as_bytes();
    let mut i=usize::from(bytes.first()==Some(&b'-'));
    match bytes.get(i){
        Some(b'0')=>i+=1,
        Some(b'1'..=b'9')=>{
            i+=1;
            while bytes.get(i).is_some_and(u8::is_ascii_digit){i+=1;}
        },
        _=>return false,
    }
    if bytes.get(i)==Some(&b'.'){
        i+=1;
        let start=i;
        while bytes.get(i).is_some_and(u8::is_ascii_digit){i+=1;}
        if i==start{return false;}
    }
    if matches!(bytes.get(i),Some(b'e'|b'E')){
        i+=1;
        if matches!(bytes.get(i),Some(b'+'|b'-')){i+=1;}
        let start=i;
        while bytes.get(i).is_some_and(u8::is_ascii_digit){i+=1;}
        if i==start{return false;}
    }
    i==bytes.len()
}

fn append_json<'a>(sheet: &mut Sheet<'a>, raw: &str,policy:&ParsePolicy) -> Result<(), JsonError> {
    if raw.is_empty() { return Ok(()); }
    let parsed: serde_json::Value = serde_json::from_str(raw).map_err(|error|{
        let line=error.line();
        let column=raw.split('\n').nth(line.saturating_sub(1)).map(|text|{
            let mut end=error.column().saturating_sub(1).min(text.len());
            while !text.is_char_boundary(end){end-=1;}
            text[..end].encode_utf16().count()+1
        }).unwrap_or(1);
        JsonError{message:error.to_string(),position:Some((line,column))}
    })?;
    let records = parsed.as_array().ok_or("JSON sheet expects an array of flat objects.")?;
    if records.first().is_some_and(|value|match value{
        serde_json::Value::Bool(b)=>*b,
        serde_json::Value::Number(n)=>n.as_f64().is_some_and(|n|n!=0.0),
        serde_json::Value::String(s)=>!s.is_empty(),
        _=>false,
    }){return Err("JSON sheet expects an array of flat objects.".into());}
    if records.iter().any(|record| record.as_object().is_none_or(|obj| obj.values().any(|v| v.is_array() || v.is_object()))) {
        return Err("JSON sheet expects an array of flat objects with scalar values.".into());
    }
    let mut keys: Vec<String> = records.first().and_then(|r| r.as_object()).map_or_else(Vec::new, |r| r.keys().cloned().collect());
    // ECMAScript Object.keys emits array-index keys first, in numeric order.
    let index = |s: &str| s.parse::<u32>().ok().filter(|n| *n != u32::MAX && n.to_string() == s);
    keys.sort_by_key(|s| index(s).unwrap_or(u32::MAX));
    let rows = records.len() + usize::from(!keys.is_empty());
    policy.table_limits(rows,keys.len(),rows.saturating_mul(keys.len()))?;
    let headers: Vec<_> = keys.iter().map(|name| Header { name: Cow::Owned(name.clone()), modifiers: vec![], default: None }).collect();
    if !headers.is_empty() {
        update_columns(sheet, &headers);
        let cells = headers.iter().map(header_cell).collect::<Result<Vec<_>, _>>()?;
        sheet.rows.push(Row { line: 0, header: true, modifiers: vec![], cells });
    }
    for record in records {
        let obj = record.as_object().ok_or("JSON record")?;
        let mut cells = Vec::with_capacity(keys.len());
        for key in &keys {
            cells.push(json_cell(obj.get(key).unwrap_or(&serde_json::Value::Null))?);
        }
        sheet.rows.push(Row { line: 0, header: false, modifiers: vec![], cells });
    }
    Ok(())
}

pub fn parse_with_external<'a>(source: &'a str, external: &[ExternalInput<'a>]) -> Result<Workbook<'a>, &'static str> {
    parse_with_resolutions(source,external,&[])
}
pub(crate) fn parse_with_resolutions<'a>(source:&'a str,external:&[ExternalInput<'a>],failures:&[ExternalFailure<'a>])->Result<Workbook<'a>,&'static str>{
    parse_impl(source,external,failures,None,&DEFAULT_POLICY)
}

pub(crate) fn parse_with_policy<'a>(source:&'a str,external:&[ExternalInput<'a>],failures:&[ExternalFailure<'a>],policy:&'a ParsePolicy)->Result<Workbook<'a>,&'static str>{
    parse_impl(source,external,failures,None,policy)
}

/// Discover only declarations accepted by the canonical parser. This dry run
/// never reads files; it rejects invalid declarations before host I/O.
pub(crate) fn external_requests(source:&str)->Result<String,&'static str>{
    serde_json::to_string(&external_request_paths(source)?).map_err(|_|"external request encoding")
}

pub(crate) fn external_request_paths(source:&str)->Result<Vec<&str>,&'static str>{
    let mut requests=Vec::new();
    parse_impl(source,&[],&[],Some(&mut requests),&DEFAULT_POLICY)?;
    let mut seen=std::collections::BTreeSet::new();
    requests.retain(|path|seen.insert(*path));
    if requests.len()>1024{return Err("external source count limit");}
    Ok(requests)
}

fn unclosed_quote(sheet:&str,line:usize)->Diagnostic<'_>{
    Diagnostic{code:"foreign-format-error",message:"Unclosed quoted field. Multiline delimited fields are unsupported.".into(),location:DiagnosticLocation::ForeignRow{sheet,line}}
}

fn external_error<'a>(sheet:&'a str,line:usize,path:&'a str,message:&str)->Diagnostic<'a>{
    Diagnostic{code:"external-source-error",message:format!("Failed to load external sheet source \"{path}\": {message}"),location:DiagnosticLocation::External{sheet,line,path}}
}

fn parse_impl<'a>(source:&'a str,external:&[ExternalInput<'a>],failures:&[ExternalFailure<'a>],mut requests:Option<&mut Vec<&'a str>>,policy:&'a ParsePolicy)->Result<Workbook<'a>,&'static str>{
    let mut book = Workbook { sheets: Vec::new(), aliases: Vec::new(), diagnostics: Vec::new() };
    let mut headers: Vec<Header<'_>> = Vec::new();
    let mut previous: Vec<Anchor> = Vec::new();
    let mut json_buffers: Vec<(Vec<&'a str>,Option<(&'a str,usize)>)> = Vec::new();
    let mut sheet_lines = Vec::new();
    let mut alias_lines = Vec::new();
    let mut accepted_external=false;
    for (line_index, raw_line) in source.split('\n').enumerate() {
        let line = trim(raw_line);
        if line.starts_with("//") { continue; }
        if line.is_empty() { previous.clear(); continue; }
        if let Some(body) = declaration(line) {
            let (name, modifiers) = trailing(body, false);
            if name.is_empty(){
                book.diagnostics.push(Diagnostic{code:"invalid-sheet-declaration",message:"Invalid @sheet declaration.".into(),location:DiagnosticLocation::Declaration{line:line_index+1,namespace:None}});
                continue;
            }
            let mut sheet = new_sheet(name);
            sheet.format = sheet_format_from_modifiers(&modifiers)?;
            for modifier in modifiers {
                match (modifier.key.as_str(), modifier.value.as_deref()) {
                    ("columns", Some("fit")) => sheet.layout_columns = Some("fit"),
                    ("columns", Some("normal")) => sheet.layout_columns = Some("normal"),
                    ("rows", Some("wrap")) => sheet.layout_rows = Some("wrap"),
                    ("rows", Some("ellipsis")) => sheet.layout_rows = Some("ellipsis"),
                    _ => {}, // Unknown or invalid layout modifiers have no semantic effect.
                }
            }
            book.sheets.push(sheet);
            sheet_lines.push(Some(line_index + 1));
            json_buffers.push((Vec::new(),None));
            accepted_external=false;
            headers.clear();
            previous.clear();
            continue;
        }
        if let Some((namespace, body)) = alias_declaration(line) {
            let (name, modifiers) = trailing(body, false);
            if name.is_empty() || modifiers.is_empty() {
                book.diagnostics.push(Diagnostic{code:"invalid-alias-declaration",message:format!("Invalid @{namespace} alias declaration."),location:DiagnosticLocation::Declaration{line:line_index+1,namespace:Some(namespace)}});
                continue;
            }
            book.aliases.push(Alias { namespace, name, modifiers });
            alias_lines.push(line_index + 1);
            continue;
        }
        if book.sheets.is_empty() { book.sheets.push(new_sheet(policy.anonymous_name())); sheet_lines.push(None); json_buffers.push((Vec::new(),None)); }
        let sheet = book.sheets.last_mut().unwrap();
        if let Some(path) = external_path(line) {
            // A rejected arrow still marks this source region read-only,
            // but does not prevent subsequent independent declarations.
            sheet.external=true;
            let number=line_index+1;
            let rejection=if sheet.format==Format::Native{
                Some("External sources require an explicit raw-data sheet format.")
            }else if !sheet.rows.is_empty()||!json_buffers.last().unwrap().0.is_empty(){
                Some("External sheet source (-> path) must appear before any rows in a sheet.")
            }else if accepted_external{
                Some("A sheet may declare only one external source.")
            }else{crate::foreign::validate_external_path(&sheet.format,path).err()};
            if let Some(message)=rejection{
                book.diagnostics.push(external_error(sheet.name,number,path,message));
                continue;
            }
            if let Some(paths)=requests.as_deref_mut(){
                accepted_external=true;
                paths.push(path);
                continue;
            }
            if let Some(failure)=failures.iter().find(|f|f.path==path){
                // No capability is different from a failed authorized read.
                accepted_external=failure.message!="This host did not provide external-source file access.";
                book.diagnostics.push(external_error(sheet.name,number,path,failure.message));
                continue;
            }
            accepted_external=true;
            let input = external_text(&sheet.format, path, external)?;
            if matches!(sheet.format,Format::Json{..}) {
                let (lines,dependency)=json_buffers.last_mut().unwrap();
                lines.push(input.text);
                *dependency=Some((path,number));
                continue;
            }
            // Imported rows are atomic: a failed limit check must not publish
            // any prefix of the external file or suppress following sheets.
            let loaded=(||{
                policy.table_limits(input.text.split_terminator('\n').count(),0,0)?;
                let mut imported=new_sheet(sheet.name);
                imported.format=sheet.format.clone();
                let mut imported_headers=Vec::new();
                let mut total=0usize;
                for (index,raw) in input.text.split_terminator('\n').enumerate(){
                    if let Some((values,unclosed))=fields(&sheet.format,raw)?{
                        if unclosed{book.diagnostics.push(unclosed_quote(sheet.name,index+1));}
                        total=total.saturating_add(values.len());
                        policy.table_limits(imported.rows.len()+1,values.len(),total)?;
                        append_foreign(&mut imported,&mut imported_headers,raw,values,index+1)?;
                    }
                }
                Ok::<_,String>((imported,imported_headers))
            })();
            match loaded{
                Ok((imported,imported_headers))=>{
                    sheet.rows=imported.rows;
                    sheet.columns=imported.columns;
                    headers=imported_headers;
                }
                Err(message)=>book.diagnostics.push(external_error(sheet.name,number,path,&message)),
            }
            continue;
        }
        if sheet.format != Format::Native {
            if matches!(sheet.format,Format::Json{..}) { json_buffers.last_mut().unwrap().0.push(raw_line); continue; }
            if let Some((values,unclosed)) = fields(&sheet.format, raw_line)? {
                if unclosed {book.diagnostics.push(unclosed_quote(sheet.name,line_index+1));}
                append_foreign(sheet, &mut headers, raw_line, values, line_index + 1)?;
            }
            continue;
        }
        if crate::views::is_view(raw_line){
            let mut warn=|message|book.diagnostics.push(Diagnostic{code:"invalid-view-directive",message,location:DiagnosticLocation::View{sheet:sheet.name,line:line_index+1}});
            if let Some(mut view)=crate::views::parse_view_recover(raw_line,&mut warn){
                if sheet.views.iter().any(|v|v.name.to_lowercase()==view.name.to_lowercase()){
                    warn(format!("Duplicate @view name: {}.",view.name));
                }else{
                    if view.default&&sheet.views.iter().any(|v|v.default){
                        warn(format!("Only one @view can be [default]; \"{}\" will remain selectable.",view.name));
                        view.default=false;
                    }
                    sheet.views.push(view);
                }
            }
            continue;
        }
        let Some(pipe) = line.find('|') else {
            if ["@header","@defaults"].iter().any(|marker|line.strip_prefix(marker).is_some_and(|tail|tail.is_empty()||tail.starts_with(ws))){
                let (code,message)=if line.starts_with("@header"){("invalid-header-directive","@header must be followed by a pipe-separated row.")}else{("invalid-defaults-directive","@defaults must be followed by a pipe-separated row.")};
                book.diagnostics.push(Diagnostic{code,message:message.into(),location:DiagnosticLocation::Syntax{sheet:sheet.name,line:line_index+1,prefix:None}});
                continue;
            }
            book.diagnostics.push(Diagnostic {
                code: "skipped-non-row-line", message: format!("Skipped non-row line: {line}"),
                location: DiagnosticLocation::Syntax { sheet: sheet.name, line: line_index + 1, prefix: None },
            });
            continue;
        };
        let prefix = trim(&line[..pipe]);
        let directive=native_directive(line);
        let raw_cells=tokens(directive.map_or(&line[pipe..],|(_,body)|body));
        if directive.is_some_and(|(kind,_)|kind=="header") {
            headers = raw_cells.iter().map(|raw| {
                let (name, mut modifiers) = trailing(raw, false);
                modifiers.retain(|m| m.key != "default");
                Header { name: Cow::Borrowed(name), modifiers, default: None }
            }).collect();
            let cells = headers.iter().map(|h| header_cell(h)).collect::<Result<Vec<_>, _>>()?;
            sheet.rows.push(Row { line: line_index + 1, header: true, modifiers: vec![], cells });
            update_columns(sheet, &headers);
            previous.clear();
            continue;
        }
        if directive.is_some_and(|(kind,_)|kind=="defaults") {
            if headers.len() < raw_cells.len() { headers.resize(raw_cells.len(), Header::default()); }
            for (index, raw) in raw_cells.iter().enumerate() {
                if raw.is_empty() { continue; }
                let h = &mut headers[index];
                h.default = Some(raw);
                h.modifiers.retain(|m| m.key != "default");
                h.modifiers.push(Modifier { raw: format!("default:{raw}"), key: "default".into(), value: Some((*raw).into()) });
            }
            update_columns(sheet, &headers);
            continue;
        }
        let (base, mut modifiers) = trailing(prefix, false);
        if !base.is_empty() {
            book.diagnostics.push(Diagnostic {
                code: "unsupported-row-prefix", message: format!("Ignored unsupported row prefix \"{prefix}\". Row references are not supported."),
                location: DiagnosticLocation::Syntax { sheet: sheet.name, line: line_index + 1, prefix: Some(prefix) },
            });
            modifiers.clear();
        }
        let last_default = headers.iter().rposition(|h| h.default.is_some()).map_or(0, |i| i + 1);
        let width = raw_cells.len().max(last_default);
        let mut cells: Vec<Cell<'_>> = Vec::with_capacity(width);
        for col in 0..width {
            let raw = raw_cells.get(col).copied().unwrap_or("");
            if raw == "<" || raw == "^" {
                cells.push(merge(raw));
            } else {
                let effective = if raw.is_empty() { headers.get(col).and_then(|h| h.default).unwrap_or(raw) } else { raw };
                let parsed=cell(effective,&headers)?;
                if parsed.formula.is_some()&&parsed.modifiers.is_empty()&&effective.ends_with(']'){
                    let (_,all)=trailing(effective,false);
                    if let Some(m)=all.into_iter().find(|m|matches!(m.key.as_str(),"default"|"width"|"height"|"columns"|"rows"|"wrap"|"ellipsis"|"fit")){
                        book.diagnostics.push(Diagnostic{
                            code:"invalid-formula-modifier-scope",
                            message:format!("Formula cell modifier [{}] is a known Cello modifier, but it is not valid on cells. Keeping it as formula text.",m.raw),
                            location:DiagnosticLocation::FormulaModifier{sheet:sheet.name,line:line_index+1,modifier:m.raw}
                        });
                    }
                }
                cells.push(parsed);
            }
        }
        if sheet.columns.len() < width {
            for col in sheet.columns.len()..width { sheet.columns.push(headers.get(col).cloned().unwrap_or_default()); }
        }
        previous=row_geometry(&mut sheet.rows,&mut cells,&previous);
        sheet.rows.push(Row { line: line_index + 1, header: false, modifiers, cells });
    }
    for (sheet,(lines,dependency)) in book.sheets.iter_mut().zip(json_buffers) {
        if !matches!(sheet.format,Format::Json{..}){continue;}
        let raw=lines.join("\n");
        let raw=trim(&raw);
        if let Err(error)=append_json(sheet,raw,policy){
            sheet.rows.clear();
            sheet.columns=vec![Header::default()];
            sheet.rows.push(Row{line:0,header:false,modifiers:Vec::new(),cells:vec![foreign_cell(Cow::Owned(raw.to_owned()))?]});
            book.diagnostics.push(Diagnostic{
                code:"foreign-format-error",
                message:format!("JSON parse failed. Falling back to single text row: {}",error.message),
                location:DiagnosticLocation::Json{sheet:sheet.name,dependency,position:error.position},
            });
        }
    }
    // Preserve all conflicting declarations and report every member of each
    // NFC identity group in first-occurrence order, just like the editor.
    for indexes in identity_groups(book.sheets.iter().map(|sheet| identity(sheet.name))) {
        for i in indexes {
            let name = book.sheets[i].name;
            book.diagnostics.push(Diagnostic {
                code: "duplicate-sheet-identity",
                message: format!("Sheet name \"{name}\" is declared more than once."),
                location: DiagnosticLocation::Identity { sheet: Some(name), line: sheet_lines[i] },
            });
        }
    }
    for indexes in identity_groups(book.aliases.iter().map(|alias| format!("{}:{}", alias.namespace, identity(alias.name)))) {
        for i in indexes {
            let alias = &book.aliases[i];
            book.diagnostics.push(Diagnostic {
                code: "duplicate-alias-identity",
                message: format!("@{} alias \"{}\" is declared more than once.", alias.namespace, alias.name),
                location: DiagnosticLocation::Identity { sheet: None, line: Some(alias_lines[i]) },
            });
        }
    }
    Ok(book)
}

fn identity_groups(keys: impl Iterator<Item = String>) -> Vec<Vec<usize>> {
    let mut by_key = std::collections::HashMap::new();
    let mut groups: Vec<Vec<usize>> = Vec::new();
    for (index, key) in keys.enumerate() {
        let group = *by_key.entry(key).or_insert_with(|| {
            groups.push(Vec::new());
            groups.len() - 1
        });
        groups[group].push(index);
    }
    groups.retain(|group| group.len() > 1);
    groups
}

pub(crate) fn string(out: &mut String, s: &str) {
    out.push('"');
    // Most cells contain no JSON escapes. Append complete UTF-8 runs instead
    // of decoding and re-encoding every scalar character.
    let mut start=0;
    for (i,b) in s.bytes().enumerate(){
        if b!=b'"' && b!=b'\\' && b>=0x20{continue;}
        out.push_str(&s[start..i]);
        match b{
            b'"'=>out.push_str("\\\""),
            b'\\'=>out.push_str("\\\\"),
            _=>{
                const HEX:&[u8;16]=b"0123456789abcdef";
                out.push_str("\\u00");
                out.push(HEX[(b>>4) as usize] as char);
                out.push(HEX[(b&15) as usize] as char);
            }
        }
        start=i+1;
    }
    out.push_str(&s[start..]);
    out.push('"');
}

/// Allocation-free decimal encoding for the hot row/cell JSON path.
fn decimal(out:&mut String,mut n:usize){
    let mut buf=[0u8;20];
    let mut i=buf.len();
    loop{
        i-=1;buf[i]=b'0'+(n%10) as u8;n/=10;
        if n==0{break;}
    }
    out.push_str(std::str::from_utf8(&buf[i..]).expect("ASCII digits"));
}

fn array<T>(out: &mut String, values: &[T], mut emit: impl FnMut(&mut String, usize, &T)) {
    out.push('[');
    for (i, value) in values.iter().enumerate() {
        if i > 0 { out.push(','); }
        emit(out, i, value);
    }
    out.push(']');
}

fn modifiers(out: &mut String, values: &[Modifier]) {
    array(out, values, |out, _, m| {
        out.push_str(r#"{"raw":"#); string(out, &m.raw);
        out.push_str(r#","key":"#); string(out, &m.key);
        if let Some(v) = &m.value { out.push_str(r#","value":"#); string(out, v); }
        out.push('}');
    });
}

pub(crate) fn letter(mut i: usize) -> String {
    let mut chars = Vec::new();
    while i > 0 {
        i -= 1;
        chars.push((b'A' + (i % 26) as u8) as char);
        i /= 26;
    }
    chars.into_iter().rev().collect()
}

pub(crate) fn visual_metadata_envelope(write_aliases:impl FnOnce(&mut String),write_sheets:impl FnOnce(&mut String))->String{
    let mut out=String::from(r#"{"aliases":"#);
    write_aliases(&mut out);
    out.push_str(r#","sheets":["#);
    write_sheets(&mut out);
    out.push_str("]}");
    out
}

pub(crate) fn summary_envelope(has_external:bool,write_diagnostics:impl FnOnce(&mut String),write_sheets:impl FnOnce(&mut String))->String{
    let mut out=String::from(r#"{"diagnostics":"#);
    write_diagnostics(&mut out);
    write!(out,r#","hasExternalSources":{has_external},"sheets":["#).unwrap();
    write_sheets(&mut out);
    out.push_str("]}");
    out
}

pub(crate) fn calculation_envelope(ambiguous:bool,has_formulas:bool,write_sheets:impl FnOnce(&mut String),translate:impl FnOnce()->crate::formula::Translation)->String{
    let mut out=if ambiguous{String::from(r#"{"ambiguous":true,"sheets":["#)}else{String::from(r#"{"ambiguous":false,"sheets":["#)};
    if has_formulas&&!ambiguous{
        write_sheets(&mut out);
        out.push(']');
        translate().write_json(&mut out);
        out.push('}');
    }else{out.push_str(r#"],"diagnostics":[]}"#);}
    out
}

impl Workbook<'_> {
    pub fn cell_count(&self) -> usize {
        self.sheets.iter().flat_map(|s| &s.rows).map(|r| r.cells.len()).sum()
    }
    /// A literal-only unambiguous workbook needs no external evaluation.
    pub fn requires_evaluation_host(&self)->bool{
        self.ambiguous_identity() || self.has_formulas()
    }
    pub(crate) fn ambiguous_identity(&self)->bool{
        self.diagnostics.iter().any(|d|matches!(d.location,DiagnosticLocation::Identity{..}))
    }
    fn has_formulas(&self)->bool{
        self.sheets.iter().flat_map(|s|&s.rows).flat_map(|r|&r.cells).any(|c|c.kind=="formula")
    }
    /// Only evaluator inputs, without source, rendering metadata, or aliases.
    pub fn calculation_json(&self)->String{
        calculation_envelope(self.ambiguous_identity(),self.has_formulas(),|out|{
            for i in 0..self.sheets.len(){
                if i>0{out.push(',');}
                self.write_sheet_json(out,i,true,|out|self.append_sheet_rows(out,i,0,0,0,true));
            }
        },||{
            let index:Vec<_>=self.sheets.iter().enumerate().map(|(i,s)|self.formula_index(i,s.rows.len(),|r|&s.rows[r])).collect();
            let mut translations=crate::formula::Translation::new();
            for (i,s) in self.sheets.iter().enumerate(){
                Self::translate_sheet(i,s.rows.len(),|r|&s.rows[r],&index,&mut translations);
            }
            translations
        })
    }

    pub(crate) fn formula_index<'b>(&self,sheet:usize,count:usize,row_at:impl Fn(usize)->&'b Row<'b>)->crate::formula::SheetIndex{
        let s=&self.sheets[sheet];
        let first=(0..count).find(|&r|!row_at(r).header).map_or(0,|r|r+1);
        let last=(0..count).rev().find(|&r|!row_at(r).header).map_or(0,|r|r+1);
        crate::formula::SheetIndex{
            name:s.name.to_owned(),first,last,empty:count+1,
            columns:s.columns.iter().enumerate().filter(|(_,h)|!trim(&h.name).is_empty()).map(|(i,h)|(h.name.to_lowercase(),i+1)).collect()
        }
    }
    pub(crate) fn translate_sheet<'b>(sheet:usize,count:usize,row_at:impl Fn(usize)->&'b Row<'b>,index:&[crate::formula::SheetIndex],translations:&mut crate::formula::Translation){
        for row in 0..count{
            for (col,cell) in row_at(row).cells.iter().enumerate(){
                if let Some(formula)=cell.formula{
                    translations.add(sheet,row+1,col+1,formula,index,&cell.formula_headers);
                }
            }
        }
    }

    /// Canonical host JSON contract; not part of the timed parser.
    pub fn json(&self) -> String {
        let mut out = String::with_capacity(self.json_capacity());
        self.write_json(&mut out,false);
        out
    }

    pub(crate) fn host_json(&self)->String{
        let mut out=String::with_capacity(self.json_capacity()/2);
        self.write_json(&mut out,true);
        out
    }

    pub(crate) fn json_capacity(&self)->usize{
        self.cell_count().saturating_mul(112).min(8*1024*1024)
    }

    /// Write directly into the enclosing document buffer. Do not construct
    /// and then copy a second full workbook-sized String.
    pub(crate) fn write_json(&self,out:&mut String,compact:bool){
        out.push_str(r#"{"version":"1.0","aliases":"#);
        self.write_aliases(out);
        out.push_str(r#","diagnostics":"#);
        self.write_diagnostics(out);
        out.push_str(r#","sheets":"#);
        array(out, &self.sheets, |out, i, _| {
            self.write_sheet_json(out,i,false,|out|self.append_rows_range(out,i,0,usize::MAX,0,0,false,false,compact));
        });
        out.push('}');
    }

    fn write_aliases(&self,out:&mut String){
        array(out, &self.aliases, |out, _, a| {
            out.push_str(r#"{"namespace":"#); string(out, a.namespace);
            out.push_str(r#","name":"#); string(out, a.name);
            out.push_str(r#","modifiers":"#); modifiers(out, &a.modifiers);
            out.push('}');
        });
    }

    pub(crate) fn visual_metadata_json(&self)->String{
        visual_metadata_envelope(|out|self.write_aliases(out),|out|{
            for (i,sheet) in self.sheets.iter().enumerate(){
                if i>0{out.push(',');}
                self.write_visual_sheet(out,i,sheet.rows.len());
            }
        })
    }

    pub(crate) fn write_visual_sheet(&self,out:&mut String,index:usize,row_count:usize){
        let sheet=&self.sheets[index];
        write!(out,r#"{{"rowCount":{},"headerIndices":["#,row_count).unwrap();
        let mut first=true;
        for (i,row) in sheet.rows.iter().enumerate().filter(|(_,r)|r.header){
            if !first{out.push(',');}first=false;
            write!(out,"{i}").unwrap();
        }
        let merged=sheet.rows.iter().flat_map(|r|&r.cells).any(|c|c.kind.starts_with("merge-"));
        let vertical=sheet.rows.iter().flat_map(|r|&r.cells).any(|c|c.kind=="merge-up");
        write!(out,r#"],"hasMerges":{merged},"hasVerticalMerges":{vertical},"sheet":"#).unwrap();
        self.write_sheet_json(out,index,false,|_|{});
        out.push_str(r#","defaults":"#);
        array(out,&sheet.columns,|out,_,column|{
            let raw=column.default.unwrap_or("");
            let (base,mods)=trailing(raw,raw.starts_with('='));
            out.push_str(r#"{"raw":"#);string(out,base);
            out.push_str(r#","modifiers":"#);
            modifiers(out,if matches!(base,"<"|"^"){&[]}else{&mods});
            out.push('}');
        });
        out.push('}');
    }

    fn write_diagnostics(&self,out:&mut String){
        array(out, &self.diagnostics, |out, _, d| {
            match &d.location {
                DiagnosticLocation::Syntax { .. } | DiagnosticLocation::Declaration { .. } | DiagnosticLocation::FormulaModifier { .. } | DiagnosticLocation::View { .. } => out.push_str(r#"{"level":"warning","severity":"warning","stage":"parse","category":"syntax","code":"#),
                DiagnosticLocation::Identity { .. } => out.push_str(r#"{"level":"error","severity":"error","stage":"parse","category":"identity","code":"#),
                DiagnosticLocation::ForeignRow { .. } | DiagnosticLocation::Json { .. } => out.push_str(r#"{"level":"error","severity":"error","stage":"parse","category":"format","code":"#),
                DiagnosticLocation::External { .. } => out.push_str(r#"{"level":"error","severity":"error","stage":"parse","category":"external","code":"#),
            }
            string(out, d.code);
            out.push_str(r#","message":"#); string(out, &d.message);
            match &d.location {
                DiagnosticLocation::Syntax { sheet, line, prefix } => {
                    out.push_str(r#","sheet":"#); string(out, sheet);
                    write!(out, r#","line":{},"primary":{{"line":{},"sheet":"#, line, line).unwrap();
                    string(out, sheet); out.push('}');
                    if let Some(prefix) = prefix { out.push_str(r#","context":{"prefix":"#); string(out, prefix); out.push('}'); }
                }
                DiagnosticLocation::FormulaModifier { sheet,line,modifier } => {
                    out.push_str(r#","sheet":"#);string(out,sheet);
                    write!(out,r#","line":{},"primary":{{"line":{},"sheet":"#,line,line).unwrap();
                    string(out,sheet);out.push('}');
                    out.push_str(r#","context":{"modifier":"#);string(out,modifier);out.push('}');
                }
                DiagnosticLocation::Declaration { line, namespace } => {
                    write!(out,r#","line":{},"primary":{{"line":{}}}"#,line,line).unwrap();
                    if let Some(namespace)=namespace{out.push_str(r#","context":{"namespace":"#);string(out,namespace);out.push('}');}
                }
                DiagnosticLocation::External { sheet,line,path } => {
                    out.push_str(r#","sheet":"#);string(out,sheet);
                    write!(out,r#","line":{},"primary":{{"line":{},"sheet":"#,line,line).unwrap();
                    string(out,sheet);out.push('}');
                    out.push_str(r#","external":{"path":"#);string(out,path);out.push('}');
                    out.push_str(r#","context":{"path":"#);string(out,path);out.push('}');
                }
                DiagnosticLocation::Json { sheet,dependency,position } => {
                    out.push_str(r#","sheet":"#);string(out,sheet);
                    if let Some((path,line))=dependency{
                        write!(out,r#","line":{},"primary":{{"line":{},"sheet":"#,line,line).unwrap();
                        string(out,sheet);out.push('}');
                        out.push_str(r#","context":{"path":"#);string(out,path);out.push('}');
                        out.push_str(r#","external":{"path":"#);string(out,path);
                        if let Some((line,column))=position{write!(out,r#","line":{},"column":{}"#,line,column).unwrap();}
                        out.push('}');
                    }
                }
                DiagnosticLocation::View { sheet,line } | DiagnosticLocation::ForeignRow { sheet,line } => {
                    out.push_str(r#","sheet":"#);string(out,sheet);
                    write!(out,r#","line":{}"#,line).unwrap();
                }
                DiagnosticLocation::Identity { sheet, line } => {
                    if let Some(sheet) = sheet { out.push_str(r#","sheet":"#); string(out, sheet); }
                    if let Some(line) = line { write!(out, r#","line":{}"#, line).unwrap(); }
                }
            }
            out.push('}');
        });
    }

    pub(crate) fn write_sheet_summary(&self,out:&mut String,index:usize){
        let sheet=&self.sheets[index];
        out.push_str(r#"{"name":"#); string(out,sheet.name);
        out.push_str(r#","views":"#);
        array(out,&sheet.views,|out,_,view|view.write_json(out));
        out.push('}');
    }

    pub(crate) fn foreign_header_line(&self,sheet:usize)->Option<usize>{
        self.sheets.get(sheet)?.rows.first().filter(|row|row.header).map(|row|row.line)
    }

    pub(crate) fn external_rejected(&self,line:usize)->bool{
        self.diagnostics.iter().any(|d|matches!(d.location,DiagnosticLocation::External{line:at,..} if at==line))
    }

    pub(crate) fn summary_json(&self)->String{
        summary_envelope(self.sheets.iter().any(|sheet|sheet.external),|out|self.write_diagnostics(out),|out|{
            for i in 0..self.sheets.len(){
                if i>0{out.push(',');}
                self.write_sheet_summary(out,i);
            }
        })
    }

    /// The same sheet/row serializer is used for full and partitioned storage.
    pub(crate) fn write_sheet_json(&self,out:&mut String,index:usize,calculation:bool,write_rows:impl FnOnce(&mut String)){
        let sheet=&self.sheets[index];
            out.push_str(r#"{"name":"#); string(out, sheet.name);
            if !calculation {
            out.push_str(r#","format":"#); sheet.format.write_json(out);
            out.push_str(r#","layout":{"#);
            if let Some(columns) = sheet.layout_columns { out.push_str(r#""columns":"#); string(out, columns); }
            if let Some(rows) = sheet.layout_rows {
                if sheet.layout_columns.is_some() { out.push(','); }
                out.push_str(r#""rows":"#); string(out, rows);
            }
            out.push_str(r#"},"views":"#);
            array(out, &sheet.views, |out, _, view| view.write_json(out));
            }
            out.push_str(r#","columns":"#);
            array(out, &sheet.columns, |out, i, h| {
                write!(out, r#"{{"index":{}"#, i + 1).unwrap();
                if !calculation { out.push_str(r#","letter":"#); string(out, &letter(i + 1)); }
                if !h.name.is_empty() { out.push_str(r#","name":"#); string(out, &h.name); }
                if !calculation {
                    out.push_str(r#","modifiers":"#); modifiers(out, &h.modifiers);
                    write!(out, r#","hidden":{}"#, h.modifiers.iter().any(|m| m.key == "hidden")).unwrap();
                }
                out.push('}');
            });
        out.push_str(r#","rows":["#);
        write_rows(out);
        out.push_str("]}");
    }

    pub(crate) fn write_calculation_cell(&self,out:&mut String,sheet:usize,row:usize,col:usize,global_row:usize)->Option<()>{
        let cell=self.sheets.get(sheet)?.rows.get(row)?.cells.get(col)?;
        write_cell_json(out,cell,global_row+1,col+1,true,false);
        Some(())
    }

    pub(crate) fn append_sheet_rows(&self,out:&mut String,index:usize,start:usize,row_offset:usize,line_offset:usize,calculation:bool){
        self.append_rows_range(out,index,start,usize::MAX,row_offset,line_offset,calculation,false,false);
    }

    fn append_rows_range(&self,out:&mut String,index:usize,start:usize,count:usize,row_offset:usize,line_offset:usize,calculation:bool,visual:bool,compact:bool){
        for (r,row) in self.sheets[index].rows.iter().enumerate().skip(start).take(count){
            if !out.ends_with('['){out.push(',');}
                write!(out, r#"{{"index":{},"sourceLine":{},"kind":"#, r + 1 + row_offset, row.line + line_offset).unwrap();
                string(out, if row.header { "header" } else { "data" });
                if !calculation { out.push_str(r#","modifiers":"#); modifiers(out, &row.modifiers); }
                out.push_str(r#","cells":"#);
                array(out, &row.cells, |out, c, cell| {
                    if compact {write_wire_cell(out,cell);}
                    else{write_cell_json(out,cell,r+1+row_offset,c+1,calculation,visual&&!row.header&&matches!(&self.sheets[index].format,Format::Native));}
                });
                out.push('}');
        }
    }
}

fn write_cell_json(out:&mut String,cell:&Cell<'_>,row:usize,col:usize,calculation:bool,visual:bool){
        out.push_str(r#"{"row":"#);decimal(out,row);
        out.push_str(r#","col":"#);decimal(out,col);
        if !calculation { out.push_str(r#","raw":"#); string(out, &cell.raw); }
        // Both fields are compile-time ASCII enum tokens.
        out.push_str(r#","kind":""#);out.push_str(cell.kind);
        out.push_str(r#"","inferredType":""#);out.push_str(cell.inferred);out.push('"');
        out.push_str(r#","value":"#);
        write_cell_value(out,&cell.value);
        if !calculation { out.push_str(r#","modifiers":"#); modifiers(out, &cell.modifiers); }
        if let Some(f) = cell.formula {
            out.push_str(r#","formula":"#); string(out, f);
            if !calculation {
                out.push_str(r#","formulaHeaders":"#);
                array(out, &cell.formula_headers, |out, _, h| string(out, h));
            }
        }
        if !calculation {
            if cell.colspan==1 && cell.rowspan==1{out.push_str(r#","colspan":1,"rowspan":1"#);}
            else{out.push_str(r#","colspan":"#);decimal(out,cell.colspan);out.push_str(r#","rowspan":"#);decimal(out,cell.rowspan);}
        }
        // Visual consumers need the lexical content, not a second parse of raw.
        // Formulas already expose their canonical content in the formula field.
        if visual && cell.formula.is_none() && !cell.modifiers.is_empty(){
            out.push_str(r#","content":"#);string(out,trailing(&cell.raw,false).0);
        }
        out.push('}');
}

fn write_cell_value(out:&mut String,value:&Value<'_>){
        match value {
            Value::Text(s) => string(out, s),
            Value::Number(n) => {
                if *n==0.0 && n.is_sign_negative(){out.push_str("-0");}
                else if *n>=0.0 && *n<=u32::MAX as f64 && n.fract()==0.0{decimal(out,*n as usize);}
                else{out.push_str(ryu_js::Buffer::new().format(*n));}
            },
            Value::Boolean(b) => write!(out, "{b}").unwrap(),
            Value::Null => out.push_str("null"),
        }
}

/// Internal wire representation. All fields are native values; the host merely
/// attaches the public AST property names. CLI and retained JSON stay canonical.
fn write_wire_cell(out:&mut String,cell:&Cell<'_>){
    // Five consecutive fields per cell, without a nested allocation for
    // common literals. Row and column are the enclosing row index and
    // position in the canonical row, exactly as in write_cell_json.
    string(out,&cell.raw);out.push(',');
    let kind=match cell.kind{"value"=>0,"formula"=>1,"merge-left"=>2,"merge-up"=>3,"empty"=>4,_=>unreachable!("cell kind")};
    let inferred=match cell.inferred{"number"=>0,"date"=>1,"boolean"=>2,"text"=>3,"empty"=>4,_=>unreachable!("cell type")};
    decimal(out,kind);out.push(',');decimal(out,inferred);out.push(',');
    // Null represents the identical raw string only for textual values.
    if matches!(&cell.value,Value::Text(text) if text.as_ref()==cell.raw.as_ref()){
        out.push_str("null");
    }else{write_cell_value(out,&cell.value);}
    out.push(',');
    if cell.modifiers.is_empty()&&cell.colspan==1&&cell.rowspan==1&&cell.formula.is_none(){
        out.push_str("null");return;
    }
    out.push('[');modifiers(out,&cell.modifiers);out.push(',');
    decimal(out,cell.colspan);out.push(',');decimal(out,cell.rowspan);
    if let Some(formula)=cell.formula{
        out.push(',');string(out,formula);out.push(',');
        array(out,&cell.formula_headers,|out,_,header|string(out,header));
    }
    out.push(']');
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_defaults_merges_formulas() {
        let book = parse("@sheet Native\n@header | A | B |\n@defaults | 7 | =A |\n| | |\n| ^ | < |").unwrap();
        let rows = &book.sheets[0].rows;
        assert_eq!(rows[1].cells[0].rowspan, 2);
        assert_eq!(rows[1].cells[0].colspan, 2);
        assert_eq!(rows[1].cells[1].formula, Some("=A"));
        assert_eq!(book.cell_count(), 6);
    }
}

impl<'a> Workbook<'a> {
    /// Conservative first editor command: replace one explicit unstyled scalar.
    /// Translate the editor's three content contracts to a single native
    /// token. Preserve unrelated modifiers rather than reconstructing them
    /// in JavaScript. The canonical token parser verifies the result.
    pub(crate) fn modifier_token(&self,sheet:usize,row:usize,col:usize,op:&str,key:&str,value:&str)->Result<String,&'static str>{
        let sheet=self.sheets.get(sheet).ok_or("sheet address")?;
        if sheet.format!=Format::Native||sheet.external||self.blocks_edit(){return Err("native edit required");}
        let row=sheet.rows.get(row).ok_or("row address")?;
        let cell=row.cells.get(col).ok_or("cell address")?;
        if row.header||cell.kind.starts_with("merge-"){return Err("unsupported modifier geometry");}
        let base=cell.formula.unwrap_or_else(||trailing(&cell.raw,false).0);
        let mods=transform_modifiers(&cell.modifiers,op,key,value,None)?;
        let mut token=base.to_owned();
        for m in &mods{write!(token,"[{}]",m.raw).unwrap();}
        let (parsed,parsed_mods)=trailing(&token,token.starts_with('='));
        if parsed!=base||parsed_mods!=mods{return Err("ambiguous modifier boundary");}
        Ok(token)
    }

    pub(crate) fn expect_default_edit(&mut self,si:usize,col:usize,replacement:&'a str,insertion_line:Option<usize>)->Result<bool,&'static str>{
        if self.blocks_edit(){return Err("parse diagnostics");}
        if replacement.contains(['|','\n','\r'])||trim(replacement)!=replacement{return Err("invalid default token");}
        let sheet=self.sheets.get(si).ok_or("sheet address")?;
        if sheet.format!=Format::Native||sheet.external{return Err("native default required");}
        let mut headers=sheet.rows.iter().filter(|r|r.header);
        let header=headers.next().ok_or("explicit header required")?;
        if headers.next().is_some()||col>=header.cells.len(){return Err("ambiguous default section");}
        let current=sheet.columns.get(col).ok_or("column address")?;
        let next=if replacement.is_empty(){None}else{Some(replacement)};
        if current.default==next{return Ok(false);}
        let current=&mut self.sheets[si].columns[col];
        current.default=next;
        current.modifiers.retain(|m|m.key!="default");
        if let Some(raw)=next{current.modifiers.push(Modifier{raw:format!("default:{raw}"),key:"default".into(),value:Some(raw.into())});}
        if let Some(line)=insertion_line{
            for sheet in &mut self.sheets{
                if sheet.external{continue;}
                for row in &mut sheet.rows{if row.line>=line{row.line+=1;}}
            }
        }
        // The reference visual command changes the declaration only. If any
        // inherited data cell would change, the complete workbook comparison
        // rejects the candidate; do not silently materialize inherited data.
        Ok(true)
    }

    pub(crate) fn expect_geometry_edit(&mut self,si:usize,ri:usize,ci:usize,replacement:&'a str)->Result<(),&'static str>{
        if self.blocks_edit(){return Err("parse diagnostics");}
        if replacement.contains(['|','\n','\r'])||trim(replacement)!=replacement{return Err("invalid geometry token");}
        let sheet=self.sheets.get_mut(si).ok_or("sheet address")?;
        if sheet.format!=Format::Native||sheet.external{return Err("native sheet required");}
        let row=sheet.rows.get(ri).ok_or("row address")?;
        let target=row.cells.get(ci).ok_or("cell address")?;
        if row.header{return Err("header merge unsupported");}
        let is_merge=matches!(replacement,"<"|"^");
        if !is_merge&&!target.kind.starts_with("merge-"){return Err("not a geometry edit");}
        if replacement=="<"&&ci==0||replacement=="^"&&ri==0{return Err("invalid merge address");}
        let next=if is_merge{merge(replacement)}else{
            let headers:Vec<Header<'a>>=sheet.rows[..ri].iter().rfind(|r|r.header).map_or_else(Vec::new,|r|r.cells.iter().map(|c|Header{name:Cow::Owned(c.raw.to_string()),modifiers:Vec::new(),default:None}).collect());
            cell(replacement,&headers)?
        };
        sheet.rows[ri].cells[ci]=next;
        rebuild_geometry(&mut sheet.rows);
        Ok(())
    }

    pub(crate) fn expect_insert_header(&mut self,si:usize,line:usize)->Result<(),&'static str>{
        if self.blocks_edit(){return Err("parse diagnostics");}
        let sheet=self.sheets.get(si).ok_or("sheet address")?;
        if sheet.format!=Format::Native||sheet.external||sheet.rows.iter().any(|r|r.header)||sheet.columns.iter().any(|c|c.default.is_some()){return Err("unsupported header insertion");}
        let width=sheet.columns.len().max(sheet.rows.iter().map(|r|r.cells.len()).max().unwrap_or(0)).max(1);
        if width>1024{return Err("header width");}
        for s in &mut self.sheets{
            if s.external{continue;}
            for r in &mut s.rows{if r.line>=line{r.line+=1;}}
        }
        let sheet=&mut self.sheets[si];
        sheet.columns.resize(width,Header::default());
        let cells=(0..width).map(|_|header_cell(&Header::default())).collect::<Result<Vec<_>,_>>()?;
        for row in &mut sheet.rows{
            for c in &mut row.cells{
                if c.formula.is_some(){c.formula_headers=vec![Cow::Borrowed("");width];}
            }
        }
        sheet.rows.insert(0,Row{line,header:true,modifiers:Vec::new(),cells});
        Ok(())
    }

    pub(crate) fn expect_header_command(&mut self,si:usize,col:usize,op:&str,key:&str,value:&str)->Result<(usize,Option<String>),&'static str>{
        if self.blocks_edit(){return Err("parse diagnostics");}
        let sheet=self.sheets.get(si).ok_or("sheet address")?;
        if sheet.format!=Format::Native||sheet.external{return Err("native header required");}
        let first=sheet.rows.iter().position(|r|r.header).ok_or("header required")?;
        let last=sheet.rows.iter().rposition(|r|r.header&&r.cells.len()>col).ok_or("column address")?;
        let ri=if matches!(op,"width"|"fit"){last}else{first};
        let cell=sheet.rows[ri].cells.get(col).ok_or("column address")?;
        let mut mods=cell.modifiers.clone();
        let mut name=cell.raw.to_string();
        match op{
            "header"=>{
                if value.contains(['|','\r','\n']){return Err("invalid header source");}
                let (base,incoming)=trailing(value,value.starts_with('='));
                name=base.to_owned();
                if !incoming.is_empty(){
                    mods.retain(|m|!incoming.iter().any(|i|i.key==m.key));
                    mods.extend(incoming);
                }
            },
            "width"|"fit"=>{
                let fit=mods.iter().any(|m|m.key=="fit")||mods.iter().rev().find(|m|m.key=="width").and_then(|m|m.value.as_deref())
                    .map_or(sheet.layout_columns==Some("fit"),|v|self.alias_value("width",v).trim().eq_ignore_ascii_case("fit"));
                mods.retain(|m|!matches!(m.key.as_str(),"fit"|"width"));
                if op=="width"{
                    if value.contains(['[',']','|','\n','\r'])||trim(value)!=value{return Err("invalid width");}
                    if !value.is_empty(){mods.push(modifier(&format!("width:{value}")));}
                }else if fit==(sheet.layout_columns==Some("fit")){
                    mods.push(modifier(if fit{"width:normal"}else{"fit"}));
                }
            },
            _=>mods=transform_modifiers(&mods,op,key,value,None)?
        }
        let mut token=name.clone();
        for m in &mods{write!(token,"[{}]",m.raw).unwrap();}
        let (parsed,parsed_mods)=trailing(&token,false);
        if parsed!=name||parsed_mods!=mods||mods.iter().any(|m|m.key=="default"){return Err("ambiguous header token");}
        if name==cell.raw&&mods==cell.modifiers{return Ok((ri,None));}
        let sheet=&mut self.sheets[si];
        let cell=&mut sheet.rows[ri].cells[col];
        cell.raw=Cow::Owned(name.clone());
        cell.value=Value::Text(Cow::Owned(name.clone()));
        cell.modifiers=mods.clone();
        if last==ri{
            let h=sheet.columns.get_mut(col).ok_or("column address")?;
            h.name=Cow::Owned(name.clone());
            let default=h.modifiers.iter().find(|m|m.key=="default").cloned();
            h.modifiers=mods;
            if let Some(default)=default{h.modifiers.push(default);}
        }
        for row in &mut sheet.rows[ri+1..]{
            if row.header{break;}
            for cell in &mut row.cells{
                if cell.formula.is_some(){
                    let header=cell.formula_headers.get_mut(col).ok_or("formula header address")?;
                    *header=Cow::Owned(name.clone());
                }
            }
        }
        Ok((ri,Some(token)))
    }

    pub(crate) fn header_source(&self,si:usize,ri:usize)->Result<String,&'static str>{
        let row=self.sheets.get(si).and_then(|s|s.rows.get(ri)).ok_or("row address")?;
        if !row.header{return Err("header required");}
        let mut text=String::from("@header |");
        for cell in &row.cells{
            write!(text," {}",cell.raw).unwrap();
            for m in &cell.modifiers{write!(text,"[{}]",m.raw).unwrap();}
            text.push_str(" |");
        }
        Ok(text)
    }

    pub(crate) fn expect_row_modifiers(&mut self,sheet:usize,row:usize,op:&str,key:&str,value:&str)->Result<Option<String>,&'static str>{
        if self.blocks_edit(){return Err("parse diagnostics");}
        let sheet=self.sheets.get_mut(sheet).ok_or("sheet address")?;
        if sheet.format!=Format::Native||sheet.external{return Err("native sheet required");}
        let row=sheet.rows.get_mut(row).ok_or("row address")?;
        if row.header{return Err("header row modifiers unsupported");}
        let mods=transform_modifiers(&row.modifiers,op,key,value,sheet.layout_rows)?;
        if mods==row.modifiers{return Ok(None);}
        row.modifiers=mods;
        let mut prefix=String::new();
        for m in &row.modifiers{write!(prefix,"[{}]",m.raw).unwrap();}
        Ok(Some(prefix))
    }

    pub(crate) fn needs_row_edit(&self,edit:&crate::document::ScalarEdit<'_>)->bool{
        if self.sheets.is_empty(){return edit.sheet==0;}
        let Some(sheet)=self.sheets.get(edit.sheet)else{return false;};
        if sheet.format!=Format::Native{return false;}
        sheet.rows.get(edit.row).is_none_or(|row|row.header||row.cells.get(edit.col).is_none_or(|cell|cell.kind.starts_with("merge-")))||matches!(edit.replacement,"<"|"^")
    }

    /// The persisted tokens and declarations determine all derived geometry,
    /// formula header mappings and values. Compare those tokens, not stale
    /// derived metadata on a transient structural plan.
    fn blocks_edit(&self)->bool{
        // A malformed foreign sheet is isolated by its literal-source
        // provenance checks. It must not lock every other sheet in the
        // document while the user is typing its JSON or delimited source.
        // A duplicate saved-view declaration is ignored by both the semantic
        // parser and source map; existing diagnostics are checked after edits.
        self.diagnostics.iter().any(|d|!matches!(d.code,"skipped-non-row-line"|"foreign-format-error"|"external-source-error"|"invalid-sheet-declaration")&&!(d.code=="invalid-view-directive"&&d.message.starts_with("Duplicate @view name: ")))
    }

    /// Existing recoverable diagnostics may move when a command inserts
    /// rows or changes a declaration, but verified edits cannot introduce
    /// new diagnostics. Foreign rows are independently protected by the
    /// semantic or persisted-token postcondition.
    fn compatible_edit_diagnostics(&self,expected:&Self)->bool{
        if self.diagnostics==expected.diagnostics{return true;}
        if self.blocks_edit()||expected.blocks_edit(){return false;}
        let mut remaining=expected.diagnostics.iter().collect::<Vec<_>>();
        self.diagnostics.iter().all(|d|{
            if let Some(i)=remaining.iter().position(|old|old.code==d.code&&old.message==d.message){
                remaining.remove(i);true
            }else{false}
        })
    }

    pub(crate) fn matches_semantic_edit(&self,expected:&Self)->bool{
        self.sheets==expected.sheets&&self.aliases==expected.aliases&&self.compatible_edit_diagnostics(expected)
    }

    pub(crate) fn matches_persisted(&self,other:&Self)->bool{
        self.aliases==other.aliases&&self.compatible_edit_diagnostics(other)&&self.sheets.len()==other.sheets.len()&&
        self.sheets.iter().zip(&other.sheets).all(|(a,b)|{
            a.name==b.name&&a.format==b.format&&a.external==b.external&&a.layout_columns==b.layout_columns&&a.layout_rows==b.layout_rows&&
            a.views.len()==b.views.len()&&a.views.iter().zip(&b.views).all(|(v,w)|v.same_rules(w))&&
            (0..a.columns.len().max(b.columns.len())).all(|i|a.columns.get(i).and_then(|c|c.default)==b.columns.get(i).and_then(|c|c.default))&&
            a.rows.len()==b.rows.len()&&a.rows.iter().zip(&b.rows).all(|(r,s)|{
                r.header==s.header&&r.modifiers==s.modifiers&&r.cells.len()==s.cells.len()&&
                r.cells.iter().zip(&s.cells).all(|(c,d)|if a.format==Format::Native{
                    c.raw==d.raw&&c.modifiers==d.modifiers
                }else{c==d})
            })
        })
    }

    /// Compose an edit of a header or an as-yet nonexistent cell. Ordinary
    /// existing cells keep the faster scalar/token path.
    pub(crate) fn compose_row_edit(&self,si:usize,ri:usize,ci:usize,source:&str,mode:u32)->Result<String,&'static str>{
        if source.contains(['|','\n','\r'])||mode>2{return Err("invalid cell source");}
        let row=self.sheets.get(si).and_then(|s|s.rows.get(ri));
        let target=row.and_then(|r|r.cells.get(ci));
        let old=target.map_or(&[][..],|c|c.modifiers.as_slice());
        let (base,incoming)=trailing(source,source.starts_with('='));
        let (raw,mods)=match mode{
            0=>(base,incoming),
            1 if !incoming.is_empty()=>{
                let mut mods:Vec<_>=old.iter().filter(|m|!incoming.iter().any(|i|i.key==m.key)).cloned().collect();
                mods.extend(incoming);(base,mods)
            }
            _=>(trim(source),old.to_vec()),
        };
        if matches!(raw,"<"|"^"){return Ok(raw.to_owned());}
        let mut token=raw.to_owned();
        for m in &mods{write!(token,"[{}]",m.raw).unwrap();}
        let (parsed,parsed_mods)=trailing(&token,!row.is_some_and(|r|r.header)&&token.starts_with('='));
        if parsed!=raw||parsed_mods!=mods{return Err("ambiguous content/modifier boundary");}
        Ok(token)
    }

    /// Match the editor's ragged-row growth rule without building a second
    /// AST: widen all rows when an addressed cell does not exist, append
    /// missing rows, and set only requested tokens.
    pub(crate) fn expect_native_row_edits(&mut self,edits:&[crate::document::ScalarEdit<'a>],anonymous:&'a str)->Result<Vec<(usize,usize,String)>,&'static str>{
        if self.blocks_edit(){return Err("parse diagnostics");}
        if self.sheets.is_empty(){self.sheets.push(new_sheet(anonymous));}
        let mut changed=std::collections::BTreeSet::new();
        let mut seen=std::collections::BTreeSet::new();
        let mut growth=0usize;
        for edit in edits{
            if !seen.insert((edit.sheet,edit.row,edit.col)){return Err("duplicate batch address");}
            let sheet=self.sheets.get_mut(edit.sheet).ok_or("sheet address")?;
            if sheet.format!=Format::Native||sheet.external{return Err("editable native sheet required");}
            let raw=trim(edit.replacement);
            if raw.contains(['|','\r','\n']){return Err("invalid cell source");}
            if sheet.rows.get(edit.row).and_then(|r|r.cells.get(edit.col)).is_none(){
                if sheet.columns.iter().any(|h|h.default.is_some()){return Err("structural default provenance");}
                let width=sheet.columns.len().max(sheet.rows.iter().map(|r|r.cells.len()).max().unwrap_or(0)).max(edit.col.checked_add(1).ok_or("column address")?);
                let height=sheet.rows.len().max(edit.row.checked_add(1).ok_or("row address")?);
                let additional=height.checked_mul(width).and_then(|size|size.checked_sub(sheet.rows.iter().map(|r|r.cells.len()).sum())).ok_or("edit size")?;
                growth=growth.checked_add(additional).ok_or("edit size")?;
                if growth>1_000_000{return Err("edit expansion limit");}
                while sheet.rows.len()<height{
                    let cells=(0..width).map(|_|literal("","",vec![],false)).collect::<Result<Vec<_>,_>>()?;
                    changed.insert((edit.sheet,sheet.rows.len()));
                    sheet.rows.push(Row{line:0,header:false,modifiers:Vec::new(),cells});
                }
                for (i,row) in sheet.rows.iter_mut().enumerate(){
                    if row.cells.len()<width{
                        changed.insert((edit.sheet,i));
                        while row.cells.len()<width{
                            row.cells.push(if row.header{header_cell(&Header::default())?}else{literal("","",vec![],false)?});
                        }
                    }
                }
                sheet.columns.resize(width,Header::default());
            }
            let row=&mut sheet.rows[edit.row];
            let next=if row.header{
                let (name,mods)=trailing(raw,false);
                if mods.iter().any(|m|m.key=="default"){return Err("header default modifier");}
                header_cell(&Header{name:Cow::Borrowed(name),modifiers:mods,default:None})?
            }else if matches!(raw,"<"|"^"){
                if raw=="<"&&edit.col==0||raw=="^"&&edit.row==0{return Err("invalid merge address");}
                merge(raw)
            }else{cell(raw,&[])?};
            let target=&mut row.cells[edit.col];
            if target.raw!=next.raw||target.modifiers!=next.modifiers{
                *target=next;
                changed.insert((edit.sheet,edit.row));
            }
        }
        let mut plans=Vec::with_capacity(changed.len());
        for (si,ri) in changed{
            let row=&self.sheets[si].rows[ri];
            let mut text=String::new();
            if row.header{text.push_str("@header ");}
            else if !row.modifiers.is_empty(){
                for modifier in &row.modifiers{write!(text,"[{}]",modifier.raw).unwrap();}
                text.push(' ');
            }
            text.push('|');
            for cell in &row.cells{
                write!(text," {}",cell.raw).unwrap();
                if row.header{for modifier in &cell.modifiers{write!(text,"[{}]",modifier.raw).unwrap();}}
                text.push_str(" |");
            }
            plans.push((si,ri,text));
        }
        Ok(plans)
    }

    pub(crate) fn foreign_literal(&self,sheet:usize)->bool{
        self.sheets.get(sheet).is_some_and(|s|s.format!=Format::Native)
    }

    /// JSON edits affect only an existing projected scalar, with the same
    /// literal type-preservation rule as the visual editor. The original
    /// source token is located by the document layer, never reserialized.
    pub(crate) fn expect_json_edits(&mut self,edits:&[crate::document::ScalarEdit<'_>])->Result<Vec<(usize,usize,String,String)>,&'static str>{
        let mut seen=std::collections::BTreeSet::new();
        let mut fields=Vec::new();
        for edit in edits{
            if !seen.insert((edit.sheet,edit.row,edit.col)){return Err("duplicate batch address");}
            let sheet=self.sheets.get_mut(edit.sheet).ok_or("sheet address")?;
            if !matches!(sheet.format,Format::Json{..})||sheet.external{return Err("editable JSON sheet required");}
            if self.diagnostics.iter().any(|d|matches!(&d.location,DiagnosticLocation::Json{sheet:name,..} if *name==sheet.name)){return Err("foreign format errors");}
            if edit.row==0||!sheet.rows.first().is_some_and(|r|r.header){return Err("JSON structure cannot be changed visually");}
            let key=sheet.rows[0].cells.get(edit.col).ok_or("column address")?.raw.to_string();
            let target=sheet.rows.get_mut(edit.row).and_then(|r|r.cells.get_mut(edit.col)).ok_or("cell address")?;
            if target.raw==edit.replacement && !matches!(&target.value,Value::Number(n) if *n==0.0&&n.is_sign_negative()){continue;}
            let raw=edit.replacement;
            let encoded=match &target.value{
                Value::Number(_) if json_number_token(raw)=>{
                    // A syntactically valid numeric edit must stay numeric;
                    // overflow is a rejected edit, not an implicit string.
                    if !raw.parse::<f64>().is_ok_and(|n|n.is_finite()){return Err("unsupported JSON number");}
                    raw.to_owned()
                },
                Value::Boolean(_) if matches!(raw,"true"|"false")=>raw.to_owned(),
                Value::Text(_)=>serde_json::to_string(raw).map_err(|_|"JSON scalar encoding")?,
                _ if raw.is_empty()=>"null".into(),
                _=>serde_json::to_string(raw).map_err(|_|"JSON scalar encoding")?,
            };
            let value=serde_json::from_str(&encoded).map_err(|_|"JSON scalar encoding")?;
            *target=json_cell(&value)?;
            fields.push((edit.sheet,edit.row,key,encoded));
        }
        Ok(fields)
    }

    pub(crate) fn row_oriented_foreign(&self,sheet:usize)->bool{
        self.sheets.get(sheet).is_some_and(|s|matches!(s.format,Format::Delimited{..}|Format::Markdown))
    }

    /// Build the expected literal rows independently of the source emitter.
    /// No implicit conversion to native Cello and no edits to imported data.
    pub(crate) fn expect_foreign_rows(&mut self,edits:&[crate::document::ScalarEdit<'_>])->Result<Vec<(usize,String)>,&'static str>{
        let mut seen=std::collections::BTreeSet::new();
        let mut changed=std::collections::BTreeSet::new();
        for edit in edits{
            if !seen.insert((edit.sheet,edit.row,edit.col)){return Err("duplicate batch address");}
            let sheet=self.sheets.get_mut(edit.sheet).ok_or("sheet address")?;
            if !matches!(sheet.format,Format::Delimited{..}|Format::Markdown)||sheet.external{return Err("editable literal sheet required");}
            if self.diagnostics.iter().any(|d|matches!(&d.location,DiagnosticLocation::ForeignRow{sheet:name,..} if *name==sheet.name)){return Err("foreign format errors");}
            let row=sheet.rows.get_mut(edit.row).ok_or("row address")?;
            let target=row.cells.get_mut(edit.col).ok_or("cell address")?;
            let raw=edit.replacement;
            if trim(raw)!=raw||raw.contains(['\r','\n'])||matches!(sheet.format,Format::Markdown)&&raw.contains('|'){
                return Err("unrepresentable literal value");
            }
            if target.raw==raw{continue;}
            if row.header{
                let header=Header{name:Cow::Owned(raw.to_owned()),modifiers:Vec::new(),default:None};
                *target=header_cell(&header)?;
                sheet.columns[edit.col]=header;
            }else{
                *target=foreign_cell(Cow::Owned(raw.to_owned()))?;
            }
            changed.insert((edit.sheet,edit.row));
        }
        let mut patches=Vec::with_capacity(changed.len());
        for (si,ri) in changed{
            let sheet=&self.sheets[si];
            let row=&sheet.rows[ri];
            let text=match sheet.format{
                Format::Delimited{delimiter,..}=>{
                    let mut fields=Vec::with_capacity(row.cells.len());
                    for cell in &row.cells{
                        let raw=cell.raw.as_ref();
                        let quote=raw.contains(delimiter)||raw.contains('"')||raw.starts_with("//")||declaration(raw).is_some()||alias_declaration(raw).is_some()||external_path(raw).is_some();
                        fields.push(if quote{format!("\"{}\"",raw.replace('"',"\"\""))}else{raw.to_owned()});
                    }
                    fields.join(&delimiter.to_string())
                }
                Format::Markdown=>format!("| {} |",row.cells.iter().map(|c|c.raw.as_ref()).collect::<Vec<_>>().join(" | ")),
                _=>return Err("editable literal sheet required"),
            };
            patches.push((row.line,text));
        }
        Ok(patches)
    }

    pub(crate) fn compose_edit(&self,sheet:usize,row:usize,col:usize,source:&str,mode:u32)->Result<String,&'static str>{
        let sheet=self.sheets.get(sheet).ok_or("sheet address")?;
        if sheet.format!=Format::Native||sheet.external||self.blocks_edit(){return Err("native edit required");}
        let row=sheet.rows.get(row).ok_or("row address")?;
        let target=row.cells.get(col).ok_or("cell address")?;
        if row.header||target.kind.starts_with("merge-"){return Err("header or merge token requires structural edit");}
        if source.contains(['|','\n','\r']){return Err("unsupported replacement");}
        let (base,incoming)=trailing(source,source.starts_with('='));
        let (raw,mods)=match mode{
            0=>(base,incoming),
            1 if !incoming.is_empty()=>{
                let mut mods:Vec<_>=target.modifiers.iter().filter(|m|!incoming.iter().any(|i|i.key==m.key)).cloned().collect();
                mods.extend(incoming);(base,mods)
            },
            1|2=>(trim(source),target.modifiers.clone()),
            _=>return Err("invalid content mode")
        };
        if matches!(raw,"<"|"^"){return Err("merge command required");}
        let mut token=raw.to_owned();
        for m in &mods{write!(token,"[{}]",m.raw).unwrap();}
        let (parsed,parsed_mods)=trailing(&token,token.starts_with('='));
        if parsed!=raw||parsed_mods!=mods{return Err("ambiguous content/modifier boundary");}
        Ok(token)
    }

    pub(crate) fn token_unchanged(&self,sheet:usize,row:usize,col:usize,replacement:&str)->Result<bool,&'static str>{
        let expected=self.expected_edit(sheet,row,col,replacement,true)?;
        Ok(self.sheets.get(sheet).and_then(|s|s.rows.get(row)).and_then(|r|r.cells.get(col))==Some(&expected))
    }

    fn expected_scalar<'b>(&self, sheet: usize, row: usize, col: usize, replacement: &'b str) -> Result<Cell<'b>, &'static str> {
        if self.ambiguous_identity(){return Err("ambiguous workbook identity");}
        let sheet = self.sheets.get(sheet).ok_or("sheet address")?;
        if sheet.format != Format::Native { return Err("foreign editing unsupported"); }
        let row = sheet.rows.get(row).ok_or("row address")?;
        if row.header { return Err("header editing not supported"); }
        let target = row.cells.get(col).ok_or("cell address")?;
        if !matches!(target.kind,"value"|"empty") || !target.modifiers.is_empty() || target.colspan != 1 || target.rowspan != 1 {
            return Err("only unstyled unmerged scalar cells supported");
        }
        if replacement.contains(['|', '\n', '\r', '[', ']']) || matches!(replacement, "<" | "^") || replacement.starts_with('=') || trim(replacement) != replacement {
            return Err("unsupported replacement");
        }
        literal(replacement, replacement, vec![], false)
    }

    fn expected_edit<'b>(&self,sheet:usize,row:usize,col:usize,replacement:&'b str,token:bool)->Result<Cell<'b>,&'static str>{
        if !token{return self.expected_scalar(sheet,row,col,replacement);}
        let sheet=self.sheets.get(sheet).ok_or("sheet address")?;
        if sheet.format!=Format::Native || self.blocks_edit(){return Err("unsupported token edit");}
        let target_row=sheet.rows.get(row).ok_or("row address")?;
        let target=target_row.cells.get(col).ok_or("cell address")?;
        if target_row.header || target.kind.starts_with("merge-"){return Err("unsupported cell geometry");}
        if replacement.contains(['|','\n','\r']) || matches!(replacement,"<"|"^") || trim(replacement)!=replacement{return Err("unsupported token replacement");}
        let headers:Vec<Header<'b>>=sheet.rows[..row].iter().rfind(|r|r.header).map_or_else(Vec::new,|r|r.cells.iter().map(|c|Header{name:Cow::Owned(c.raw.to_string()),modifiers:Vec::new(),default:None}).collect());
        let mut expected=cell(replacement,&headers)?;
        expected.colspan=target.colspan;expected.rowspan=target.rowspan;
        Ok(expected)
    }

    pub(crate) fn validate_edit(&self,sheet:usize,row:usize,col:usize,replacement:&str,token:bool)->Result<(),&'static str>{
        self.expected_edit(sheet,row,col,replacement,token).map(|_|())
    }

    /// Compare every persisted semantic field against the retained original,
    /// substituting only the independently validated requested scalar values.
    pub(crate) fn matches_scalar_update(&self,before:&Workbook<'_>,edits:&[crate::document::ScalarEdit<'_>],token:bool)->Result<bool,&'static str>{
        if self.aliases!=before.aliases || self.diagnostics!=before.diagnostics || self.sheets.len()!=before.sheets.len(){return Ok(false);}
        let mut expected=Vec::with_capacity(edits.len());
        for edit in edits{
            expected.push(((edit.sheet,edit.row,edit.col),before.expected_edit(edit.sheet,edit.row,edit.col,edit.replacement,token)?));
        }
        expected.sort_unstable_by_key(|(address,_)|*address);
        let mut changes=expected.iter().peekable();
        for (si,(new,old)) in self.sheets.iter().zip(&before.sheets).enumerate(){
            if new.name!=old.name || new.columns!=old.columns || new.layout_columns!=old.layout_columns || new.layout_rows!=old.layout_rows || new.views!=old.views || new.format!=old.format || new.external!=old.external || new.rows.len()!=old.rows.len(){return Ok(false);}
            for (ri,(new,old)) in new.rows.iter().zip(&old.rows).enumerate(){
                if new.line!=old.line || new.header!=old.header || new.modifiers!=old.modifiers || new.cells.len()!=old.cells.len(){return Ok(false);}
                for (ci,(new,old)) in new.cells.iter().zip(&old.cells).enumerate(){
                    if changes.peek().is_some_and(|(address,_)|*address==(si,ri,ci)){
                        let (_,expected)=changes.next().unwrap();
                        if new!=expected{return Ok(false);}
                    }else if new!=old{return Ok(false);}
                }
            }
        }
        Ok(changes.next().is_none())
    }
}

impl Workbook<'_> {
    /// A bounded slice of the canonical rows, not a second row serializer.
    pub(crate) fn window_json(&self,sheet:usize,start:usize,count:usize,line_offset:usize)->Option<String>{
        let mut out=String::from("[");
        self.append_window_rows(&mut out,sheet,start,count,0,line_offset)?;
        out.push(']');
        Some(out)
    }

    pub(crate) fn append_window_rows(&self,out:&mut String,sheet:usize,start:usize,count:usize,row_offset:usize,line_offset:usize)->Option<()>{
        if start>self.sheets.get(sheet)?.rows.len()||count>1000{return None;}
        self.append_rows_range(out,sheet,start,count,row_offset,line_offset,false,true,false);
        Some(())
    }
}


impl Workbook<'_> {
    pub fn projection_json(&self, sheet: usize, rules: &[crate::projection::Rule]) -> Result<String, &'static str> {
        self.projection_with_ranks(sheet,rules,None)
    }

    pub fn projection_with_ranks(&self, sheet: usize, rules: &[crate::projection::Rule], ranks: Option<&std::collections::BTreeMap<String,usize>>) -> Result<String, &'static str> {
        self.projection_with_values(sheet,rules,ranks,None)
    }

    pub(crate) fn projection_with_values(&self, sheet_index: usize, rules: &[crate::projection::Rule], ranks: Option<&std::collections::BTreeMap<String,usize>>, computed: Option<&crate::computed::ComputedValues>) -> Result<String, &'static str> {
        let count=self.projection_row_count(sheet_index)?;
        crate::projection::project_json(count,|row|self.projection_header(sheet_index,row),|row,col|
            self.projection_cell(sheet_index,row,sheet_index,row,col,computed),rules,ranks)
    }

    pub fn saved_projection_json(&self,sheet:usize,view:usize)->Result<String,&'static str>{
        self.projection_json(sheet,&self.saved_rules(sheet,view)?)
    }
}

fn projection_scalar<'a>(sheet:&'a Sheet<'_>,sheet_index:usize,row:usize,global_row:usize,col:usize,computed:Option<&'a crate::computed::ComputedValues>)->Result<crate::projection::Scalar<'a>,&'static str>{
    use crate::projection::Scalar;
    let Some(cell)=sheet.rows[row].cells.get(col) else{return Ok(Scalar::Blank);};
    if cell.kind=="formula"{
        let value=computed.and_then(|values|values.get(&(sheet_index,global_row,col))).ok_or("formula evaluation requires host")?;
        return Ok(match crate::computed::scalar(value){
            Scalar::Text(_)=>Scalar::Text(crate::render::plain_text(value.as_str().ok_or("invalid text value")?)),
            other=>other
        });
    }
    Ok(match &cell.value{
        Value::Null=>Scalar::Blank,
        Value::Number(n)=>Scalar::Number(*n),
        Value::Boolean(b)=>Scalar::Boolean(*b),
        Value::Text(s)=>Scalar::Text(match sheet.format{
            Format::Native=>crate::render::plain_text(s),
            Format::Markdown=>crate::render::plain_text(&cell.raw),
            _=>Cow::Borrowed(s)
        })
    })
}

impl Workbook<'_> {
    pub(crate) fn projection_row_count(&self,sheet:usize)->Result<usize,&'static str>{
        let sheet=self.sheets.get(sheet).ok_or("sheet address")?;
        if sheet.rows.iter().any(|r|r.cells.iter().any(|c|c.kind=="merge-up")){return Err("vertical merge view unsupported");}
        Ok(sheet.rows.len())
    }
    pub(crate) fn projection_header(&self,sheet:usize,row:usize)->bool{self.sheets[sheet].rows[row].header}
    pub(crate) fn projection_cell<'a>(&'a self,local_sheet:usize,local_row:usize,sheet:usize,row:usize,col:usize,computed:Option<&'a crate::computed::ComputedValues>)->Result<crate::projection::Scalar<'a>,&'static str>{
        projection_scalar(self.sheets.get(local_sheet).ok_or("sheet address")?,sheet,local_row,row,col,computed)
    }
    /// Transfer only unique text keys in the active sort column, not rows/AST.
    pub fn sort_keys_json(&self,sheet_index:usize,col:usize,computed:Option<&crate::computed::ComputedValues>)->Result<String,&'static str>{
        let count=self.projection_row_count(sheet_index)?;
        crate::projection::sort_keys_json(count,|row|self.projection_header(sheet_index,row),|row|
            self.projection_cell(sheet_index,row,sheet_index,row,col,computed))
    }

    pub(crate) fn saved_rules(&self,sheet:usize,view:usize)->Result<Vec<crate::projection::Rule>,&'static str>{
        let view=self.sheets.get(sheet).and_then(|s|s.views.get(view)).ok_or("view address")?;
        Ok(view.columns.iter().map(|r|crate::projection::Rule{filter:r.filter.clone(),sort:r.sort.map(str::to_owned)}).collect())
    }
    pub fn saved_rules_json(&self,sheet:usize,view:usize)->Result<String,&'static str>{
        crate::projection::rules_json(&self.saved_rules(sheet,view)?)
    }
}

impl<'a> Workbook<'a> {
    /// Structural mutations deliberately reject semantics not yet modeled by the
    /// visual editor: merged cells, formula dependencies, defaults and views.
    pub(crate) fn expect_insert_row(&mut self,sheet_index:usize,index:usize,line:usize)->Result<usize,&'static str>{
        if self.blocks_edit(){return Err("parse diagnostics");}
        let sheet=self.sheets.get_mut(sheet_index).ok_or("sheet address")?;
        if sheet.format!=Format::Native || sheet.external{return Err("editable native sheet required");}
        if index>sheet.rows.len(){return Err("row address");}
        let width=sheet.columns.len().max(sheet.rows.iter().map(|r|r.cells.len()).max().unwrap_or(1)).max(1);
        if sheet.columns.len()<width {sheet.columns.resize(width,Header::default());}
        let cells=(0..width).map(|_|literal("","",vec![],false)).collect::<Result<Vec<_>,_>>()?;
        for s in &mut self.sheets {
            if s.external{continue;}
            for r in &mut s.rows {
                if r.line>=line {r.line+=1;}
            }
        }
        self.sheets[sheet_index].rows.insert(index,Row{line,header:false,modifiers:vec![],cells});
        Ok(width)
    }
}


impl Workbook<'_> {
    /// A host snapshot must contain exactly the formula addresses in this
    /// workbook. A partial or stale computed snapshot must never be published.
    pub(crate) fn validate_computed_region(&self,local_sheet:usize,global_sheet:usize,offset:usize,skip:usize,values:&crate::computed::ComputedValues)->Result<usize,&'static str>{
        let mut count=0;
        for (ri,row) in self.sheets.get(local_sheet).ok_or("sheet address")?.rows.iter().enumerate().skip(skip){
            for (ci,cell) in row.cells.iter().enumerate(){
                if cell.kind=="formula"{
                    if !values.contains_key(&(global_sheet,ri+offset,ci)){return Err("missing computed formula");}
                    count+=1;
                }
            }
        }
        Ok(count)
    }
    pub(crate) fn validate_computed(&self, values:&crate::computed::ComputedValues)->Result<(),&'static str>{
        let mut count=0;
        for si in 0..self.sheets.len(){count+=self.validate_computed_region(si,si,0,0,values)?;}
        if count!=values.len(){return Err("unexpected computed address");}
        Ok(())
    }
}

impl<'a> Workbook<'a>{
    pub(crate) fn expect_save_view(&mut self,sheet:usize,view:crate::views::View<'a>,line:usize)->Result<(),&'static str>{
        if self.blocks_edit(){return Err("parse diagnostics");}
        let target=self.sheets.get_mut(sheet).ok_or("sheet address")?;
        if target.format!=Format::Native||target.external||target.views.iter().any(|v|v.name.to_lowercase()==view.name.to_lowercase()){return Err("unsupported or duplicate saved view");}
        target.views.push(view);
        for s in &mut self.sheets{if s.external{continue;}for r in &mut s.rows{if r.line>=line{r.line+=1;}}}
        Ok(())
    }

    pub(crate) fn expect_sheet_layout(&mut self,sheet:usize,columns:Option<Option<&'static str>>,rows:Option<Option<&'static str>>)->Result<Option<String>,&'static str>{
        if self.blocks_edit(){return Err("parse diagnostics");}
        let s=self.sheets.get_mut(sheet).ok_or("sheet address")?;
        if s.format!=Format::Native||s.external{return Err("native sheet required");}
        let changed=columns.is_some_and(|v|v!=s.layout_columns)||rows.is_some_and(|v|v!=s.layout_rows);
        if !changed{return Ok(None);}
        if let Some(value)=columns{s.layout_columns=value;}
        if let Some(value)=rows{s.layout_rows=value;}
        let mut text=format!("@sheet {}",s.name);
        let mut tokens=String::new();
        if let Some(value)=s.layout_columns{write!(tokens,"[columns:{value}]").unwrap();}
        if let Some(value)=s.layout_rows{write!(tokens,"[rows:{value}]").unwrap();}
        if !tokens.is_empty(){text.push(' ');text.push_str(&tokens);}
        Ok(Some(text))
    }

    /// Materializing the implicit sheet adds one physical source line but
    /// leaves every semantic value, alias and formula reference unchanged.
    pub(crate) fn expect_declaration_line(&mut self) {
        for sheet in &mut self.sheets {
            if sheet.external {continue;}
            for row in &mut sheet.rows {if row.line>0 {row.line+=1;}}
        }
    }

    pub(crate) fn expect_rename(&mut self,sheet:usize,name:&'a str)->Result<(),&'static str>{
        if self.blocks_edit() || name.is_empty() || trim(name)!=name || name.contains(['|','[',']','\r','\n']){return Err("unsupported name");}
        if self.sheets.iter().enumerate().any(|(i,s)|i!=sheet&&identity(s.name)==identity(name)){return Err("duplicate sheet identity");}
        self.sheets.get_mut(sheet).ok_or("sheet address")?.name=name;
        Ok(())
    }

    pub(crate) fn expect_insert_column(&mut self,sheet:usize,after:Option<usize>)->Result<Vec<(usize,String)>,&'static str>{
        if self.blocks_edit(){return Err("parse diagnostics");}
        let sheet=self.sheets.get_mut(sheet).ok_or("sheet address")?;
        if sheet.format!=Format::Native||sheet.external{return Err("editable native sheet required");}
        let width=sheet.columns.len().max(sheet.rows.iter().map(|r|r.cells.len()).max().unwrap_or(0));
        if width>=1024||after.is_some_and(|i|i>=width){return Err("column address");}
        let index=|len:usize|after.map_or(len,|i|(i+1).min(len));
        sheet.columns.insert(index(sheet.columns.len()),Header::default());
        let mut views=Vec::new();
        for (i,view) in sheet.views.iter_mut().enumerate(){
            if let Some(text)=view.insert_column(after)?{views.push((i,text));}
        }
        for row in &mut sheet.rows{
            row.cells.insert(index(row.cells.len()),if row.header{header_cell(&Header::default())?}else{literal("","",vec![],false)?});
        }
        Ok(views)
    }

}

fn radix_number(digits:&str,radix:u32)->Option<f64>{
    if digits.is_empty(){return None;}
    let width=radix.trailing_zeros();
    let mut leading=0u64;
    let mut bits=0usize;
    let mut round=false;
    let mut sticky=false;
    for ch in digits.chars(){
        let d=ch.to_digit(radix)?;
        for i in (0..width).rev(){
            let bit=(d>>i)&1;
            if bits==0&&bit==0{continue;}
            bits+=1;
            if bits<=53{leading=leading*2+u64::from(bit);}
            else if bits==54{round=bit!=0;}
            else if bit!=0{sticky=true;}
        }
    }
    if bits<=53{return Some(leading as f64);}
    if round&&(sticky||leading&1!=0){leading+=1;}
    if bits>1024{return None;}
    let number=leading as f64*2f64.powi((bits-53) as i32);
    number.is_finite().then_some(number)
}

impl Workbook<'_>{
    pub(crate) fn independent_sheet_name(&self)->Option<&str>{
        if self.sheets.len()!=1||!self.aliases.is_empty()||!self.diagnostics.is_empty(){return None;}
        let sheet=&self.sheets[0];
        if sheet.format!=Format::Native||sheet.external{return None;}
        Some(sheet.name)
    }
}

impl Workbook<'_>{
    /// Render the same non-interactive workbook body as the reference renderer
    /// for the supported presentation subset. Formula values are host supplied.
    pub fn render_static_body(&self,computed:Option<&crate::computed::ComputedValues>)->Result<String,&'static str>{
        self.render_body(computed,false,false)
    }
    fn alias_value<'b>(&'b self,namespace:&str,value:&'b str)->&'b str{
        self.aliases.iter().find(|a|a.namespace==namespace&&a.name==value)
            .and_then(|a|a.modifiers.iter().find(|m|m.key==namespace)).and_then(|m|m.value.as_deref()).unwrap_or(value)
    }
    fn effective_modifiers<'b>(&'b self,sheet:&'b Sheet<'_>,row:&'b Row<'_>,col:usize,cell:&'b Cell<'_>)->Vec<&'b Modifier>{
        let columns=if row.header{&[][..]}else{sheet.columns.get(col).map(|h|h.modifiers.as_slice()).unwrap_or(&[])};
        columns.iter().chain(&row.modifiers).chain(&cell.modifiers).flat_map(|m|{
            if m.key=="tone"{
                if let Some(alias)=self.aliases.iter().find(|a|a.namespace=="tone"&&Some(a.name)==m.value.as_deref()){
                    return alias.modifiers.iter().collect::<Vec<_>>();
                }
            }
            vec![m]
        }).collect()
    }
    fn display_cell<'b>(&self,cell:&'b Cell<'_>,si:usize,ri:usize,ci:usize,computed:Option<&'b crate::computed::ComputedValues>)->Result<crate::projection::Scalar<'b>,&'static str>{
        use crate::projection::Scalar;
        if let Some(formula)=cell.formula{
            if let Some(values)=computed{return Ok(crate::computed::scalar(values.get(&(si,ri,ci)).ok_or("missing formula value")?));}
            return Ok(Scalar::Text(Cow::Borrowed(formula)));
        }
        Ok(match &cell.value{Value::Null=>Scalar::Blank,Value::Number(n)=>Scalar::Number(*n),Value::Boolean(b)=>Scalar::Boolean(*b),Value::Text(t)=>Scalar::Text(Cow::Borrowed(t))})
    }
    /// Emit the complete static/hosted workbook body. UI chrome, document
    /// shell and nonce remain host responsibilities.
    pub fn render_body(&self,computed:Option<&crate::computed::ComputedValues>,interactive:bool,hosted:bool)->Result<String,&'static str>{
        if self.diagnostics.iter().any(|d|matches!(d.location,DiagnosticLocation::Identity{..})){return Err("ambiguous workbook identity");}
        if let Some(values)=computed{self.validate_computed(values)?;}
        let mut tabs=String::new();
        let mut sections=String::new();
        for (si,sheet) in self.sheets.iter().enumerate(){
            self.render_sheet(si,si,sheet.rows.len(),|i|&sheet.rows[i],computed,interactive,hosted,&mut tabs,&mut sections)?;
        }
        Ok(Self::render_envelope(tabs,sections,hosted))
    }

    pub(crate) fn render_row_count(&self,sheet:usize)->usize{self.sheets[sheet].rows.len()}
    pub(crate) fn render_row(&self,sheet:usize,row:usize)->&Row<'_>{&self.sheets[sheet].rows[row]}
    pub(crate) fn render_sheet<'b>(&'b self,local:usize,si:usize,row_count:usize,row_at:impl Fn(usize)->&'b Row<'b>,computed:Option<&crate::computed::ComputedValues>,interactive:bool,hosted:bool,tabs:&mut String,sections:&mut String)->Result<(),&'static str>{
        use crate::render::{escape,inline,display,style_rules,width_token,height_token};
        use crate::projection::Scalar;
        let sheet=self.sheets.get(local).ok_or("sheet address")?;
        let name=escape(sheet.name);
        let active=if si==0{"active"}else{""};
        if !hosted{write!(tabs,r#"<button class="cello-tab {active}" data-sheet="{name}">{name}</button>"#).unwrap();}
        write!(sections,r#"<section class="cello-sheet {active}" data-sheet="{name}""#).unwrap();
        if hosted&&!sheet.views.is_empty(){
            let mut views=String::new();
            array(&mut views,&sheet.views,|out,_,v|v.write_json(out));
            write!(sections,r#" data-views="{}""#,escape(&views)).unwrap();
        }
        let can_filter=interactive&&!(0..row_count).map(&row_at).any(|r|r.cells.iter().any(|c|c.kind=="merge-up"));
        sections.push('>');
        if interactive&&!hosted{
            let views:Vec<_>=sheet.views.iter().map(|v|{
                let rules=v.columns.iter().map(|r|crate::projection::Rule{filter:r.filter.clone(),sort:r.sort.map(str::to_owned)}).collect::<Vec<_>>();
                Ok((v.name,v.default,crate::projection::rules_json(&rules)?))
            }).collect::<Result<_,&'static str>>()?;
            sections.push_str(&crate::render::view_bar(&views,!can_filter));
        }
        sections.push_str(r#"<table><colgroup><col style="width:36px">"#);
        let columns=sheet.columns.len().max((0..row_count).map(&row_at).map(|r|r.cells.len()).max().unwrap_or(0));
        let mut widths=Vec::with_capacity(columns);
        for ci in 0..columns{
            let mods=sheet.columns.get(ci).map(|c|c.modifiers.as_slice()).unwrap_or(&[]);
            let width=if mods.iter().any(|m|m.key=="fit"){None}else if let Some(v)=mods.iter().rev().find(|m|m.key=="width").and_then(|m|m.value.as_deref()).filter(|v|!v.is_empty()){
                width_token(self.alias_value("width",v))
            }else if sheet.layout_columns==Some("fit"){None}else{Some("12ch".into())};
            if let Some(ref width)=width{write!(sections,r#"<col style="width:calc({width} + 16px)">"#).unwrap();}
            else{sections.push_str("<col>");}
            widths.push(width);
        }
        sections.push_str(r#"</colgroup><thead><tr><th class="cello-corner-index"></th>"#);
        for col in 1..=columns{
            let label=letter(col);
            let content=if can_filter&&!hosted{crate::render::column_filter(col-1,&label)}else{label};
            write!(sections,r#"<th class="cello-column-index">{content}</th>"#).unwrap();
        }
        sections.push_str("</tr>");
        if widths.iter().any(Option::is_none){
            let mut candidates:Vec<Vec<String>>=(0..columns).map(|_|Vec::new()).collect();
            for (ri,row) in (0..row_count).map(&row_at).enumerate(){
                for (ci,cell) in row.cells.iter().enumerate(){
                    if widths.get(ci).is_none_or(Option::is_some)||cell.kind.starts_with("merge-")||cell.colspan!=1||cell.rowspan!=1{continue;}
                    let modifiers=self.effective_modifiers(sheet,row,ci,cell);
                    let text=if cell.formula.is_some(){
                        if computed.is_none(){continue;}
                        display(self.display_cell(cell,si,ri,ci,computed)?,&modifiers)?
                    }else{
                        let mut raw=cell.raw.trim_end_matches(ws);
                        for m in cell.modifiers.iter().rev(){
                            let suffix=format!("[{}]",m.raw);
                            let Some(rest)=raw.strip_suffix(&suffix)else{break;};
                            raw=rest.trim_end_matches(ws);
                        }
                        let mut text=raw.to_owned();
                        for m in &cell.modifiers{
                            if !cell_modifier(m)&&!matches!(m.key.as_str(),"fit"|"width"|"wrap"|"ellipsis"|"height"|"columns"|"rows"){
                                write!(text,"[{}]",m.raw).unwrap();
                            }
                        }
                        if let Some(n)=finite_number(trim(&text)){display(Scalar::Number(n),&modifiers)?}else{text}
                    };
                    let mut styles=Vec::new();let mut classes=vec!["cello-ellipsis".to_owned()];
                    for m in modifiers{style_rules(m,&mut styles,&mut classes);}
                    let mut html=format!(r#"<th class="{}""#,classes.join(" "));
                    if !styles.is_empty(){write!(html,r#" style="{}""#,styles.join(";")).unwrap();}
                    write!(html,r#"><span class="cello-cell-content">{}</span></th>"#,inline(&text)).unwrap();
                    candidates[ci].push(html);
                }
            }
            let count=candidates.iter().map(Vec::len).max().unwrap_or(0);
            for i in 0..count{
                sections.push_str(r#"<tr class="cello-fit-measure-row"><th></th>"#);
                for col in &candidates{sections.push_str(col.get(i).map(String::as_str).unwrap_or("<th></th>"));}
                sections.push_str("</tr>");
            }
        }
        sections.push_str("</thead><tbody>");
        for (ri,row) in (0..row_count).map(&row_at).enumerate(){
            let mode=row.modifiers.iter().rev().find_map(|m|match m.key.as_str(){"ellipsis"=>Some("cello-ellipsis"),"wrap"=>Some("cello-wrap"),_=>None})
                .unwrap_or(if sheet.layout_rows==Some("ellipsis"){"cello-ellipsis"}else{"cello-wrap"});
            let height=row.modifiers.iter().rev().find(|m|m.key=="height").and_then(|m|m.value.as_deref()).filter(|v|!v.is_empty())
                .and_then(|v|height_token(self.alias_value("height",v)));
            let mut rendered=String::new();
            let mut types=String::new();
            let mut numbers=Vec::new();
            for (ci,cell) in row.cells.iter().enumerate(){
                if cell.kind.starts_with("merge-"){continue;}
                let modifiers=self.effective_modifiers(sheet,row,ci,cell);
                let mut classes=vec![mode.to_owned()];
                if let Some((_,lines))=&height{
                    classes.push("cello-fixed-height".into());
                    if mode=="cello-ellipsis"&&lines.is_some(){classes.push("cello-line-clamp".into());}
                }
                let mut styles=Vec::new();
                for m in &modifiers{style_rules(m,&mut styles,&mut classes);}
                if let Some((px,lines))=&height{
                    styles.extend([format!("height:calc({px} + 16px)"),format!("max-height:calc({px} + 16px)"),format!("--cello-content-height:{px}")]);
                    if let Some(lines)=lines{styles.push(format!("--cello-line-clamp:{lines}"));}
                }
                let value=self.display_cell(cell,si,ri,ci,computed)?;
                let text=display(value.clone(),&modifiers)?;
                if can_filter&&!row.header{
                    types.push(match value{
                        Scalar::Number(n)=>{
                            if finite_number(trim(&text))==Some(n){'n'}else{numbers.push(ryu_js::Buffer::new().format(n).to_owned());'v'}
                        },
                        Scalar::Blank=>'0',Scalar::Boolean(true)=>'t',Scalar::Boolean(false)=>'f',Scalar::Text(_)=>'.'
                    });
                }
                let html=if matches!(sheet.format,Format::Native|Format::Markdown){inline(&text)}else{escape(&text)};
                let tag=if row.header{"th"}else{"td"};
                write!(rendered,"<{tag}").unwrap();
                if cell.colspan>1{write!(rendered,r#" colspan="{}""#,cell.colspan).unwrap();}
                if cell.rowspan>1{write!(rendered,r#" rowspan="{}""#,cell.rowspan).unwrap();}
                write!(rendered,r#" class="{}""#,classes.join(" ")).unwrap();
                if !styles.is_empty(){write!(rendered,r#" style="{}""#,styles.join(";")).unwrap();}
                write!(rendered,r#"><span class="cello-cell-content">{html}</span></{tag}>"#).unwrap();
            }
            sections.push_str("<tr");
            if types.bytes().any(|b|b!=b'.'){
                let mut typed=types;
                for number in numbers{typed.push(' ');typed.push_str(&number);}
                write!(sections,r#" data-v="{typed}""#).unwrap();
            }
            write!(sections,r#"><th class="cello-row-index" scope="row">{}</th>{rendered}</tr>"#,ri+1).unwrap();
        }
        sections.push_str("</tbody></table></section>");
        Ok(())
    }
    pub(crate) fn render_envelope(tabs:String,sections:String,hosted:bool)->String{
        let (attrs,tabs)=if hosted{(" data-cello-host-views",String::new())}else{("",format!(r#"<div class="cello-tabs">{tabs}</div>"#))};
        format!("<div class=\"cello-workbook\"{attrs}>\n    {tabs}\n    {sections}\n  </div>")
    }
}

impl<'a> Workbook<'a>{
    pub(crate) fn materialize_empty_sheet(&mut self,name:&'a str){
        if self.sheets.is_empty(){self.sheets.push(new_sheet(name));}
    }
    pub(crate) fn expect_append_sheet(&mut self,name:&'a str)->Result<(),&'static str>{
        if self.sheets.is_empty()||self.blocks_edit()||self.sheets.iter().any(|s|s.name==name){return Err("unsupported sheet addition");}
        self.sheets.push(new_sheet(name));
        Ok(())
    }
    pub(crate) fn next_sheet_name(&self)->String{
        let mut i=self.sheets.len()+1;
        loop{
            let name=format!("Sheet{i}");
            if !self.sheets.iter().any(|s|s.name==name){return name;}
            i+=1;
        }
    }
    pub(crate) fn expect_remove_sheet(&mut self,sheet:usize)->Result<(),&'static str>{
        if self.sheets.len()<=1||sheet>=self.sheets.len()||self.blocks_edit(){return Err("unsupported sheet removal");}
        self.sheets.remove(sheet);
        Ok(())
    }
}
