//! Block-level incremental parsing of independent native rows.
//! Reuse the canonical parser rather than introducing a second row grammar.
//! Explicitly restricted to a single sheet, one header and rectangular rows,
//! without inherited defaults, merges, aliases or other stateful directives.
use crate::document::{Document,parse_document};
use std::rc::Rc;
use self_cell::self_cell;
use serde_json::Value;

const BLOCK_ROWS:usize=128;
self_cell!(
    struct ParsedBlock {
        owner:String,
        #[covariant]
        dependent:Document,
    }
);

struct Block{
    data:String,
    parsed:ParsedBlock,
}
pub struct RowBlocks{
    prefix:String,
    blocks:Vec<Rc<Block>>,
    revision:u32,
    parsed_blocks:usize,
}

fn split(source:&str)->Result<(&str,Vec<&str>),&'static str>{
    let mut lines=source.split_inclusive('\n');
    let declaration=lines.next().ok_or("missing declaration")?;
    let header=lines.next().ok_or("missing header")?;
    let decl=declaration.trim_matches(crate::semantic::ws);
    let head=header.trim_matches(crate::semantic::ws);
    if crate::semantic::declaration(decl).is_none()||!head.starts_with("@header ")||!head.ends_with('|')||!header.ends_with('\n'){
        return Err("single explicit sheet and header required");
    }
    let columns=head.bytes().filter(|b|*b==b'|').count().checked_sub(1).ok_or("header width")?;
    if columns==0{return Err("header width");}
    let prefix_len=declaration.len()+header.len();
    let mut start=prefix_len;
    let mut end=start;
    let mut count=0;
    let mut blocks=Vec::new();
    for raw in lines{
        let row=raw.trim_matches(crate::semantic::ws);
        // Reject stateful syntax before any partial parser runs.
        if !row.starts_with('|')||!row.ends_with('|')||row.bytes().filter(|b|*b==b'|').count()!=columns+1||
          row.split('|').any(|c|matches!(c.trim_matches(crate::semantic::ws),"<"|"^")){
            return Err("non-independent data row");
        }
        end+=raw.len();
        count+=1;
        if count==BLOCK_ROWS{blocks.push(&source[start..end]);start=end;count=0;}
    }
    if end>start{blocks.push(&source[start..end]);}
    if blocks.is_empty(){return Err("no data rows");}
    Ok((&source[..prefix_len],blocks))
}
fn parse_block(prefix:&str,data:&str)->Result<Rc<Block>,&'static str>{
    let mut source=String::with_capacity(prefix.len()+data.len());
    source.push_str(prefix);source.push_str(data);
    let parsed=ParsedBlock::try_new(source,|s|parse_document(s))?;
    if parsed.borrow_dependent().independent_sheet_name().is_none(){return Err("unsupported block semantics");}
    Ok(Rc::new(Block{data:data.to_owned(),parsed}))
}
fn build(source:&str,old:Option<&RowBlocks>)->Result<(String,Vec<Rc<Block>>,usize),&'static str>{
    let (prefix,parts)=split(source)?;
    let previous=old.filter(|o|o.prefix==prefix);
    let mut blocks=Vec::with_capacity(parts.len());
    let mut parsed=0;
    for (i,data) in parts.iter().enumerate(){
        if let Some(old)=previous.and_then(|o|o.blocks.get(i)).filter(|b|b.data==*data){
            blocks.push(Rc::clone(old));
        }else{
            blocks.push(parse_block(prefix,data)?);
            parsed+=1;
        }
    }
    Ok((prefix.to_owned(),blocks,parsed))
}

