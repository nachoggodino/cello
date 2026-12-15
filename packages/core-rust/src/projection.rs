//! Projection over scalar semantic values. Text ordering is intentionally delegated
//! to a host implementing the Cello Intl.Collator contract; do not approximate it.
use crate::semantic::ws;
#[cfg(not(all(target_arch="wasm32",feature="standalone-projection")))]
use crate::semantic::finite_number;
#[cfg(all(target_arch="wasm32",feature="standalone-projection"))]
use crate::projection_wasm::finite_number;
use std::borrow::Cow;
use std::cmp::Ordering;
use std::collections::BTreeMap;

#[derive(Clone, Debug)]
pub enum Scalar<'a> { Blank, Number(f64), Boolean(bool), Text(Cow<'a,str>) }

pub struct Rule { pub filter: Option<String>, pub sort: Option<String> }

pub(crate) fn rules_from_values(values:&[serde_json::Value])->Option<Vec<Rule>>{
    if values.len()>1024{return None;}
    let mut rules=Vec::with_capacity(values.len());
    for v in values{
        let obj=v.as_object()?;
        let get=|key:&str|match obj.get(key){None=>Ok(None),Some(v)=>v.as_str().map(|s|Some(s.to_owned())).ok_or(())};
        let (Ok(filter),Ok(sort))=(get("filter"),get("sort"))else{return None;};
        rules.push(Rule{filter,sort});
    }
    Some(rules)
}

pub(crate) fn rules_json(rules:&[Rule])->Result<String,&'static str>{
    let objects:Vec<_>=rules.iter().map(|r|{
        let mut obj=serde_json::Map::new();
        if let Some(f)=&r.filter{obj.insert("filter".into(),serde_json::Value::String(f.clone()));}
        if let Some(s)=&r.sort{obj.insert("sort".into(),serde_json::Value::String(s.clone()));}
        serde_json::Value::Object(obj)
    }).collect();
    serde_json::to_string(&objects).map_err(|_|"saved rule serialization")
}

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
            let value=trim(value);
            if value.contains(['\r','\n','\u{2028}','\u{2029}']){break;}
            return Ok(finite_number(value).map(|n|Filter::Compare(op,n)));
        }
    }
    // Rust str::to_lowercase applies contextual final-sigma casing.
    Ok(Some(if let Some(x) = lower.strip_prefix('=') { Filter::Exact(trim(x).into()) }
        else if lower.contains('*') { Filter::Wildcard(lower) }
        else { Filter::Contains(lower) }))
}

pub(crate) fn filter_valid(source:&str)->bool{parse_filter(source).is_ok_and(|f|f.is_some())}

#[cfg(not(all(target_arch="wasm32",feature="standalone-projection")))]
fn number_text(n:f64)->String { ryu_js::Buffer::new().format(n).to_owned() }

#[cfg(all(target_arch="wasm32",feature="standalone-projection"))]
use crate::projection_wasm::number_text;

fn display(value: Scalar<'_>) -> Cow<'_, str> {
    match value {
        Scalar::Blank => Cow::Borrowed(""),
        Scalar::Number(n) => Cow::Owned(number_text(n)),
        Scalar::Boolean(true) => Cow::Borrowed("true"),
        Scalar::Boolean(false) => Cow::Borrowed("false"),
        Scalar::Text(s) => s,
    }
}

fn blank(v: &Scalar<'_>) -> bool { matches!(v, Scalar::Blank) || matches!(v, Scalar::Text(s) if trim(s).is_empty()) }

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
        Filter::Blank => return Ok(blank(&value)),
        Filter::NotBlank => return Ok(!blank(&value)),
        Filter::Compare(op, operand) => return Ok(match value {
            Scalar::Number(n) => match *op { ">" => n>*operand, ">=" => n>=*operand, "<" => n<*operand, _ => n<=*operand },
            _ => false,
        }),
        _ => {}
    }
    let text = display(value);
    let normalized = trim(&text).to_lowercase();
    Ok(match filter {
        Filter::Exact(q) => normalized == *q,
        Filter::Contains(q) => normalized.contains(q),
        Filter::Wildcard(q) => wildcard(&normalized,q),
        _ => unreachable!(),
    })
}

#[derive(Clone, Copy)]
enum SortKey { Blank, Number(f64), Boolean(bool), Text(usize) }
impl SortKey {
    fn new(value:Scalar<'_>,ranks:Option<&BTreeMap<String,usize>>)->Result<Self,&'static str>{
        if blank(&value){return Ok(Self::Blank);}
        Ok(match value{
            Scalar::Blank=>Self::Blank,
            Scalar::Number(n)=>Self::Number(n),
            Scalar::Boolean(b)=>Self::Boolean(b),
            Scalar::Text(s)=>Self::Text(*ranks.and_then(|r|r.get(s.as_ref())).ok_or("text collation requires host")?),
        })
    }
    fn compare(self,other:Self,desc:bool)->Ordering{
        let a=matches!(self,Self::Blank);
        let b=matches!(other,Self::Blank);
        if a||b{return a.cmp(&b);}
        let rank=|v:Self|match v{Self::Number(_)=>0,Self::Boolean(_)=>1,Self::Text(_)=>2,Self::Blank=>3};
        let cmp=rank(self).cmp(&rank(other)).then_with(||match(self,other){
            (Self::Number(a),Self::Number(b))=>a.partial_cmp(&b).unwrap_or(Ordering::Equal),
            (Self::Boolean(a),Self::Boolean(b))=>a.cmp(&b),
            (Self::Text(a),Self::Text(b))=>a.cmp(&b),
            _=>Ordering::Equal,
        });
        if desc{cmp.reverse()}else{cmp}
    }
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
    let mut section: Vec<(usize,SortKey)> = Vec::new();
    let mut hidden=0;
    let flush = |section: &mut Vec<(usize,SortKey)>, output: &mut Vec<usize>| {
        if let Some((_,desc))=sort {
            // Resolve collation ranks once per row, rather than looking them up
            // and trimming strings on every O(n log n) comparison.
            section.sort_unstable_by(|(ai,a),(bi,b)|a.compare(*b,desc).then_with(||ai.cmp(bi)));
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
        let key=if let Some((col,_))=sort {SortKey::new(value(row,col)?,ranks)?}else{SortKey::Blank};
        section.push((row,key));
    }
    flush(&mut section,&mut output);
    Ok((output,hidden))
}

/// Serialize a projection over either full or partitioned row storage.
pub(crate) fn project_json<'a>(count:usize,header:impl Fn(usize)->bool,value:impl Fn(usize,usize)->Result<Scalar<'a>,&'static str>,rules:&[Rule],ranks:Option<&BTreeMap<String,usize>>)->Result<String,&'static str>{
    let (visible,hidden)=project(count,header,value,rules,ranks)?;
    Ok(format!(r#"{{"visibleRowIndices":{},"hiddenRowCount":{hidden}}}"#,serde_json::to_string(&visible).map_err(|_|"projection serialization")?))
}

pub(crate) fn sort_keys_json<'a>(count:usize,header:impl Fn(usize)->bool,value:impl Fn(usize)->Result<Scalar<'a>,&'static str>)->Result<String,&'static str>{
    let mut keys=std::collections::BTreeSet::new();
    for row in 0..count{
        if header(row){continue;}
        if let Scalar::Text(text)=value(row)?{
            if !trim(&text).is_empty(){keys.insert(text);}
        }
    }
    serde_json::to_string(&keys).map_err(|_|"sort keys serialization")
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
