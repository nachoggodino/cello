//! Sheet-granularity incremental parsing with explicit ownership boundaries.
//! Global declarations and unsupported input fail closed. Unchanged sheets are
//! shared, while UTF-16/line rebasing is deferred until a full export is requested.
use crate::document::{OwnedDocument,ScalarEdit};
#[cfg(test)]
use crate::document::parse_document;
use std::rc::Rc;
use std::collections::BTreeSet;
use crate::row_blocks::RowBlocks;
#[cfg(test)]
use serde_json::Value;


enum SheetStorage {
    Whole(OwnedDocument),
    Blocks(RowBlocks),
}
impl SheetStorage {
    fn open(source:&str,old:Option<&Self>)->Result<(Self,usize),&'static str>{
        // Reuse an existing block allocation if the sheet remains eligible.
        // On unsupported stateful syntax, fall back to the same full parser.
        if let Some(Self::Blocks(previous))=old{
            let mut candidate=previous.clone();
            if candidate.replace(candidate.revision(),source).is_ok(){
                let count=candidate.parsed_blocks();
                return Ok((Self::Blocks(candidate),count));
            }
        }
        if let Ok(blocks)=RowBlocks::open(source){
            let count=blocks.parsed_blocks();
            return Ok((Self::Blocks(blocks),count));
        }
        let doc=OwnedDocument::parse(source.to_owned())?;
        if doc.borrow_dependent().independent_sheet_name().is_none(){return Err("sheet is not independent native input");}
        Ok((Self::Whole(doc),0))
    }
    fn name(&self)->&str{
        match self{
            Self::Whole(doc)=>doc.borrow_dependent().independent_sheet_name().expect("validated sheet"),
            Self::Blocks(blocks)=>blocks.name(),
        }
    }
    fn matches_source(&self,source:&str)->bool{
        match self{
            Self::Whole(doc)=>doc.borrow_owner().source==source,
            Self::Blocks(blocks)=>blocks.matches_source(source),
        }
    }
    fn append_source(&self,out:&mut String){
        match self{
            Self::Whole(doc)=>out.push_str(&doc.borrow_owner().source),
            Self::Blocks(blocks)=>blocks.append_source(out),
        }
    }
    fn newline_count(&self)->usize{
        match self{
            Self::Whole(doc)=>doc.borrow_owner().source.bytes().filter(|b|*b==b'\n').count(),
            Self::Blocks(blocks)=>blocks.newline_count()
        }
    }
    fn requires_evaluation_host(&self)->bool{
        match self{Self::Whole(doc)=>doc.borrow_dependent().requires_evaluation_host(),Self::Blocks(blocks)=>blocks.requires_evaluation_host()}
    }
    fn write_workbook_sheet(&self,out:&mut String,lines:usize,calculation:bool){
        match self{
            Self::Whole(doc)=>{
                let doc=doc.borrow_dependent();
                doc.write_workbook_sheet(out,0,calculation,|out|doc.append_workbook_rows(out,0,0,0,lines,calculation));
            }
            Self::Blocks(blocks)=>blocks.write_workbook_sheet(out,lines,calculation),
        }
    }
    fn write_sheet_map(&self,out:&mut String,offset:usize,lines:usize){
        match self{
            Self::Whole(doc)=>{
                let doc=doc.borrow_dependent();
                doc.write_sheet_map(out,0,offset,lines,None,|out|doc.append_map_rows(out,0,0,offset,lines));
            }
            Self::Blocks(blocks)=>blocks.write_sheet_map(out,offset,lines),
        }
    }
    fn window(&self,start:usize,count:usize,lines:usize)->Option<String>{
        match self{
            Self::Whole(doc)=>doc.borrow_dependent().window_at(0,start,count,lines),
            Self::Blocks(blocks)=>blocks.window(start,count,lines).ok(),
        }
    }
    fn projection_row_count(&self)->Result<usize,&'static str>{
        match self{Self::Whole(doc)=>doc.borrow_dependent().projection_row_count(0),Self::Blocks(blocks)=>Ok(blocks.row_count())}
    }
    fn render_row_count(&self)->usize{
        match self{Self::Whole(doc)=>doc.borrow_dependent().render_row_count(),Self::Blocks(blocks)=>blocks.row_count()}
    }
    fn row_document(&self,row:usize)->(&crate::document::Document<'_>,usize){
        match self{Self::Whole(doc)=>(doc.borrow_dependent(),row),Self::Blocks(blocks)=>blocks.row_document(row)}
    }
    fn projection_header(&self,row:usize)->bool{
        let (doc,local)=self.row_document(row);doc.projection_header(0,local)
    }
    fn projection_cell<'a>(&'a self,sheet:usize,row:usize,col:usize,computed:Option<&'a crate::computed::ComputedValues>)->Result<crate::projection::Scalar<'a>,&'static str>{
        let (doc,local)=self.row_document(row);doc.projection_cell(local,sheet,row,col,computed)
    }
    fn validate_computed(&self,sheet:usize,values:&crate::computed::ComputedValues)->Result<usize,&'static str>{
        match self{Self::Whole(doc)=>doc.borrow_dependent().validate_computed_region(sheet,0,0,values),Self::Blocks(blocks)=>blocks.validate_computed(sheet,values)}
    }
    fn block_count(&self)->usize{
        match self{Self::Whole(_)=>0,Self::Blocks(blocks)=>blocks.block_count()}
    }
}
#[derive(Clone)]
pub struct IncrementalDocument {
    sheets:Vec<Rc<SheetStorage>>,
    revision:u32,
    parsed_sheets:usize,
    parsed_blocks:usize,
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


fn build(source:&str,old:&[Rc<SheetStorage>])->Result<(Vec<Rc<SheetStorage>>,usize,usize),&'static str>{
    let mut result=Vec::new();
    let mut names=BTreeSet::new();
    let mut parsed_sheets=0;
    let mut parsed_blocks=0;
    for (index,chunk) in partitions(source)?.into_iter().enumerate(){
        let previous=old.get(index);
        let same=previous.filter(|s|s.matches_source(chunk)).or_else(||old.iter().find(|s|s.matches_source(chunk)));
        let sheet=if let Some(existing)=same{Rc::clone(existing)}
        else{
            parsed_sheets+=1;
            let (storage,count)=SheetStorage::open(chunk,previous.map(|s|s.as_ref()))?;
            parsed_blocks+=count;
            Rc::new(storage)
        };
        if !names.insert(crate::semantic::identity(sheet.name())){return Err("duplicate sheet identity");}
        result.push(sheet);
    }
    Ok((result,parsed_sheets,parsed_blocks))
}

