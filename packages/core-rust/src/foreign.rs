//! Host-supplied, bounded delimited and Markdown inputs. No filesystem access.
use crate::semantic::{string, ws};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Native,
    Delimited { delimiter: char, no_header: bool, alias: Option<&'static str> },
    Markdown,
}

#[derive(Clone, Copy)]
pub struct ExternalInput<'a> {
    pub path: &'a str,
    pub resolved_path: &'a str,
    pub text: &'a str,
}

fn trim(s: &str) -> &str { s.trim_matches(ws) }

impl Format {
    pub fn from_modifier(raw: &str) -> Option<Self> {
        let raw = trim(raw);
        let lower = raw.to_ascii_lowercase();
        if lower == "markdown" { return Some(Self::Markdown); }
        for (alias, delimiter) in [("csv", ','), ("tsv", '\t'), ("excel", ';')] {
            if lower == alias || lower == format!("{alias}:noheader") {
                return Some(Self::Delimited { delimiter, no_header: lower.ends_with(":noheader"), alias: Some(alias) });
            }
        }
        let mut parts = raw.split(':');
        let head = parts.next()?;
        let flags: Vec<_> = parts.collect();
        if !flags.iter().all(|f| f.eq_ignore_ascii_case("noheader")) { return None; }
        let delimiter = if head == "\\t" { '\t' } else if head.len() == 1 && head.is_ascii() { head.chars().next()? } else { return None; };
        Some(Self::Delimited { delimiter, no_header: !flags.is_empty(), alias: None })
    }

    pub fn no_header(self) -> bool { matches!(self, Self::Delimited { no_header: true, .. }) }

    pub(crate) fn write_json(self, out: &mut String) {
        match self {
            Self::Native => out.push_str(r#"{"kind":"cello"}"#),
            Self::Markdown => out.push_str(r#"{"kind":"markdown"}"#),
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

pub fn external_text<'a>(format: Format, path: &str, inputs: &[ExternalInput<'a>]) -> Result<ExternalInput<'a>, &'static str> {
    let lower = path.to_ascii_lowercase();
    if path.contains("://") || lower.ends_with(".cel") { return Err("unsupported external path"); }
    let valid_extension = match format {
        Format::Native => false,
        Format::Markdown => lower.ends_with(".md") || lower.ends_with(".markdown"),
        Format::Delimited { alias: Some("csv"), .. } => lower.ends_with(".csv"),
        Format::Delimited { alias: Some("tsv"), .. } => lower.ends_with(".tsv"),
        Format::Delimited { .. } => [".txt", ".csv", ".tsv"].iter().any(|e| lower.ends_with(e)),
    };
    if !valid_extension { return Err("external format mismatch"); }
    let input = inputs.iter().find(|i| i.path == path).copied().ok_or("external source not supplied by host")?;
    if input.text.len() > 10 * 1024 * 1024 || input.text.contains('\u{fffd}') { return Err("external text limit or invalid UTF-8"); }
    if input.text.as_bytes().iter().enumerate().any(|(i,b)| *b == b'\r' && input.text.as_bytes().get(i+1) != Some(&b'\n')) {
        return Err("host must normalize bare CR");
    }
    Ok(input)
}

fn delimited(line: &str, delimiter: char) -> Result<Vec<&str>, &'static str> {
    // Borrow unquoted or completely quoted fields. Mixed/doubled quotes require
    // owned decoded values and are deliberately rejected in this slice.
    let mut values = Vec::new();
    let mut start = 0;
    let mut quoted = false;
    for (i, ch) in line.char_indices() {
        if ch == '"' { quoted = !quoted; }
        else if ch == delimiter && !quoted {
            values.push(field(&line[start..i])?);
            start = i + ch.len_utf8();
        }
    }
    if quoted { return Err("unclosed delimited quote"); }
    values.push(field(&line[start..])?);
    Ok(values)
}

fn field(raw: &str) -> Result<&str, &'static str> {
    let raw = trim(raw);
    if !raw.contains('"') { return Ok(raw); }
    let inner = raw.strip_prefix('"').and_then(|s| s.strip_suffix('"')).ok_or("mixed quote field")?;
    if inner.contains('"') { return Err("escaped quote field"); }
    Ok(trim(inner))
}

pub fn fields(format: Format, raw: &str) -> Result<Option<Vec<&str>>, &'static str> {
    match format {
        Format::Native => Err("not a foreign format"),
        Format::Delimited { delimiter, .. } => delimited(raw, delimiter).map(Some),
        Format::Markdown => {
            let line = trim(raw);
            if !line.contains('|') || line.chars().filter(|ch| *ch != ' ').all(|ch| matches!(ch, ':' | '-' | '|')) { return Ok(None); }
            let mut values: Vec<_> = line.split('|').map(trim).collect();
            if values.first() == Some(&"") { values.remove(0); }
            if values.last() == Some(&"") { values.pop(); }
            Ok(Some(values))
        }
    }
}
