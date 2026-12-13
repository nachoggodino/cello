//! Sheet-granularity incremental parsing with explicit ownership boundaries.
//! Global declarations and unsupported input fail closed. Unchanged sheets are
//! shared, while UTF-16/line rebasing is deferred until a full export is requested.
use crate::document::{Document,parse_document};
use std::rc::Rc;
use std::collections::{BTreeMap,BTreeSet};
use self_cell::self_cell;
use serde_json::Value;

self_cell!(
    struct ParsedSheet {
        owner: String,
        #[covariant]
        dependent: Document,
    }
);

pub struct IncrementalDocument {
    sheets:Vec<Rc<ParsedSheet>>,
    revision:u32,
    parsed_sheets:usize,
}

fn partitions(source:&str)->Result<Vec<&str>,&'static str>{
    let mut starts=Vec::new();
    let mut offset=0;
    for raw in source.split_inclusive('\n'){
        let line=raw.trim_matches(crate::semantic::ws);
        if crate::semantic::alias_declaration(line).is_some(){return Err("global aliases require full parser");}
        if crate::semantic::declaration(line).is_some(){starts.push(offset);}
        else if starts.is_empty()&&!line.is_empty()&&!line.starts_with("//"){return Err("implicit sheet requires full parser");}
        offset+=raw.len();
    }
    if starts.is_empty(){return Err("no explicit sheet");}
    starts[0]=0;
    starts.push(source.len());
    Ok(starts.windows(2).map(|p|&source[p[0]..p[1]]).collect())
}

fn build(source:&str,old:&[Rc<ParsedSheet>])->Result<(Vec<Rc<ParsedSheet>>,usize),&'static str>{
    let mut by_text=BTreeMap::new();
    for sheet in old{by_text.insert(sheet.borrow_owner().as_str(),Rc::clone(sheet));}
    let mut result=Vec::new();
    let mut names=BTreeSet::new();
    let mut parsed=0;
    for chunk in partitions(source)?{
        let sheet=if let Some(existing)=by_text.get(chunk){Rc::clone(existing)}
        else{
            parsed+=1;
            Rc::new(ParsedSheet::try_new(chunk.to_owned(),|s|parse_document(s))?)
        };
        let name=sheet.borrow_dependent().independent_sheet_name().ok_or("sheet is not independent native input")?;
        if !names.insert(crate::semantic::identity(name)){return Err("duplicate sheet identity");}
        result.push(sheet);
    }
    Ok((result,parsed))
}

impl IncrementalDocument{
    pub fn open(source:&str)->Result<Self,&'static str>{
        let (sheets,parsed_sheets)=build(source,&[])?;
        Ok(Self{sheets,revision:0,parsed_sheets})
    }
    pub fn revision(&self)->u32{self.revision}
    pub fn parsed_sheets(&self)->usize{self.parsed_sheets}
    pub fn sheet_count(&self)->usize{self.sheets.len()}
    pub fn window(&self,sheet:usize,start:usize,count:usize)->Option<String>{
        self.sheets.get(sheet)?.borrow_dependent().window_json(0,start,count)
    }
    pub fn source(&self)->String{
        self.sheets.iter().map(|s|s.borrow_owner().as_str()).collect::<String>()
    }
    pub fn replace(&mut self,expected:u32,source:&str)->Result<(),&'static str>{
        if expected!=self.revision{return Err("stale revision");}
        let (sheets,parsed)=build(source,&self.sheets)?;
        if self.sheets.len()==sheets.len()&&self.sheets.iter().zip(&sheets).all(|(a,b)|Rc::ptr_eq(a,b)){self.parsed_sheets=0;return Ok(());}
        let revision=self.revision.checked_add(1).ok_or("revision exhausted")?;
        self.sheets=sheets;self.parsed_sheets=parsed;self.revision=revision;Ok(())
    }
    /// Export the ordinary full-document contract. Local source maps remain
    /// unchanged; rebasing offsets and line numbers happens only here.
    pub fn json(&self)->Result<String,&'static str>{
        let mut sheets=Vec::new();
        let mut maps=Vec::new();
        let mut offset=0;
        let mut lines=0;
        for sheet in &self.sheets{
            let mut local:Value=serde_json::from_str(&sheet.borrow_dependent().json()).map_err(|_|"local JSON")?;
            let mut ast=local["workbook"]["sheets"].as_array_mut().ok_or("sheet export")?.pop().ok_or("sheet export")?;
            for row in ast["rows"].as_array_mut().ok_or("row export")?{
                rebase_number(&mut row["sourceLine"],lines)?;
            }
            let mut map=local["sourceMap"]["sheets"].as_array_mut().ok_or("map export")?.pop().ok_or("map export")?;
            rebase_map(&mut map,offset,lines)?;
            sheets.push(ast);maps.push(map);
            offset+=sheet.borrow_owner().encode_utf16().count();
            lines+=sheet.borrow_owner().bytes().filter(|b|*b==b'\n').count();
        }
        serde_json::to_string(&serde_json::json!({"source":self.source(),"workbook":{"version":"1.0","aliases":[],"diagnostics":[],"sheets":sheets},"sourceMap":{"sheets":maps},"dependencies":[]})).map_err(|_|"incremental export")
    }
}

fn rebase_number(value:&mut Value,offset:usize)->Result<(),&'static str>{
    let n=value.as_u64().ok_or("invalid coordinate")?;
    *value=Value::from(n.checked_add(offset as u64).ok_or("coordinate overflow")?);
    Ok(())
}
fn rebase_map(value:&mut Value,offset:usize,lines:usize)->Result<(),&'static str>{
    match value{
        Value::Array(values)=>for v in values{rebase_map(v,offset,lines)?;},
        Value::Object(obj)=>{
            for (key,v) in obj{
                match key.as_str(){
                    "start"|"end"=>rebase_number(v,offset)?,
                    "line"=>rebase_number(v,lines)?,
                    _=>rebase_map(v,offset,lines)?,
                }
            }
        }
        _=>{}
    }
    Ok(())
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn exact_rebase_and_atomic_reuse(){
        let source="// prefix\r\n@sheet A\r\n@header | X | Y |\r\n| 😀 | 2 |\r\n\r\n@sheet B\r\n| =1+2 |\r\n@sheet C\r\n| x |";
        let mut doc=IncrementalDocument::open(source).unwrap();
        let assert_parity=|doc:&IncrementalDocument,source:&str|{
            let a:Value=serde_json::from_str(&doc.json().unwrap()).unwrap();
            let b:Value=serde_json::from_str(&parse_document(source).unwrap().json()).unwrap();
            assert_eq!(a,b);
        };
        assert_parity(&doc,source);
        let next=source.replace("😀","café").replace("| café | 2 |","| café | 2 |\r\n| z | 3 |");
        doc.replace(0,&next).unwrap();
        assert_eq!(doc.parsed_sheets(),1);
        assert_parity(&doc,&next);
        assert!(doc.replace(0,source).is_err());
        assert!(doc.replace(1,"@sheet X\n|1|\n@sheet X\n|2|").is_err());
        assert_eq!(doc.revision(),1);
        assert_eq!(doc.source(),next);
        doc.replace(1,source).unwrap();
        assert_eq!(doc.parsed_sheets(),1);
        assert_parity(&doc,source);
    }
}