impl IncrementalDocument{
    pub fn open(source:&str)->Result<Self,&'static str>{
        let (sheets,parsed_sheets,parsed_blocks)=build(source,&[])?;
        Ok(Self{sheets,revision:0,parsed_sheets,parsed_blocks})
    }
    pub fn revision(&self)->u32{self.revision}
    pub fn parsed_sheets(&self)->usize{self.parsed_sheets}
    pub fn parsed_blocks(&self)->usize{self.parsed_blocks}
    pub fn block_count(&self)->usize{self.sheets.iter().map(|s|s.block_count()).sum()}
    pub fn sheet_count(&self)->usize{self.sheets.len()}
    pub fn window(&self,sheet:usize,start:usize,count:usize)->Option<String>{
        let lines=self.sheets.get(..sheet)?.iter().map(|s|s.newline_count()).sum();
        self.sheets.get(sheet)?.window(start,count,lines)
    }
    pub(crate) fn edit_compact(&self,edits:&[ScalarEdit<'_>],token:bool)->Result<Option<Self>,&'static str>{
        // Single-sheet compact commands have no cross-sheet formatting scope.
        // Multi-sheet batches continue through the canonical whole-document path.
        let [sheet]=self.sheets.as_slice()else{return Ok(None);};
        let SheetStorage::Blocks(blocks)=sheet.as_ref()else{return Ok(None);};
        let Some(next)=blocks.edit_compact(edits,token)?else{return Ok(None);};
        let parsed_blocks=next.parsed_blocks();
        let changed=parsed_blocks>0;
        let revision=if changed{self.revision.checked_add(1).ok_or("revision exhausted")?}else{self.revision};
        Ok(Some(Self{sheets:vec![Rc::new(SheetStorage::Blocks(next))],revision,parsed_sheets:usize::from(changed),parsed_blocks}))
    }
    pub(crate) fn project_with_values(&self,index:usize,rules:&[crate::projection::Rule],ranks:Option<&std::collections::BTreeMap<String,usize>>,computed:Option<&crate::computed::ComputedValues>)->Result<String,&'static str>{
        let sheet=self.sheets.get(index).ok_or("sheet address")?;
        crate::projection::project_json(sheet.projection_row_count()?,|row|sheet.projection_header(row),
            |row,col|sheet.projection_cell(index,row,col,computed),rules,ranks)
    }
    pub(crate) fn sort_keys_json(&self,index:usize,col:usize,computed:Option<&crate::computed::ComputedValues>)->Result<String,&'static str>{
        let sheet=self.sheets.get(index).ok_or("sheet address")?;
        crate::projection::sort_keys_json(sheet.projection_row_count()?,|row|sheet.projection_header(row),
            |row|sheet.projection_cell(index,row,col,computed))
    }
    pub(crate) fn render_body(&self,computed:Option<&crate::computed::ComputedValues>,interactive:bool,hosted:bool)->Result<String,&'static str>{
        if let Some(values)=computed{self.validate_computed(values)?;}
        let mut tabs=String::new();let mut sections=String::new();
        for (index,sheet) in self.sheets.iter().enumerate(){
            let (doc,_)=sheet.row_document(0);
            doc.render_partition(index,sheet.render_row_count(),|row|{let (doc,local)=sheet.row_document(row);doc.render_row(local)},computed,interactive,hosted,&mut tabs,&mut sections)?;
        }
        Ok(crate::semantic::Workbook::render_envelope(tabs,sections,hosted))
    }
    pub(crate) fn validate_computed(&self,values:&crate::computed::ComputedValues)->Result<(),&'static str>{
        let mut total=0;
        for (index,sheet) in self.sheets.iter().enumerate(){total+=sheet.validate_computed(index,values)?;}
        if total!=values.len(){return Err("unexpected computed address");}
        Ok(())
    }
    pub(crate) fn saved_rules(&self,index:usize,view:usize)->Result<Vec<crate::projection::Rule>,&'static str>{
        let sheet=self.sheets.get(index).ok_or("sheet address")?;
        let (doc,_)=sheet.row_document(0);
        doc.saved_rules(0,view)
    }
    pub fn source(&self)->String{
        let mut source=String::new();
        for sheet in &self.sheets{sheet.append_source(&mut source);}
        source
    }
    pub fn replace(&mut self,expected:u32,source:&str)->Result<(),&'static str>{
        if expected!=self.revision{return Err("stale revision");}
        let (sheets,parsed_sheets,parsed_blocks)=build(source,&self.sheets)?;
        if self.sheets.len()==sheets.len()&&self.sheets.iter().zip(&sheets).all(|(a,b)|Rc::ptr_eq(a,b)){
            self.parsed_sheets=0;self.parsed_blocks=0;return Ok(());
        }
        let revision=self.revision.checked_add(1).ok_or("revision exhausted")?;
        self.sheets=sheets;self.parsed_sheets=parsed_sheets;self.parsed_blocks=parsed_blocks;self.revision=revision;Ok(())
    }
    /// Export only the evaluator/renderer input; omit source text and maps.
    pub fn workbook_json(&self)->String{
        let mut out=String::new();
        crate::document::write_independent_workbook(&mut out,|out|self.write_workbook_sheets(out,false));
        out
    }
    pub(crate) fn visual_metadata_json(&self)->String{
        crate::semantic::visual_metadata_envelope(|out|out.push_str("[]"),|out|{
            for (i,sheet) in self.sheets.iter().enumerate(){
                if i>0{out.push(',');}
                let (doc,_)=sheet.row_document(0);
                doc.write_visual_sheet(out,0,sheet.render_row_count());
            }
        })
    }
    pub(crate) fn summary_json(&self)->String{
        crate::semantic::summary_envelope(false,|out|out.push_str("[]"),|out|{
            for (i,sheet) in self.sheets.iter().enumerate(){
                if i>0{out.push(',');}
                let (doc,_)=sheet.row_document(0);
                doc.write_sheet_summary(out,0);
            }
        })
    }
    pub(crate) fn write_calculation_cell(&self,out:&mut String,sheet:usize,row:usize,col:usize)->Option<()>{
        let sheet=self.sheets.get(sheet)?;
        if row>=sheet.render_row_count(){return None;}
        let (doc,local)=sheet.row_document(row);
        doc.write_calculation_cell(out,0,local,col,row)
    }
    pub(crate) fn calculation_json(&self)->String{
        // Independent partitions have no ambiguous identities.
        crate::semantic::calculation_envelope(false,self.sheets.iter().any(|sheet|sheet.requires_evaluation_host()),|out|self.write_workbook_sheets(out,true),||{
            let index:Vec<_>=self.sheets.iter().map(|sheet|{
                let (doc,_)=sheet.row_document(0);
                doc.formula_index(sheet.render_row_count(),|row|{let (doc,local)=sheet.row_document(row);doc.render_row(local)})
            }).collect();
            let mut translations=crate::formula::Translation::new();
            for (i,sheet) in self.sheets.iter().enumerate(){
                crate::semantic::Workbook::translate_sheet(i,sheet.render_row_count(),|row|{let (doc,local)=sheet.row_document(row);doc.render_row(local)},&index,&mut translations);
            }
            translations
        })
    }
    fn write_workbook_sheets(&self,out:&mut String,calculation:bool){
        let mut lines=0;
        for (i,sheet) in self.sheets.iter().enumerate(){
            if i>0{out.push(',');}
            sheet.write_workbook_sheet(out,lines,calculation);
            lines+=sheet.newline_count();
        }
    }
    /// Export the ordinary full-document contract, with coordinate rebasing
    /// only at the host boundary rather than during each incremental update.
    pub fn json(&self)->Result<String,&'static str>{
        let mut source=String::new();
        let mut offsets=Vec::with_capacity(self.sheets.len());
        let(mut offset,mut lines)=(0,0);
        for sheet in &self.sheets{
            offsets.push((offset,lines));
            let start=source.len();
            sheet.append_source(&mut source);
            let text=&source[start..];
            offset+=text.encode_utf16().count();
            lines+=text.bytes().filter(|b|*b==b'\n').count();
        }
        Ok(crate::document::independent_json(&source,|out|{
            for (i,(sheet,(_,lines))) in self.sheets.iter().zip(&offsets).enumerate(){
                if i>0{out.push(',');}
                sheet.write_workbook_sheet(out,*lines,false);
            }
        },|out|{
            for (i,(sheet,(offset,lines))) in self.sheets.iter().zip(&offsets).enumerate(){
                if i>0{out.push(',');}
                sheet.write_sheet_map(out,*offset,*lines);
            }
        }))
    }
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

