//! One tolerant saved-view grammar, shared by source parsing, source maps
//! and the strict command emitter.
use crate::semantic::{letter, string, trailing, ws};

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

// Tokenization must recognize the complete quoted lexeme even when the
// JSON escape sequence is invalid. Decoding happens during rule validation.
fn quoted_end(s:&str)->Option<usize>{
    if !s.starts_with('"'){return None;}
    let mut chars=s[1..].char_indices();
    while let Some((i,ch))=chars.next(){
        match ch {
            '"' => return Some(i+2),
            '\\' => {let (_,escaped)=chars.next()?;if matches!(escaped,'\r'|'\n'|'\u{2028}'|'\u{2029}'){return None;}},
            _=>{}
        }
    }
    None
}

fn filter_valid(s: &str) -> bool {
    crate::projection::filter_valid(s)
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

pub(crate) fn is_view(line:&str)->bool{
    line.trim_start_matches(ws).strip_prefix("@view").is_some_and(|tail|tail.is_empty()||tail.starts_with(ws))
}

struct RuleMarker<'a>{
    start:usize,
    end:usize,
    sort:bool,
    literal:Option<&'a str>,
}

fn rule_marker(line:&str,start:usize)->Option<RuleMarker<'_>>{
    let tail=&line[start..];
    let (kind,size)=marker(tail)?;
    if kind=="@whereq"{
        let after=&tail[size..];
        let literal=after.trim_start_matches([' ','\t']);
        if literal.len()==after.len(){return None;}
        let size=quoted_end(literal)?;
        return Some(RuleMarker{start,end:start+tail.len()-literal.len()+size,sort:false,literal:Some(&literal[..size])});
    }
    Some(RuleMarker{start,end:start+size,sort:kind=="@sort",literal:None})
}

fn read_column(line:&str,start:usize,end:usize,markers:&[RuleMarker<'_>],column:&str,sorted:&mut bool,warn:&mut impl FnMut(String))->Rule{
    let mut rule=Rule{filter:None,sort:None};
    let (mut seen_filter,mut seen_sort)=(false,false);
    for (i,marker) in markers.iter().enumerate(){
        let value=trim(&line[marker.end..markers.get(i+1).map_or(end,|m|m.start)]);
        let seen=if marker.sort{&mut seen_sort}else{&mut seen_filter};
        let kind=if marker.sort{"sort"}else{"where"};
        if *seen{warn(format!("Only one @{kind} is allowed in column {column}; the last valid value wins."));}
        *seen=true;
        if marker.sort{
            if matches!(value,"asc"|"desc"){rule.sort=Some(if value=="asc"{"asc"}else{"desc"});}
            else{warn(format!("@sort in column {column} must be asc or desc."));}
        }else{
            let expression=match marker.literal{
                Some(literal) if value.is_empty()=>serde_json::from_str::<String>(literal).ok(),
                Some(_)=>None,
                None=>Some(value.to_owned()),
            };
            if let Some(expression)=expression.filter(|s|!s.is_empty()&&filter_valid(s)){
                rule.filter=Some(expression);
            }else if marker.literal.is_some()||!value.is_empty(){
                warn(format!("Invalid @where expression in column {column}: {}.",marker.literal.unwrap_or(value)));
            }else{warn(format!("@where in column {column} requires an expression."));}
        }
    }
    if markers.is_empty(){
        let token=trim(&line[start..end]);
        if !token.is_empty(){warn(format!("Unknown @view rule in column {column}: {token}."));}
    }
    if rule.sort.is_some(){
        if *sorted{
            warn(format!("Only one @sort is allowed per @view; ignoring the sort in column {column}."));
            rule.sort=None;
        }else{*sorted=true;}
    }
    rule
}

pub(crate) fn parse_view_recover(line:&str,mut warn:impl FnMut(String))->Option<View<'_>>{
    if !is_view(line){return None;}
    let leading=line.len()-line.trim_start_matches(ws).len();
    let prefix_end=leading+5;
    let first=line[prefix_end..].find('|').map(|i|i+prefix_end);
    let raw_name=&line[prefix_end..first.unwrap_or(line.len())];
    let (name,modifiers)=trailing(raw_name,false);
    let Some(first)=first.filter(|_|!name.is_empty())else{
        warn("@view requires a name and a pipe-separated rule row.".to_owned());
        return None;
    };
    let end=line.trim_end_matches(ws).len();
    let mut pipes=vec![first];
    let mut columns=Vec::new();
    let mut sorted=false;
    let mut start=first+1;
    let mut cursor=start;
    let mut markers=Vec::new();
    while cursor<end{
        if line.as_bytes()[cursor]==b'|'{
            columns.push(read_column(line,start,cursor,&markers,&letter(columns.len()+1),&mut sorted,&mut warn));
            pipes.push(cursor);
            start=cursor+1;
            markers.clear();
            cursor=start;
        }else if let Some(marker)=rule_marker(&line[..end],cursor){
            cursor=marker.end;
            markers.push(marker);
        }else{cursor+=line[cursor..].chars().next().unwrap().len_utf8();}
    }
    if start<end{columns.push(read_column(line,start,end,&markers,&letter(columns.len()+1),&mut sorted,&mut warn));}
    let mut default=false;
    for modifier in modifiers{
        if modifier.key=="default"&&modifier.value.is_none(){default=true;}
        else{warn(format!("Unknown @view modifier: [{}].",modifier.raw));}
    }
    let name_offset=prefix_end+raw_name.len()-raw_name.trim_start_matches(ws).len();
    Some(View{name,default,columns,pipes,name_offset})
}

/// Mutating commands reject malformed rules rather than publishing a recovered
/// version. Source parsing uses the tolerant result and its diagnostics.
pub fn parse_view(line:&str)->Result<Option<View<'_>>,&'static str>{
    let mut invalid=false;
    let result=parse_view_recover(line,|_|invalid=true);
    if invalid{Err("invalid view declaration")}else{Ok(result)}
}

impl View<'_> {
    fn meaningful_columns(&self)->&[Rule]{
        let end=self.columns.iter().rposition(|r|r.filter.as_ref().is_some_and(|f|!f.is_empty())||r.sort.is_some()).map_or(0,|i|i+1);
        &self.columns[..end]
    }
    pub(crate) fn same_rules(&self,other:&Self)->bool{
        self.name==other.name&&self.default==other.default&&self.meaningful_columns()==other.meaningful_columns()
    }
    pub(crate) fn insert_column(&mut self,after:Option<usize>)->Result<Option<String>,&'static str>{
        let index=after.map_or(self.columns.len(),|i|(i+1).min(self.columns.len()));
        if index>=self.meaningful_columns().len(){return Ok(None);}
        self.columns.insert(index,Rule{filter:None,sort:None});
        let rules:Vec<_>=self.meaningful_columns().iter().map(|r|crate::projection::Rule{filter:r.filter.clone(),sort:r.sort.map(str::to_owned)}).collect();
        let mut text=emit_saved_view(self.name,&rules)?;
        if self.default{text.insert_str(6+self.name.len()," [default]");}
        Ok(Some(text))
    }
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
