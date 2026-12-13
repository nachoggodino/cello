//! Saved view declarations and exact byte locations for valid native rules.
use crate::semantic::{string, view_name, ws};

#[derive(Debug, PartialEq)]
pub struct Rule {
    pub filter: Option<String>,
    pub sort: Option<&'static str>,
}

#[derive(Debug, PartialEq)]
pub struct View<'a> {
    pub name: &'a str,
    pub default: bool,
    pub columns: Vec<Rule>,
    pub(crate) pipes: Vec<usize>,
    pub(crate) name_offset: usize,
}

fn trim(s: &str) -> &str { s.trim_matches(ws) }

fn marker(line: &str) -> Option<(&'static str, usize)> {
    for name in ["@whereq", "@where", "@sort"] {
        if line.get(..name.len()).is_some_and(|s| s.eq_ignore_ascii_case(name))
            && line[name.len()..].chars().next().is_none_or(|ch| !ch.is_ascii_alphanumeric() && ch != '_') {
            return Some((name, name.len()));
        }
    }
    None
}

// JSON string subset, including standard escapes and valid UTF-16 surrogate pairs.
fn quoted(s: &str) -> Result<(String, usize), &'static str> {
    if !s.starts_with('"') { return Err("expected quoted filter"); }
    let mut output = String::new();
    let mut i = 1;
    while i < s.len() {
        let ch = s[i..].chars().next().ok_or("quoted filter")?;
        i += ch.len_utf8();
        match ch {
            '"' => return Ok((output, i)),
            '\\' => {
                let escaped = s.as_bytes().get(i).copied().ok_or("truncated escape")?;
                i += 1;
                match escaped {
                    b'"' => output.push('"'), b'\\' => output.push('\\'), b'/' => output.push('/'),
                    b'b' => output.push('\u{8}'), b'f' => output.push('\u{c}'), b'n' => output.push('\n'), b'r' => output.push('\r'), b't' => output.push('\t'),
                    b'u' => {
                        let hex = s.get(i..i+4).ok_or("unicode escape")?;
                        let first = u16::from_str_radix(hex, 16).map_err(|_| "unicode escape")?;
                        i += 4;
                        let code = if (0xd800..=0xdbff).contains(&first) {
                            if s.get(i..i+2) != Some("\\u") { return Err("unpaired surrogate"); }
                            i += 2;
                            let second = u16::from_str_radix(s.get(i..i+4).ok_or("unicode escape")?, 16).map_err(|_| "unicode escape")?;
                            i += 4;
                            if !(0xdc00..=0xdfff).contains(&second) { return Err("unpaired surrogate"); }
                            0x10000 + ((u32::from(first)-0xd800)<<10) + u32::from(second)-0xdc00
                        } else { u32::from(first) };
                        output.push(char::from_u32(code).ok_or("unpaired surrogate")?);
                    }
                    _ => return Err("unsupported JSON escape"),
                }
            }
            c if c < '\u{20}' => return Err("invalid control character"),
            c => output.push(c),
        }
    }
    Err("unclosed quoted filter")
}

fn filter_valid(s: &str) -> bool {
    let s = trim(s);
    if s.is_empty() { return false; }
    for op in [">=", "<=", ">", "<"] {
        if let Some(value) = s.strip_prefix(op) {
            return trim(value).parse::<f64>().is_ok_and(f64::is_finite);
        }
    }
    true
}

pub(crate) fn emit_saved_view(name:&str,rules:&[crate::projection::Rule])->Result<String,&'static str>{
    let name=trim(name);
    if name.is_empty()||name.contains(['|','[',']','\r','\n']){return Err("invalid view name");}
    if rules.len()>1024||rules.iter().filter(|r|r.sort.is_some()).count()>1{return Err("invalid view rules");}
    let mut columns=Vec::with_capacity(rules.len());
    for rule in rules{
        let mut parts=Vec::new();
        if let Some(filter)=rule.filter.as_deref().filter(|s|!s.is_empty()){
            if !filter_valid(filter){return Err("invalid filter");}
            let quoted=trim(filter)!=filter||filter.contains(['|','\r','\n'])||filter.char_indices().any(|(i,_)|marker(&filter[i..]).is_some());
            parts.push(if quoted{format!("@whereq {}",serde_json::to_string(filter).map_err(|_|"invalid filter")?)}else{format!("@where {filter}")});
        }
        if let Some(sort)=rule.sort.as_deref(){
            if !matches!(sort,"asc"|"desc"){return Err("invalid sort");}
            parts.push(format!("@sort {sort}"));
        }
        columns.push(parts.join(" "));
    }
    while columns.last().is_some_and(String::is_empty){columns.pop();}
    let text=columns.join(" | ");
    Ok(format!("@view {name} | {text}{}|",if text.is_empty(){""}else{" "}))
}

