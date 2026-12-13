//! Projection over scalar semantic values. Text ordering is intentionally delegated
//! to a host implementing the Cello Intl.Collator contract; do not approximate it.
use crate::semantic::ws;
use std::borrow::Cow;
use std::cmp::Ordering;
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug)]
pub enum Scalar<'a> { Blank, Number(f64), Boolean(bool), Text(&'a str) }

pub struct Rule { pub filter: Option<String>, pub sort: Option<String> }

enum Filter { Blank, NotBlank, Compare(&'static str, f64), Exact(String), Contains(String), Wildcard(String) }

fn trim(s: &str) -> &str { s.trim_matches(ws) }

fn parse_filter(s: &str) -> Result<Option<Filter>, &'static str> {
    let q = trim(s);
    if q.is_empty() { return Ok(None); }
    let lower = q.to_lowercase();
    if lower == "is:blank" { return Ok(Some(Filter::Blank)); }
    if lower == "is:notblank" { return Ok(Some(Filter::NotBlank)); }
    for op in [">=", "<=", ">", "<"] {
        if let Some(value) = q.strip_prefix(op) {
            // JS Number also accepts radix notation. Reject rather than approximate it.
            let value = trim(value);
            let n = value.parse::<f64>().map_err(|_| "unsupported numeric filter")?;
            if !n.is_finite() { return Err("unsupported numeric filter"); }
            return Ok(Some(Filter::Compare(op, n)));
        }
    }
    // Rust lowercasing and ECMAScript contextual Greek sigma are not assumed equal.
    if q.contains('Σ') { return Err("contextual Unicode casing requires host"); }
    Ok(Some(if let Some(x) = lower.strip_prefix('=') { Filter::Exact(trim(x).into()) }
        else if lower.contains('*') { Filter::Wildcard(lower) }
        else { Filter::Contains(lower) }))
}

fn display(value: Scalar<'_>) -> Cow<'_, str> {
    match value {
        Scalar::Blank => Cow::Borrowed(""),
        Scalar::Number(n) => Cow::Owned(ryu_js::Buffer::new().format(n).to_owned()),
        Scalar::Boolean(true) => Cow::Borrowed("true"),
        Scalar::Boolean(false) => Cow::Borrowed("false"),
        Scalar::Text(s) => Cow::Borrowed(s),
    }
}

fn blank(v: Scalar<'_>) -> bool { matches!(v, Scalar::Blank) || matches!(v, Scalar::Text(s) if trim(s).is_empty()) }

fn wildcard_part(value: &str, pattern: &str) -> bool {
    let parts: Vec<_> = pattern.split('*').collect();
    if parts.len() == 1 { return value == pattern; }
    let prefix = parts[0];
    let suffix = parts[parts.len()-1];
    if !value.starts_with(prefix) || !value.ends_with(suffix) || prefix.len()+suffix.len()>value.len() { return false; }
    let end = value.len()-suffix.len();
    let mut offset = prefix.len();
    for part in &parts[1..parts.len()-1] {
        let Some(found) = value[offset..end].find(part) else { return false; };
        offset += found+part.len();
    }
    true
}

fn wildcard(value: &str, pattern: &str) -> bool {
    let breaks = |s: &str| s.chars().filter(|c| matches!(c, '\r'|'\n'|'\u{2028}'|'\u{2029}')).collect::<Vec<_>>();
    if breaks(value) != breaks(pattern) { return false; }
    value.split(['\r','\n','\u{2028}','\u{2029}']).zip(pattern.split(['\r','\n','\u{2028}','\u{2029}'])).all(|(v,p)| wildcard_part(v,p))
}

fn matches(value: Scalar<'_>, filter: &Filter) -> Result<bool, &'static str> {
    match filter {
        Filter::Blank => return Ok(blank(value)),
        Filter::NotBlank => return Ok(!blank(value)),
        Filter::Compare(op, operand) => return Ok(match value {
            Scalar::Number(n) => match *op { ">" => n>*operand, ">=" => n>=*operand, "<" => n<*operand, _ => n<=*operand },
            _ => false,
        }),
        _ => {}
    }
    let text = display(value);
    if text.contains('Σ') { return Err("contextual Unicode casing requires host"); }
    let normalized = trim(&text).to_lowercase();
    Ok(match filter {
        Filter::Exact(q) => normalized == *q,
        Filter::Contains(q) => normalized.contains(q),
        Filter::Wildcard(q) => wildcard(&normalized,q),
        _ => unreachable!(),
    })
}

pub fn project<'a>(row_count: usize, header: impl Fn(usize)->bool, value: impl Fn(usize,usize)->Result<Scalar<'a>, &'static str>, rules: &[Rule], ranks: Option<&BTreeMap<String,usize>>) -> Result<(Vec<usize>,usize), &'static str> {
    let mut filters = Vec::new();
    let mut sort = None;
    for (col,rule) in rules.iter().enumerate() {
        if let Some(q) = &rule.filter {
            if let Some(filter) = parse_filter(q)? { filters.push((col,filter)); }
        }
        if sort.is_none() {
            if let Some(direction) = &rule.sort {
                sort = Some((col, match direction.as_str() { "asc"=>false, "desc"=>true, _=>return Err("invalid direction") }));
            }
        }
    }
    let mut output = Vec::with_capacity(row_count);
    let mut section: Vec<(usize,Scalar<'a>)> = Vec::new();
    let mut hidden=0;
    let flush = |section: &mut Vec<(usize,Scalar<'a>)>, output: &mut Vec<usize>| {
        if let Some((_,desc))=sort {
            section.sort_unstable_by(|(ai,a),(bi,b)| {
                let ab=blank(*a); let bb=blank(*b);
                let cmp=if ab||bb { ab.cmp(&bb) } else {
                    let rank=|v:Scalar<'_>| match v { Scalar::Number(_)=>0,Scalar::Boolean(_)=>1,_=>2 };
                    let cmp=rank(*a).cmp(&rank(*b)).then_with(||match (a,b) {
                        (Scalar::Number(a),Scalar::Number(b))=>a.partial_cmp(b).unwrap_or(Ordering::Equal),
                        (Scalar::Boolean(a),Scalar::Boolean(b))=>a.cmp(b),
                        (Scalar::Text(a),Scalar::Text(b))=>ranks.and_then(|r|r.get(*a).zip(r.get(*b))).map_or(Ordering::Equal,|(a,b)|a.cmp(b)),
                        _=>Ordering::Equal,
                    });
                    if desc {cmp.reverse()}else{cmp}
                };
                cmp.then_with(||ai.cmp(bi))
            });
        }
        output.extend(section.drain(..).map(|(i,_)|i));
    };
    for row in 0..row_count {
        if header(row) { flush(&mut section,&mut output);output.push(row);continue; }
        let mut matched=true;
        for (col,filter) in &filters {
            if !matches(value(row,*col)?,filter)? {matched=false;break;}
        }
        if !matched {hidden+=1;continue;}
        let key=if let Some((col,_))=sort {value(row,col)?}else{Scalar::Blank};
        if let Scalar::Text(text)=key {
            if !blank(key) && ranks.is_none_or(|r|!r.contains_key(text)) {return Err("text collation requires host");}
        }
        section.push((row,key));
    }
    flush(&mut section,&mut output);
    Ok((output,hidden))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wildcard_boundaries() {
        assert!(wildcard("aa😀bb","a*bb"));
        assert!(!wildcard("aa\nbb","a*bb"));
        assert!(wildcard("aa\nbb","a*\nb*"));
    }
}