impl RowBlocks{
    pub fn open(source:&str)->Result<Self,&'static str>{
        let (prefix,blocks,parsed_blocks)=build(source,None)?;
        Ok(Self{prefix,blocks,revision:0,parsed_blocks})
    }
    pub fn revision(&self)->u32{self.revision}
    pub fn parsed_blocks(&self)->usize{self.parsed_blocks}
    pub fn block_count(&self)->usize{self.blocks.len()}
    pub fn replace(&mut self,expected:u32,source:&str)->Result<(),&'static str>{
        if self.revision!=expected{return Err("stale revision");}
        let (prefix,blocks,parsed)=build(source,Some(self))?;
        if parsed==0&&blocks.len()==self.blocks.len()&&prefix==self.prefix{self.parsed_blocks=0;return Ok(());}
        let revision=self.revision.checked_add(1).ok_or("revision exhausted")?;
        self.prefix=prefix;self.blocks=blocks;self.revision=revision;self.parsed_blocks=parsed;
        Ok(())
    }
    pub fn source(&self)->String{
        let mut source=self.prefix.clone();
        for b in &self.blocks{source.push_str(&b.data);}
        source
    }
    /// Export only on request. The cached blocks remain borrowed from their
    /// individual source allocations; local indexes and spans are not mutated.
    pub fn json(&self)->Result<String,&'static str>{
        let mut combined:Option<Value>=None;
        let mut offset=0usize;
        let mut rows=0usize;
        for block in &self.blocks{
            let mut local:Value=serde_json::from_str(&block.parsed.borrow_dependent().json()).map_err(|_|"block JSON")?;
            let n=local["workbook"]["sheets"][0]["rows"].as_array().ok_or("row export")?.len().checked_sub(1).ok_or("header row")?;
            if let Some(result)=combined.as_mut(){
                let local_rows=local["workbook"]["sheets"][0]["rows"].as_array_mut().ok_or("rows")?;
                for mut row in local_rows.drain(1..){
                    add(&mut row["index"],rows)?;
                    add(&mut row["sourceLine"],rows)?;
                    for cell in row["cells"].as_array_mut().ok_or("cells")?{add(&mut cell["row"],rows)?;}
                    result["workbook"]["sheets"][0]["rows"].as_array_mut().ok_or("combined rows")?.push(row);
                }
                let map=&mut local["sourceMap"]["sheets"][0];
                for mut row in map["rows"].as_array_mut().ok_or("row maps")?.drain(1..){
                    rebase(&mut row,offset,rows)?;
                    result["sourceMap"]["sheets"][0]["rows"].as_array_mut().ok_or("combined maps")?.push(row);
                }
                add(&mut map["sheetSpan"]["end"],offset)?;
                result["sourceMap"]["sheets"][0]["sheetSpan"]["end"]=map["sheetSpan"]["end"].clone();
            }else{combined=Some(local);}
            offset+=block.data.encode_utf16().count();
            rows+=n;
        }
        let mut result=combined.ok_or("no blocks")?;
        result["source"]=Value::from(self.source());
        serde_json::to_string(&result).map_err(|_|"export")
    }
}
fn add(value:&mut Value,offset:usize)->Result<(),&'static str>{
    let n=value.as_u64().ok_or("coordinate")?;
    *value=Value::from(n.checked_add(offset as u64).ok_or("coordinate overflow")?);
    Ok(())
}
fn rebase(value:&mut Value,offset:usize,lines:usize)->Result<(),&'static str>{
    match value{
        Value::Array(values)=>for v in values{rebase(v,offset,lines)?;},
        Value::Object(obj)=>for (k,v) in obj{
            match k.as_str(){
                "start"|"end"=>add(v,offset)?,
                "line"=>add(v,lines)?,
                _=>rebase(v,offset,lines)?,
            }
        },
        _=>{}
    }
    Ok(())
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn exact_rebase_and_reuse(){
        let source=format!("@sheet S\r\n@header | A | B |\r\n{}",(0..300).map(|i|format!("| {i} | =A*2 |")).collect::<Vec<_>>().join("\r\n"));
        let mut b=RowBlocks::open(&source).unwrap();
        assert_eq!(b.block_count(),3);
        let parity=|b:&RowBlocks,source:&str|assert_eq!(
            serde_json::from_str::<Value>(&b.json().unwrap()).unwrap(),
            serde_json::from_str::<Value>(&parse_document(source).unwrap().json()).unwrap()
        );
        parity(&b,&source);
        let next=source.replace("| 150 |","| 😀 |");
        b.replace(0,&next).unwrap();
        assert_eq!(b.parsed_blocks(),1);
        parity(&b,&next);
        assert!(b.replace(1,&next.replace("| 151 |","| ^ |")).is_err());
        assert_eq!(b.revision(),1);
        assert_eq!(b.source(),next);
        assert!(b.replace(0,&source).is_err());
        b.replace(1,&source).unwrap();
        parity(&b,&source);
        let next=source.replace("@header | A |","@header | Qty |");
        b.replace(2,&next).unwrap();
        assert_eq!(b.parsed_blocks(),3);
        parity(&b,&next);
    }
}
