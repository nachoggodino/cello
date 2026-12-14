//! Host-supplied, bounded delimited and Markdown inputs. No filesystem access.
use crate::semantic::{string, ws};
use std::borrow::Cow;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Native,
    Delimited { delimiter: char, no_header: bool, alias: Option<&'static str> },
    Markdown,
    Json,
}

#[derive(Clone, Copy)]
pub struct ExternalInput<'a> {
    pub path: &'a str,
    pub resolved_path: &'a str,
    pub text: &'a str,
}

pub(crate) struct OwnedExternalInput {
    pub path:String,
    pub resolved_path:String,
    pub text:String,
}
impl OwnedExternalInput {
    pub(crate) fn borrowed(&self)->ExternalInput<'_>{
        ExternalInput{path:&self.path,resolved_path:&self.resolved_path,text:&self.text}
    }
}
pub(crate) fn decode_external_inputs(bytes:&[u8])->Result<Vec<OwnedExternalInput>,&'static str>{
    if bytes.len()>64*1024*1024{return Err("external input limit");}
    let values:Vec<serde_json::Value>=serde_json::from_slice(bytes).map_err(|_|"invalid external inputs")?;
    if values.len()>1024{return Err("external source count limit");}
    let mut paths=std::collections::BTreeSet::new();
    let mut inputs=Vec::with_capacity(values.len());
    for value in &values{
        let (Some(path),Some(resolved_path),Some(text))=(value.get("path").and_then(|v|v.as_str()),value.get("resolvedPath").and_then(|v|v.as_str()),value.get("text").and_then(|v|v.as_str()))else{return Err("invalid external input");};
        if path.is_empty()||resolved_path.is_empty()||text.len()>10*1024*1024||!paths.insert(path){return Err("invalid or duplicate external source");}
        inputs.push(OwnedExternalInput{path:path.to_owned(),resolved_path:resolved_path.to_owned(),text:text.to_owned()});
    }
    Ok(inputs)
}

fn trim(s: &str) -> &str { s.trim_matches(ws) }

impl Format {
    pub fn from_modifier(raw: &str) -> Option<Self> {
        let raw = trim(raw);
        let lower = raw.to_lowercase();
        if lower == "markdown" { return Some(Self::Markdown); }
        if lower.starts_with("json") {
            // JSON path selection still requires a typed path on the format.
            return if raw.contains(':'){None}else{Some(Self::Json)};
        }
        for (alias, delimiter) in [("csv", ','), ("tsv", '\t'), ("excel", ';')] {
            if lower.starts_with(alias) {
                return Some(Self::Delimited { delimiter, no_header: lower.contains("noheader"), alias: Some(alias) });
            }
        }
        let mut parts = raw.split(':');
        let head = parts.next()?;
        let no_header=parts.any(|flag|trim(flag).eq_ignore_ascii_case("noheader"));
        let delimiter = if head == "\\t" { '\t' } else if head.encode_utf16().count()==1 { head.chars().next()? } else { return Some(Self::Native); };
        Some(Self::Delimited { delimiter, no_header, alias: None })
    }

    pub fn no_header(self) -> bool { matches!(self, Self::Delimited { no_header: true, .. }) }