#[cfg(test)]
mod adaptive_tests{
    use super::*;
    #[test]
    fn block_and_whole_sheets_share_one_model_and_fallback(){
        let plain=format!("@sheet A\n@header | X | Y |\n{}\n",(0..300).map(|i|format!("| {i} | 2 |")).collect::<Vec<_>>().join("\n"));
        let source=format!("{plain}@sheet B\n| 1 | < |");
        let mut doc=IncrementalDocument::open(&source).unwrap();
        assert_eq!(doc.block_count(),3);
        let parity=|d:&IncrementalDocument,source:&str|{
            let actual:Value=serde_json::from_str(&d.json().unwrap()).unwrap();
            let expected:Value=serde_json::from_str(&parse_document(source).unwrap().json()).unwrap();
            assert_eq!(actual,expected);
        };
        parity(&doc,&source);
        let next=source.replace("| 150 |","| 😀 |");
        doc.replace(0,&next).unwrap();
        assert_eq!(doc.parsed_sheets(),1);
        assert_eq!(doc.parsed_blocks(),1);
        parity(&doc,&next);
        let merged=next.replace("| 151 | 2 |","| ^ | 2 |");
        doc.replace(1,&merged).unwrap();
        assert_eq!(doc.block_count(),0);
        parity(&doc,&merged);
        doc.replace(2,&next).unwrap();
        assert_eq!(doc.block_count(),3);
        parity(&doc,&next);
    }
}
