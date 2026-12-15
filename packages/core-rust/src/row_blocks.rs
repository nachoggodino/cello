//! Block-level incremental parsing of independent native rows.
//! Reuse the canonical parser rather than introducing a second row grammar.
//! Explicitly restricted to a single sheet, one header and rectangular rows,
//! without inherited defaults, merges, aliases or other stateful directives.
use crate::{document::{OwnedDocument,ScalarEdit},Layout};
#[cfg(test)]
use crate::document::parse_document;
use std::rc::Rc;
#[cfg(test)]
use serde_json::Value;

const BLOCK_ROWS:usize=128;

struct Block{
    prefix_len:usize,
    rows:usize,
    compact:bool,
    parsed:OwnedDocument,
}
impl Block{
    fn data(&self)->&str{&self.parsed.borrow_owner().source[self.prefix_len..]}
}
#[derive(Clone)]
pub(crate) struct RowBlocks{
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
    let parsed=OwnedDocument::parse(source)?;
    if parsed.borrow_dependent().independent_sheet_name().is_none(){return Err("unsupported block semantics");}
    let compact=parsed.borrow_dependent().is_native_compact();
    Ok(Rc::new(Block{prefix_len:prefix.len(),rows:data.lines().count(),compact,parsed}))
}
fn build(source:&str,old:Option<&RowBlocks>)->Result<(String,Vec<Rc<Block>>,usize),&'static str>{
    let (prefix,parts)=split(source)?;
    let previous=old.filter(|o|o.prefix==prefix);
    let mut blocks=Vec::with_capacity(parts.len());
    let mut parsed=0;
    for (i,data) in parts.iter().enumerate(){
        if let Some(old)=previous.and_then(|o|o.blocks.get(i)).filter(|b|b.data()==*data){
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
    /// Plan edits on independent compact blocks with the canonical edit and
    /// semantic postcondition functions. Pretty layout may align across block
    /// boundaries, so it remains on the whole-document path.
    pub(crate) fn edit_compact(&self,edits:&[ScalarEdit<'_>],token:bool)->Result<Option<Self>,&'static str>{
        if !self.blocks.iter().all(|block|block.compact){return Ok(None);}
        let mut groups=std::collections::BTreeMap::<usize,Vec<ScalarEdit<'_>>>::new();
        for edit in edits{
            if edit.sheet!=0||edit.row==0{return Ok(None);}
            let index=(edit.row-1)/BLOCK_ROWS;
            let block=self.blocks.get(index).ok_or("row address")?;
            let row=(edit.row-1)%BLOCK_ROWS+1;
            if row>block.rows{return Err("row address");}
            groups.entry(index).or_default().push(ScalarEdit{sheet:0,row,col:edit.col,replacement:edit.replacement});
        }
        let mut candidate=self.clone();
        candidate.parsed_blocks=0;
        for (index,edits) in groups{
            let old=&self.blocks[index];
            let before=old.parsed.borrow_dependent();
            if let Some(source)=before.edit_source(&edits,Layout::Compact,token)?{
                let parsed=OwnedDocument::parse(source)?;
                let after=parsed.borrow_dependent();
                if !after.matches_edit_update(before,&edits,token)?{return Err("semantic postcondition failed");}
                if !after.is_native_compact()||after.independent_sheet_name().is_none(){return Ok(None);}
                candidate.blocks[index]=Rc::new(Block{prefix_len:old.prefix_len,rows:old.rows,compact:true,parsed});
                candidate.parsed_blocks+=1;
            }
        }
        if candidate.parsed_blocks>0{
            candidate.revision=self.revision.checked_add(1).ok_or("revision exhausted")?;
        }
        Ok(Some(candidate))
    }
    /// Fetch only the requested data rows. Header is row zero; data rows
    /// retain their global viewport indexes across block boundaries.
    pub fn window(&self,start:usize,count:usize,lines:usize)->Result<String,&'static str>{
        if count>1000{return Err("viewport limit");}
        let total=self.row_count();
        if start>total{return Err("viewport start");}
        let end=start.saturating_add(count).min(total);
        let mut out=String::from("[");
        if start==0&&end>0{
            self.blocks[0].parsed.borrow_dependent().append_window_rows(&mut out,0,0,1,0,lines).ok_or("header viewport")?;
        }
        let mut at=start.max(1);
        while at<end{
            let block_index=(at-1)/BLOCK_ROWS;
            let block_start=block_index*BLOCK_ROWS+1;
            let local=at-block_start+1;
            let limit=(block_start+BLOCK_ROWS).min(end);
            let block=self.blocks.get(block_index).ok_or("viewport block")?;
            block.parsed.borrow_dependent().append_window_rows(&mut out,0,local,limit-at,block_start-1,lines+block_start-1).ok_or("local viewport")?;
            at=limit;
        }
        out.push(']');
        Ok(out)
    }
    pub(crate) fn row_count(&self)->usize{
        1+(self.blocks.len()-1)*BLOCK_ROWS+self.blocks.last().unwrap().rows
    }
    pub(crate) fn row_document(&self,row:usize)->(&crate::document::Document<'_>,usize){
        if row==0{return (self.blocks[0].parsed.borrow_dependent(),0);}
        (self.blocks[(row-1)/BLOCK_ROWS].parsed.borrow_dependent(),(row-1)%BLOCK_ROWS+1)
    }
    pub(crate) fn validate_computed(&self,sheet:usize,values:&crate::computed::ComputedValues)->Result<usize,&'static str>{
        let mut total=0;
        for (index,block) in self.blocks.iter().enumerate(){
            total+=block.parsed.borrow_dependent().validate_computed_region(sheet,index*BLOCK_ROWS,usize::from(index>0),values)?;
        }
        Ok(total)
    }
    pub(crate) fn name(&self)->&str{
        self.blocks[0].parsed.borrow_dependent().independent_sheet_name().expect("validated block")
    }
    pub(crate) fn matches_source(&self,source:&str)->bool{
        let Some(mut remaining)=source.strip_prefix(&self.prefix)else{return false;};
        for block in &self.blocks{
            let Some(rest)=remaining.strip_prefix(block.data())else{return false;};
            remaining=rest;
        }
        remaining.is_empty()
    }
    pub(crate) fn append_source(&self,out:&mut String){
        out.push_str(&self.prefix);
        for b in &self.blocks{out.push_str(b.data());}
    }
    #[cfg(test)]
    pub(crate) fn source(&self)->String{
        let mut source=String::new();
        self.append_source(&mut source);
        source
    }
    pub(crate) fn newline_count(&self)->usize{
        self.prefix.bytes().filter(|b|*b==b'\n').count()
            +self.blocks.iter().map(|b|b.data().bytes().filter(|c|*c==b'\n').count()).sum::<usize>()
    }
    pub(crate) fn requires_evaluation_host(&self)->bool{
        self.blocks.iter().any(|b|b.parsed.borrow_dependent().requires_evaluation_host())
    }
    pub(crate) fn write_workbook_sheet(&self,out:&mut String,lines:usize,calculation:bool){
        self.blocks[0].parsed.borrow_dependent().write_workbook_sheet(out,0,calculation,|out|{
            let mut rows=0;
            for (index,block) in self.blocks.iter().enumerate(){
                block.parsed.borrow_dependent().append_workbook_rows(out,0,usize::from(index>0),rows,lines+rows,calculation);
                rows+=block.rows;
            }
        });
    }
    pub(crate) fn write_sheet_map(&self,out:&mut String,offset:usize,lines:usize){
        let prior_width=self.blocks[..self.blocks.len()-1].iter().map(|b|b.data().encode_utf16().count()).sum::<usize>();
        let end=prior_width+self.blocks.last().unwrap().parsed.borrow_dependent().map_end(0);
        self.blocks[0].parsed.borrow_dependent().write_sheet_map(out,0,offset,lines,Some(end),|out|{
            let mut local_offset=offset;
            let mut rows=0;
            for (index,block) in self.blocks.iter().enumerate(){
                block.parsed.borrow_dependent().append_map_rows(out,0,usize::from(index>0),local_offset,lines+rows);
                local_offset+=block.data().encode_utf16().count();
                rows+=block.rows;
            }
        });
    }
    #[cfg(test)]
    pub fn json(&self)->Result<String,&'static str>{
        Ok(crate::document::independent_json(&self.source(),|out|self.write_workbook_sheet(out,0,false),|out|self.write_sheet_map(out,0,0)))
    }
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
        for (start,count) in [(0,2),(127,4),(255,50),(301,2),(300,0)]{
            let actual:Value=serde_json::from_str(&b.window(start,count,0).unwrap()).unwrap();
            let expected:Value=serde_json::from_str(&parse_document(&source).unwrap().window_json(0,start,count).unwrap()).unwrap();
            assert_eq!(actual,expected);
        }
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