    pub(crate) fn write_json(self, out: &mut String) {
        match self {
            Self::Native => out.push_str(r#"{"kind":"cello"}"#),
            Self::Markdown => out.push_str(r#"{"kind":"markdown"}"#),
            Self::Json => out.push_str(r#"{"kind":"json"}"#),
            Self::Delimited { delimiter, no_header, alias } => {
                out.push_str(r#"{"kind":"delimited","delimiter":"#);
                string(out, &delimiter.to_string());
                out.push_str(if no_header { r#","noHeader":true"# } else { r#","noHeader":false"# });
                if let Some(alias) = alias { out.push_str(r#","alias":"#); string(out, alias); }
                out.push('}');
            }
        }
    }
}

pub fn external_path(line: &str) -> Option<&str> {
    let tail = line.strip_prefix("->")?;
    if !tail.starts_with(ws) || trim(tail).is_empty() { return None; }
    Some(trim(tail))
}

pub(crate) fn validate_external_path(format: Format,path:&str)->Result<(),&'static str>{
    let lower = path.to_ascii_lowercase();
    if path.contains("://") || lower.ends_with(".cel") { return Err("unsupported external path"); }
    let valid_extension = match format {
        Format::Native => false,
        Format::Markdown => lower.ends_with(".md") || lower.ends_with(".markdown"),
        Format::Json => lower.ends_with(".json"),
        Format::Delimited { alias: Some("csv"), .. } => lower.ends_with(".csv"),
        Format::Delimited { alias: Some("tsv"), .. } => lower.ends_with(".tsv"),
        Format::Delimited { .. } => [".txt", ".csv", ".tsv"].iter().any(|e| lower.ends_with(e)),
    };
    if !valid_extension { return Err("external format mismatch"); }
    Ok(())
}

pub fn external_text<'a>(format: Format, path: &str, inputs: &[ExternalInput<'a>]) -> Result<ExternalInput<'a>, &'static str> {
    validate_external_path(format,path)?;
    let input = inputs.iter().find(|i| i.path == path).copied().ok_or("external source not supplied by host")?;
    if input.text.len() > 10 * 1024 * 1024 || input.text.contains('\u{fffd}') { return Err("external text limit or invalid UTF-8"); }
    if input.text.as_bytes().iter().enumerate().any(|(i,b)| *b == b'\r' && input.text.as_bytes().get(i+1) != Some(&b'\n')) {
        return Err("host must normalize bare CR");
    }
    Ok(input)
}

fn delimited(line: &str, delimiter: char) -> Result<Vec<Cow<'_, str>>, &'static str> {
    let mut values = Vec::new();
    let mut start = 0;
    let mut quoted = false;
    let mut owned: Option<String> = None;
    let mut chars = line.char_indices().peekable();
    while let Some((i, ch)) = chars.next() {
        if ch == '"' {
            let buffer = owned.get_or_insert_with(|| line[start..i].to_owned());
            if quoted && chars.peek().is_some_and(|(_, next)| *next == '"') {
                buffer.push('"');
                chars.next();
            } else {
                quoted = !quoted;
            }
        } else if ch == delimiter && !quoted {
            values.push(finish_field(owned.take(), &line[start..i]));
            start = i + ch.len_utf8();
        } else if let Some(buffer) = owned.as_mut() {
            buffer.push(ch);
        }
    }
    if quoted { return Err("unclosed delimited quote"); }
    values.push(finish_field(owned, &line[start..]));
    Ok(values)
}

fn finish_field<'a>(owned: Option<String>, raw: &'a str) -> Cow<'a, str> {
    match owned {
        None => Cow::Borrowed(trim(raw)),
        Some(mut buffer) => {
            let end = buffer.trim_end_matches(ws).len();
            buffer.truncate(end);
            let start = buffer.len() - buffer.trim_start_matches(ws).len();
            if start != 0 { buffer.drain(..start); }
            Cow::Owned(buffer)
        }
    }
}

pub fn fields(format: Format, raw: &str) -> Result<Option<Vec<Cow<'_, str>>>, &'static str> {
    match format {
        Format::Native | Format::Json => Err("not a row-oriented foreign format"),
        Format::Delimited { delimiter, .. } => delimited(raw, delimiter).map(Some),
        Format::Markdown => {
            let line = trim(raw);
            if !line.contains('|') || line.chars().filter(|ch| *ch != ' ').all(|ch| matches!(ch, ':' | '-' | '|')) { return Ok(None); }
            let mut values: Vec<_> = line.split('|').map(trim).collect();
            if values.first() == Some(&"") { values.remove(0); }
            if values.last() == Some(&"") { values.pop(); }
            Ok(Some(values.into_iter().map(Cow::Borrowed).collect()))
        }
    }
}