pub fn parse_view(line: &str) -> Result<Option<View<'_>>, &'static str> {
    let leading = line.len() - line.trim_start_matches(ws).len();
    let content = &line[leading..];
    let Some(tail) = content.strip_prefix("@view") else { return Ok(None); };
    if !tail.is_empty() && !tail.starts_with(ws) { return Ok(None); }
    let first = line.find('|').ok_or("view requires pipes")?;
    let raw_name = &line[leading + 5..first];
    let (name, default) = view_name(raw_name)?;
    let name_offset = leading + 5 + raw_name.len() - raw_name.trim_start_matches(ws).len();
    let end = line.trim_end_matches(ws).len();
    let mut pipes = vec![first];
    let mut columns = Vec::new();
    let mut start = first + 1;
    let mut i = start;
    let mut rule = Rule { filter: None, sort: None };
    let mut sorted = false;
    loop {
        if i >= end || line.as_bytes()[i] == b'|' {
            if !trim(&line[start..i]).is_empty() { return Err("unsupported view rule"); }
            if i < end || start < end || rule.filter.is_some() || rule.sort.is_some() {
                columns.push(rule);
                rule = Rule { filter: None, sort: None };
            }
            if i == end { break; }
            pipes.push(i);
            i += 1;
            start = i;
            continue;
        }
        if let Some((kind, size)) = marker(&line[i..end]) {
            if !trim(&line[start..i]).is_empty() { return Err("unsupported view rule"); }
            i += size;
            if kind == "@whereq" {
                let tail = &line[i..end];
                let quoted_start = tail.trim_start_matches([' ', '\t']);
                if quoted_start.len() == tail.len() { return Err("quoted filter whitespace"); }
                i += tail.len() - quoted_start.len();
                let (value, consumed) = quoted(&line[i..end])?;
                i += consumed;
                if rule.filter.is_some() || !filter_valid(&value) { return Err("invalid or duplicate filter"); }
                rule.filter = Some(value);
                start = i;
                continue;
            }
            let value_start = i;
            while i < end && line.as_bytes()[i] != b'|' && marker(&line[i..end]).is_none() {
                i += line[i..].chars().next().unwrap().len_utf8();
            }
            let value = trim(&line[value_start..i]);
            if kind == "@where" {
                if rule.filter.is_some() || !filter_valid(value) { return Err("invalid or duplicate filter"); }
                rule.filter = Some(value.to_owned());
            } else {
                if sorted { return Err("duplicate view sort"); }
                rule.sort = Some(match value { "asc" => "asc", "desc" => "desc", _ => return Err("invalid sort") });
                sorted = true;
            }
            start = i;
        } else {
            i += line[i..].chars().next().unwrap().len_utf8();
        }
    }
    Ok(Some(View { name, default, columns, pipes, name_offset }))
}

impl View<'_> {
    pub(crate) fn write_json(&self, out: &mut String) {
        out.push_str(r#"{"name":"#); string(out, self.name);
        out.push_str(if self.default { r#","default":true,"columns":["# } else { r#","default":false,"columns":["# });
        for (i, rule) in self.columns.iter().enumerate() {
            if i > 0 { out.push(','); }
            out.push('{');
            if let Some(filter) = &rule.filter {
                out.push_str(r#""filter":"#); string(out, filter);
            }
            if let Some(sort) = rule.sort {
                if rule.filter.is_some() { out.push(','); }
                out.push_str(r#""sort":"#); string(out, sort);
            }
            out.push('}');
        }
        out.push_str("]}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quoted_pipes_and_sort() {
        let view = parse_view(r#"@view A [default] | @whereq "a|b @sort" @sort asc | |"#).unwrap().unwrap();
        assert_eq!(view.columns.len(), 2);
        assert_eq!(view.pipes.len(), 3);
        assert_eq!(view.columns[0].filter.as_deref(), Some("a|b @sort"));
        assert_eq!(view.columns[0].sort, Some("asc"));
    }
}
