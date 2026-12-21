//! Retained document and optimistic revision contract. Owns source and borrowed
//! semantic data without copying every token or exposing internal pointers.
use crate::{document::{Document, OwnedDocument, ScalarEdit}, incremental::IncrementalDocument, Layout};
use std::{borrow::Cow,fmt::Write};
use crate::{document::structure::Operation,formula::structural::Axis};

/// Exactly one live semantic representation. Incremental storage is an
/// optimization of the same session, not a second editor or shadow workbook.
enum Storage {
    Full(OwnedDocument),
    Partitioned(IncrementalDocument),
}
impl Storage {
    fn parse(source:String,prefer_incremental:bool,previous:Option<&Self>)->Result<Self,&'static str>{
        // A retained revision may remove or restore an already authorized
        // dependency during visual history; it cannot grant a new path.
        if let Some(Self::Full(previous))=previous{
            let inputs=&previous.borrow_owner().inputs;
            let external=&inputs.external;
            if !external.is_empty(){
                let paths=crate::semantic::external_request_paths(&source)?;
                if paths.iter().any(|path|!external.iter().any(|input|{
                    use crate::foreign::OwnedExternalInput::*;
                    match input{Loaded{path:authorized,..}|Failed{path:authorized,..}=>authorized.as_str()==*path}
                })){return Err("external capability set changed");}
                return Ok(Self::Full(OwnedDocument::parse_shared_inputs(source,inputs.clone())?));
            }
            if inputs.policy!=crate::semantic::DEFAULT_POLICY{
                return Ok(Self::Full(OwnedDocument::parse_shared_inputs(source,inputs.clone())?));
            }
        }
        if prefer_incremental {
            let incremental=match previous {
                Some(Self::Partitioned(document))=>{
                    let mut candidate=document.clone();
                    candidate.replace(candidate.revision(),&source).map(|_|candidate)
                }
                _=>IncrementalDocument::open(&source),
            };
            if let Ok(document)=incremental{return Ok(Self::Partitioned(document));}
        }
        Ok(Self::Full(OwnedDocument::parse(source)?))
    }
    fn source(&self)->Cow<'_,str>{
        match self{
            Self::Full(document)=>Cow::Borrowed(document.borrow_owner().source.as_str()),
            Self::Partitioned(document)=>Cow::Owned(document.source()),
        }
    }
    fn workbook_json(&self)->String{
        match self{Self::Full(doc)=>doc.borrow_dependent().workbook_json(),Self::Partitioned(doc)=>doc.workbook_json()}
    }
    fn visual_metadata_json(&self)->String{
        match self{Self::Full(doc)=>doc.borrow_dependent().visual_metadata_json(),Self::Partitioned(doc)=>doc.visual_metadata_json()}
    }
    fn summary_json(&self)->String{
        match self{Self::Full(doc)=>doc.borrow_dependent().summary_json(),Self::Partitioned(doc)=>doc.summary_json()}
    }
    fn write_calculation_cell(&self,out:&mut String,sheet:usize,row:usize,col:usize)->Option<()>{
        match self{
            Self::Full(doc)=>doc.borrow_dependent().write_calculation_cell(out,sheet,row,col,row),
            Self::Partitioned(doc)=>doc.write_calculation_cell(out,sheet,row,col)
        }
    }
    fn calculation_json(&self)->String{
        match self{Self::Full(doc)=>doc.borrow_dependent().calculation_json(),Self::Partitioned(doc)=>doc.calculation_json()}
    }
    fn json(&self)->Result<String,&'static str>{
        match self{Self::Full(doc)=>Ok(doc.borrow_dependent().json()),Self::Partitioned(doc)=>doc.json()}
    }
    fn project_with_values(&self,sheet:usize,rules:&[crate::projection::Rule],ranks:Option<&std::collections::BTreeMap<String,usize>>,computed:Option<&crate::computed::ComputedValues>)->Result<String,&'static str>{
        match self{Self::Full(doc)=>doc.borrow_dependent().project_with_values(sheet,rules,ranks,computed),Self::Partitioned(doc)=>doc.project_with_values(sheet,rules,ranks,computed)}
    }
    fn sort_keys_json(&self,sheet:usize,col:usize,computed:Option<&crate::computed::ComputedValues>)->Result<String,&'static str>{
        match self{Self::Full(doc)=>doc.borrow_dependent().sort_keys_json(sheet,col,computed),Self::Partitioned(doc)=>doc.sort_keys_json(sheet,col,computed)}
    }
    fn validate_computed(&self,values:&crate::computed::ComputedValues)->Result<(),&'static str>{
        match self{Self::Full(doc)=>doc.borrow_dependent().validate_computed(values),Self::Partitioned(doc)=>doc.validate_computed(values)}
    }
    fn saved_rules(&self,sheet:usize,view:usize)->Result<Vec<crate::projection::Rule>,&'static str>{
        match self{Self::Full(doc)=>doc.borrow_dependent().saved_rules(sheet,view),Self::Partitioned(doc)=>doc.saved_rules(sheet,view)}
    }
    fn full(&self)->Result<&Document<'_>,&'static str>{
        match self{Self::Full(document)=>Ok(document.borrow_dependent()),_=>Err("full document required")}
    }
    fn window(&self,sheet:usize,start:usize,count:usize)->Option<String>{
        match self{
            Self::Full(document)=>document.borrow_dependent().window_json(sheet,start,count),
            Self::Partitioned(document)=>document.window(sheet,start,count),
        }
    }
    fn parsed_blocks(&self)->usize{
        match self{Self::Partitioned(document)=>document.parsed_blocks(),Self::Full(_)=>0}
    }
}
pub use crate::history::HistoryMode;
use crate::history::History;
#[cfg(test)]
use crate::history::Change;

pub struct Session {
    document: Storage,
    prefer_incremental:bool,
    last_parsed_blocks:usize,
    revision: u32,
    history: Option<History>,
    collation: Option<CollationCache>,
    computed: Option<crate::computed::ComputedValues>,
    // Only the last verified literal mutation is eligible for a calculation delta.
    scalar_delta: Option<(u32,Vec<(usize,usize,usize)>)>,
}

impl Session {
    pub fn open(source:String)->Result<Self,&'static str>{Self::open_mode(source,false)}
    pub fn open_incremental(source:String)->Result<Self,&'static str>{Self::open_mode(source,true)}
    fn open_mode(source:String,prefer_incremental:bool)->Result<Self,&'static str>{
        let document=Storage::parse(source,prefer_incremental,None)?;
        Self::from_storage(document,prefer_incremental)
    }
    pub(crate) fn open_external(source:String,external:Vec<crate::foreign::OwnedExternalInput>)->Result<Self,&'static str>{
        Self::open_inputs(source,crate::foreign::DocumentInputs{external,policy:Default::default()})
    }
    pub(crate) fn open_inputs(source:String,inputs:crate::foreign::DocumentInputs)->Result<Self,&'static str>{
        let detach=!inputs.external.is_empty();
        let document=Storage::Full(OwnedDocument::parse_shared_inputs(source,std::sync::Arc::new(inputs))?);
        let mut session=Self::from_storage(document,false)?;
        if detach{session.detach_history();}
        Ok(session)
    }
    fn from_storage(document:Storage,prefer_incremental:bool)->Result<Self,&'static str>{
        let last_parsed_blocks=document.parsed_blocks();
        Ok(Self {
            document,
            prefer_incremental,
            last_parsed_blocks,
            revision: 0,
            history: Some(History::new(100)?),
            collation: None,
            computed: None,
            scalar_delta: None,
        })
    }

    pub fn source(&self)->Cow<'_,str>{self.document.source()}
    pub fn revision(&self)->u32{self.revision}
    /// Export the current revision without reparsing or promoting storage.
    pub fn snapshot_json(&self)->Result<String,&'static str>{self.document.json()}
    pub fn workbook_json(&self)->String{self.document.workbook_json()}
    pub fn calculation_json(&self)->String{self.document.calculation_json()}
    pub fn calculation_delta_json(&self,base:u32)->Option<String>{
        let (previous,addresses)=self.scalar_delta.as_ref()?;
        if *previous!=base||base.checked_add(1)!=Some(self.revision){return None;}
        let mut out=format!(r#"{{"base":{},"revision":{},"cells":["#,base,self.revision);
        for (i,&(sheet,row,col)) in addresses.iter().enumerate(){
            if i>0{out.push(',');}
            write!(out,r#"{{"sheet":{},"cell":"#,sheet).unwrap();
            self.document.write_calculation_cell(&mut out,sheet,row,col)?;
            out.push('}');
        }
        out.push_str("]}");
        Some(out)
    }
    pub fn summary_json(&self)->String{self.document.summary_json()}
    pub fn visual_metadata_json(&self)->String{self.document.visual_metadata_json()}
    pub fn parsed_blocks(&self)->usize{self.last_parsed_blocks}
    pub fn window(&self,sheet:usize,start:usize,count:usize)->Option<String>{
        self.document.window(sheet,start,count)
    }
    // Commands and global semantic queries use the canonical full model
    // until the partitioned storage supports their exact postconditions.
    // Promotion discards partitions without changing semantic revision.
    fn ensure_full(&mut self)->Result<(),&'static str>{
        if matches!(&self.document,Storage::Partitioned(_)){
            let full=OwnedDocument::parse(self.source().into_owned())?;
            self.document=Storage::Full(full);
            self.last_parsed_blocks=0;
        }
        Ok(())
    }

    fn prepare(&self, expected:u32,source:String)->Result<Option<(Storage,u32)>,&'static str>{
        if expected != self.revision { return Err("stale revision"); }
        if self.source().as_ref()==source.as_str(){return Ok(None);}
        let revision = self.revision.checked_add(1).ok_or("revision exhausted")?;
        let document=Storage::parse(source,self.prefer_incremental,Some(&self.document))?;
        Ok(Some((document,revision)))
    }

    fn install(&mut self,document:Storage,revision:u32){
        self.last_parsed_blocks=document.parsed_blocks();
        self.document=document;
        self.revision = revision;
        self.collation = None;
        self.computed = None;
        self.scalar_delta = None;
    }

    /// Browser composition hosts can own the same delta engine separately
    /// from speculative parsing/commands. Never retain two history stacks.
    pub fn detach_history(&mut self){self.history=None;}
    fn clear_history(&mut self){if let Some(h)=&mut self.history{h.clear();}}
    pub fn history_depth(&self,mode:HistoryMode)->(usize,usize){self.history.as_ref().map_or((0,0),|h|h.depth(mode))}
    pub fn set_history_limit(&mut self,limit:usize)->Result<(),&'static str>{self.history.as_mut().ok_or("history detached")?.set_limit(limit)}
    pub fn history_bytes(&self)->usize{self.history.as_ref().map_or(0,History::bytes)}

    /// External replacement resets both mode histories, like the existing editor.
    pub fn replace(&mut self, expected: u32, source: String) -> Result<(), &'static str> {
        if let Some((document, revision)) = self.prepare(expected, source)? {
            self.install(document, revision);
            self.clear_history();
        }else{self.last_parsed_blocks=0;}
        Ok(())
    }

    /// Source typing/formatting uses the same canonical storage and delta
    /// history as visual editing. A matching group composes the prior delta.
    pub fn set_source(&mut self,expected:u32,source:String,merge:bool,group:Option<&str>)->Result<(),&'static str>{
        let Some((document,revision))=self.prepare(expected,source)?else{self.last_parsed_blocks=0;return Ok(());};
        self.record_change(document,revision,HistoryMode::Source,merge,group)
    }

    /// An isolated native transaction shares the immutable external capability
    /// set and publishes at most one visual revision/history entry.
    pub(crate) fn command_transaction(&mut self,expected:u32,run:impl FnOnce(&mut Self)->Result<(),&'static str>)->Result<(),&'static str>{
        if expected!=self.revision{return Err("stale revision");}
        let storage=Storage::parse(self.source().into_owned(),self.prefer_incremental,Some(&self.document))?;
        let mut candidate=Self::from_storage(storage,self.prefer_incremental)?;
        candidate.detach_history();
        run(&mut candidate)?;
        self.commit_visual_storage(candidate.document)
    }

    pub(crate) fn has_header(&mut self,sheet:usize)->Result<bool,&'static str>{
        self.ensure_full()?;
        self.document.full()?.has_header(sheet)
    }

    pub(crate) fn merge_cell(&mut self,expected:u32,sheet:usize,row:usize,col:usize,direction:&str,layout:Layout)->Result<(),&'static str>{
        let token=match direction{"left"=>"<","up"=>"^",_=>return Err("invalid merge direction")};
        self.apply_structure(expected,|text,inputs|crate::document::with_geometry_edit(text,inputs,sheet,row,col,token,layout,|next,expected|verified_document(next,expected,inputs)))
    }

    pub fn edit(&mut self, expected: u32, sheet: usize, row: usize, col: usize, value: &str, layout: Layout) -> Result<(), &'static str> {
        self.edit_batch(expected, &[ScalarEdit { sheet, row, col, replacement: value }], layout)
    }

    pub fn edit_cell(&mut self,expected:u32,sheet:usize,row:usize,col:usize,source:&str,mode:u32,layout:Layout)->Result<(),&'static str>{
        if expected!=self.revision{return Err("stale revision");}
        // Keep the fast local path for ordinary, unstyled scalar edits.
        if mode==1&&self.edit(expected,sheet,row,col,source,layout).is_ok(){return Ok(());}
        if mode>2{return Err("invalid content mode");}
        self.ensure_full()?;
        if self.document.full()?.foreign_literal(sheet){
            return self.edit_tokens(expected,&[ScalarEdit{sheet,row,col,replacement:source}],layout);
        }
        if let Ok(replacement)=self.document.full()?.compose_edit(sheet,row,col,source,mode){
            self.edit_tokens(expected,&[ScalarEdit{sheet,row,col,replacement:&replacement}],layout)
        }else{
            let edit=ScalarEdit{sheet,row,col,replacement:source};
            if self.document.full()?.needs_row_edit(&edit){
                let token=self.document.full()?.compose_row_edit(sheet,row,col,source,mode)?;
                self.edit_tokens(expected,&[ScalarEdit{replacement:&token,..edit}],layout)
            }else{
                self.apply_structure(expected,|text,inputs|crate::document::with_geometry_edit(text,inputs,sheet,row,col,source,layout,|next,expected|verified_document(next,expected,inputs)))
            }
        }
    }

    pub fn edit_default(&mut self,expected:u32,sheet:usize,col:usize,value:&str,layout:Layout)->Result<(),&'static str>{
        self.apply_structure(expected,|source,inputs|crate::document::with_default_edit(source,inputs,sheet,col,value,layout,|next,expected|verified_document(next,expected,inputs)))
    }

    pub fn edit_header(&mut self,expected:u32,sheet:usize,columns:&[usize],op:&str,key:&str,value:&str,layout:Layout)->Result<(),&'static str>{
        if columns.len()>1024{return Err("column limit");}
        self.apply_structure(expected,|source,inputs|crate::document::with_header_command(source,inputs,sheet,columns,op,key,value,layout,|next,expected|verified_document(next,expected,inputs)))
    }

    pub fn edit_modifiers(&mut self,expected:u32,addresses:&[(usize,usize,usize)],row_scope:bool,op:&str,key:&str,value:&str,layout:Layout)->Result<(),&'static str>{
        if expected!=self.revision{return Err("stale revision");}
        if addresses.len()>10_000{return Err("batch limit");}
        if row_scope{
            return self.apply_structure(expected,|source,inputs|crate::document::with_row_modifiers(source,inputs,addresses,op,key,value,layout,|next,expected|verified_document(next,expected,inputs)));
        }
        self.ensure_full()?;
        let doc=self.document.full()?;
        if op=="clear"&&addresses.iter().all(|&(sheet,_,_)|doc.foreign_literal(sheet)){
            let edits=addresses.iter().map(|&(sheet,row,col)|ScalarEdit{sheet,row,col,replacement:""}).collect::<Vec<_>>();
            return self.edit_tokens(expected,&edits,layout);
        }
        let tokens=addresses.iter().map(|&(s,r,c)|if op=="clear"{doc.compose_edit(s,r,c,"",2)}else{doc.modifier_token(s,r,c,op,key,value)}).collect::<Result<Vec<_>,_>>()?;
        let edits=addresses.iter().zip(&tokens).map(|(&(sheet,row,col),replacement)|ScalarEdit{sheet,row,col,replacement}).collect::<Vec<_>>();
        self.edit_tokens(expected,&edits,layout)
    }

    pub fn edit_batch(&mut self, expected: u32, edits: &[ScalarEdit<'_>], layout: Layout) -> Result<(), &'static str> {
        self.edit_batch_kind(expected,edits,layout,false)?;
        if self.revision!=expected && edits.len()<=1024{
            self.scalar_delta=Some((expected,edits.iter().map(|e|(e.sheet,e.row,e.col)).collect()));
        }
        Ok(())
    }

    /// Complete cell-source tokens, not evaluated formula values. This uses
    /// the same parser and history path, with a stricter provenance boundary.
    pub fn edit_tokens(&mut self,expected:u32,edits:&[ScalarEdit<'_>],layout:Layout)->Result<(),&'static str>{
        self.edit_batch_kind(expected,edits,layout,true)
    }

    fn edit_batch_kind(&mut self, expected: u32, edits: &[ScalarEdit<'_>], layout: Layout, token:bool) -> Result<(), &'static str> {
        if expected != self.revision { return Err("stale revision"); }
        if edits.len()>10_000{return Err("batch limit");}
        if edits.is_empty(){self.last_parsed_blocks=0;return Ok(());}
        if matches!(layout,Layout::Compact){
            if let Storage::Partitioned(partitioned)=&self.document{
                if let Some(candidate)=partitioned.edit_compact(edits,token)?{
                    if candidate.parsed_blocks()==0{self.last_parsed_blocks=0;return Ok(());}
                    return self.commit_visual_storage(Storage::Partitioned(candidate));
                }
            }
        }
        self.ensure_full()?;
        let before=self.document.full()?;
        if before.ambiguous_identity(){return Err("ambiguous workbook identity");}
        if token&&edits.iter().all(|e|before.foreign_literal(e.sheet)){
            return self.apply_structure(expected,|source,inputs|crate::document::with_foreign_rows(source,inputs,edits,|next,expected|verified_document(next,expected,inputs)));
        }
        if token&&edits.iter().any(|e|before.needs_row_edit(e)){
            return self.apply_structure(expected,|source,inputs|crate::document::with_native_row_edits(source,inputs,edits,layout,|next,expected|verified_persisted(next,expected,inputs)));
        }
        let next=before.edit_source(edits,layout,token)?;
        if let Some(next)=next{
            // Reuse the exact immutable, host-authorized inputs for a local
            // visual mutation. The postcondition checks all imported cells too.
            let Storage::Full(previous)=&self.document else{return Err("full document required");};
            let document=OwnedDocument::parse_shared_inputs(next,previous.borrow_owner().inputs.clone())?;
            if !document.borrow_dependent().matches_edit_update(before,edits,token)?{return Err("semantic postcondition failed");}
            self.commit_visual(document)?;
        }
        Ok(())
    }

    pub fn undo(&mut self,expected:u32)->Result<bool,&'static str>{self.undo_mode(expected,HistoryMode::Visual)}
    pub fn redo(&mut self,expected:u32)->Result<bool,&'static str>{self.redo_mode(expected,HistoryMode::Visual)}

    pub fn undo_mode(&mut self,expected:u32,mode:HistoryMode)->Result<bool,&'static str>{
        self.move_history(expected,mode,false)
    }
    pub fn redo_mode(&mut self,expected:u32,mode:HistoryMode)->Result<bool,&'static str>{
        self.move_history(expected,mode,true)
    }

    fn move_history(&mut self,expected:u32,mode:HistoryMode,forward:bool)->Result<bool,&'static str>{
        if expected!=self.revision{return Err("stale revision");}
        let Some(history)=self.history.as_ref()else{return Ok(false);};
        let Some(bytes)=history.preview(self.source().as_bytes(),mode,forward)?else{return Ok(false);};
        let source=String::from_utf8(bytes).map_err(|_|"invalid UTF-8 history")?;
        let prepared=self.prepare(expected,source)?;
        let revision=self.revision.checked_add(1).ok_or("revision exhausted")?;
        self.history.as_mut().unwrap().advance(forward);
        if let Some((document,revision))=prepared{self.install(document,revision);}
        else{
            // A typing group may return to its starting text. Undo/redo still
            // consumes that history entry and advances the semantic revision.
            self.revision=revision;self.last_parsed_blocks=0;self.collation=None;self.computed=None;self.scalar_delta=None;
        }
        Ok(true)
    }

}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_edits_preserve_external_inputs_and_reject_imported_cells() {
        let source="@sheet Data [csv]\n-> data.csv\n@sheet Local\n| 1 | 2 |";
        let mut session=Session::open_external(source.into(),vec![crate::foreign::OwnedExternalInput::Loaded{
            path:"data.csv".into(),resolved_path:"/workspace/data.csv".into(),text:"amount\n8\n".into(),
        }]).unwrap();
        let imported=session.window(0,0,2).unwrap();
        assert!(session.edit(0,0,1,0,"9",Layout::Compact).is_err());
        let invalid=[ScalarEdit{sheet:1,row:0,col:0,replacement:"3"},ScalarEdit{sheet:0,row:1,col:0,replacement:"9"}];
        assert!(session.edit_tokens(0,&invalid,Layout::Compact).is_err());
        assert_eq!(session.revision(),0);
        assert_eq!(session.source(),source);
        session.edit(0,1,0,0,"3",Layout::Compact).unwrap();
        assert_eq!(session.revision(),1);
        assert_eq!(session.window(0,0,2).unwrap(),imported);
        session.edit_tokens(1,&[ScalarEdit{sheet:1,row:0,col:1,replacement:"=SUM(Data!amount[*])"}],Layout::Compact).unwrap();
        assert_eq!(session.revision(),2);
        assert_eq!(session.window(0,0,2).unwrap(),imported);
        assert!(session.source().contains("-> data.csv"));
        assert!(session.source().contains("=SUM(Data!amount[*])"));
        session.insert_row(2,1,Some(0),Layout::Compact).unwrap();
        assert_eq!(session.revision(),3);
        assert_eq!(session.window(0,0,2).unwrap(),imported);
        session.append_sheet(3,Layout::Compact).unwrap();
        assert_eq!(session.revision(),4);
        assert_eq!(session.window(0,0,2).unwrap(),imported);
        let next=session.source().replace("@sheet Local","@sheet Report");
        session.replace(4,next).unwrap();
        assert_eq!(session.window(0,0,2).unwrap(),imported);
        assert!(session.replace(5,session.source().replace("data.csv","other.csv")).is_err());
        assert_eq!(session.revision(),5);
        let before=session.source().into_owned();
        session.replace(5,"@sheet Local".into()).unwrap();
        assert_eq!(session.revision(),6);
        session.replace(6,before).unwrap();
        assert_eq!(session.window(0,0,2).unwrap(),imported);
    }

    #[test]
    fn revisions_and_failed_edits_are_atomic() {
        let mut session = Session::open("@sheet S\n@header | A |\n| 1 |".into()).unwrap();
        assert_eq!(session.revision(), 0);
        assert!(session.edit(1, 0, 1, 0, "2", Layout::Compact).is_err());
        assert!(session.edit(0, 0, 1, 0, "^", Layout::Compact).is_err());
        assert_eq!(session.revision(), 0);
        session.edit(0, 0, 1, 0, "2", Layout::Compact).unwrap();
        assert_eq!(session.revision(), 1);
        assert_eq!(session.source(), "@sheet S\n@header |A|\n|2|");
        assert!(session.window(0, 1, 1).unwrap().contains("\"raw\":\"2\""));
        assert!(session.replace(1, "@sheet S [csv]\n-> missing.csv".into()).is_err());
        assert_eq!(session.revision(), 1);
        assert!(session.window(0, 0, 1001).is_none());
    }
}

#[cfg(test)]
mod batch_tests {
    use super::*;
    #[test]
    fn batch_history_and_atomic_failure() {
        let source = "@sheet S\r\n@header | A | B |\r\n| 😀 | 2 |\r\n// preserve\r\n| 3 | 4 |";
        let mut session = Session::open(source.into()).unwrap();
        let edits = [
            ScalarEdit { sheet: 0, row: 1, col: 0, replacement: "é" },
            ScalarEdit { sheet: 0, row: 2, col: 1, replacement: "9" },
        ];
        session.edit_batch(0, &edits, Layout::Compact).unwrap();
        let edited = session.source().into_owned();
        assert_eq!(session.revision(), 1);
        assert!(edited.contains("// preserve\r\n"));
        assert!(session.edit_batch(1, &[edits[0], edits[0]], Layout::Compact).is_err());
        assert_eq!(session.source(), edited);
        assert!(session.undo(0).is_err());
        assert!(session.undo(1).unwrap());
        assert_eq!(session.source(), source);
        assert_eq!(session.revision(), 2);
        assert!(session.redo(2).unwrap());
        assert_eq!(session.source(), edited);
        assert_eq!(session.revision(), 3);
    }
}

impl Session {
    pub fn projection_json(&mut self,sheet:usize,rules:&[crate::projection::Rule])->Result<String,&'static str>{self.document.project_with_values(sheet,rules,None,None)}
    pub fn saved_projection_json(&mut self,sheet:usize,view:usize)->Result<String,&'static str>{
        self.document.project_with_values(sheet,&self.document.saved_rules(sheet,view)?,None,None)
    }
}

#[cfg(test)]
mod delta_tests {
    use super::*;
    #[test]
    fn grouped_source_history_and_mode_switches_are_atomic(){
        use HistoryMode::*;
        let initial="@sheet S\n|😀|";
        let a="@sheet S\n|é|";
        let b="@sheet S\n|東京|";
        let mut session=Session::open(initial.into()).unwrap();
        session.set_history_limit(2).unwrap();
        session.set_source(0,a.into(),false,Some("typing")).unwrap();
        session.set_source(1,b.into(),true,Some("typing")).unwrap();
        assert_eq!(session.history_depth(Source),(1,0));
        assert_eq!(session.history_depth(Visual),(0,0));
        assert!(!session.undo_mode(2,Visual).unwrap());
        assert!(session.undo_mode(2,Source).unwrap());
        assert_eq!(session.source(),initial);
        assert!(session.redo_mode(3,Source).unwrap());
        assert_eq!(session.source(),b);
        assert!(session.set_source(0,a.into(),false,None).is_err());
        assert!(session.set_source(4,"@sheet X [csv]\n-> missing.csv".into(),false,None).is_err());
        assert_eq!(session.revision(),4);
        assert_eq!(session.history_depth(Source),(1,0));
        session.edit(4,0,0,0,"9",Layout::Compact).unwrap();
        assert_eq!(session.history_depth(Source),(0,0));
        assert_eq!(session.history_depth(Visual),(1,0));
        assert!(session.undo(5).unwrap());
        assert_eq!(session.source(),b);
        session.set_source(6,a.into(),false,Some("return")).unwrap();
        session.set_source(7,b.into(),true,Some("return")).unwrap();
        assert_eq!(session.history_depth(Source),(1,0));
        assert!(session.undo_mode(8,Source).unwrap());
        assert_eq!(session.source(),b);
        assert_eq!(session.revision(),9);
        assert!(session.redo_mode(9,Source).unwrap());
        assert_eq!(session.revision(),10);
        session.replace(10,initial.into()).unwrap();
        assert_eq!(session.history_depth(Source),(0,0));
        assert_eq!(session.history_depth(Visual),(0,0));
    }
    #[test]
    fn reversible_unicode_and_history_bound() {
        for (a,b) in [("a😀z","a😎z"),("é","e"),("","😀"),("abc","ab"),("xéx","yéy"),("a\r\nb","a\r\n😀b")] {
            let change=Change::between(a.as_bytes(),b.as_bytes());
            assert_eq!(change.apply(a.as_bytes(),true).unwrap(),b.as_bytes());
            assert_eq!(change.apply(b.as_bytes(),false).unwrap(),a.as_bytes());
        }
        let original="@sheet S\n|1|";
        let mut session=Session::open(original.into()).unwrap();
        for i in 0..105 {
            let next=if i%2==0{"2"}else{"1"};
            session.edit(session.revision(),0,0,0,next,Layout::Compact).unwrap();
        }
        assert_eq!(session.history_depth(HistoryMode::Visual).0,100);
        assert_eq!(session.history_bytes(),200);
        for _ in 0..100 {assert!(session.undo(session.revision()).unwrap());}
        assert!(!session.undo(session.revision()).unwrap());
        assert_eq!(session.history_bytes(),200);
        for _ in 0..100 {assert!(session.redo(session.revision()).unwrap());}
        assert!(!session.redo(session.revision()).unwrap());
        session.undo(session.revision()).unwrap();
        session.edit(session.revision(),0,0,0,"9",Layout::Compact).unwrap();
        assert!(!session.redo(session.revision()).unwrap());
    }
}

impl Session {

    pub fn projection_with_ranks(&mut self,sheet:usize,rules:&[crate::projection::Rule],ranks:&std::collections::BTreeMap<String,usize>)->Result<String,&'static str>{self.document.project_with_values(sheet,rules,Some(ranks),None)}
    pub fn sort_keys_json(&mut self,sheet:usize,col:usize,evaluated:bool)->Result<String,&'static str>{
        let computed=if evaluated{Some(self.computed.as_ref().ok_or("computed snapshot not supplied")?)}else{None};
        self.document.sort_keys_json(sheet,col,computed)
    }
    pub fn saved_rules_json(&mut self,sheet:usize,view:usize)->Result<String,&'static str>{crate::projection::rules_json(&self.document.saved_rules(sheet,view)?)}
}

struct CollationCache {
    sheet: usize,
    col: usize,
    evaluated:bool,
    ranks: std::collections::BTreeMap<String,usize>,
}

impl Session {
    /// Retain the active sort column's host-computed ranks for this revision.
    /// A failed projection never publishes a replacement cache.
    pub fn project_cached(&mut self,expected:u32,sheet:usize,rules:&[crate::projection::Rule],ranks:Option<std::collections::BTreeMap<String,usize>>,evaluated:bool)->Result<String,&'static str>{
        if expected!=self.revision{return Err("stale revision");}
        let col=rules.iter().position(|r|r.sort.is_some()).ok_or("missing sort")?;
        let computed=if evaluated{Some(self.computed.as_ref().ok_or("computed snapshot not supplied")?)}else{None};
        if let Some(ranks)=ranks{
            let result=self.document.project_with_values(sheet,rules,Some(&ranks),computed)?;
            self.collation=Some(CollationCache{sheet,col,evaluated,ranks});
            return Ok(result);
        }
        let cached=self.collation.as_ref().filter(|c|c.sheet==sheet&&c.col==col&&c.evaluated==evaluated).ok_or("sort ranks not cached")?;
        self.document.project_with_values(sheet,rules,Some(&cached.ranks),computed)
    }
}

#[cfg(test)]
mod partitioned_projection_tests{
    use super::*;
    use crate::projection::Rule;
    #[test]
    fn computed_and_collated_projections_do_not_promote_blocks(){
        let source=format!("@sheet A\n| =1 |\n@sheet B\n@header |Name|Value|\n{}",(0..300).map(|i|format!("|Item {}|=1+1|",i%10)).collect::<Vec<_>>().join("\n"));
        let mut full=Session::open(source.clone()).unwrap();
        let mut partitioned=Session::open_incremental(source).unwrap();
        let mut values=crate::computed::ComputedValues::new();
        values.insert((0,0,0),serde_json::json!(1));
        for row in 1..=300{values.insert((1,row,1),serde_json::json!(row));}
        let mut invalid=values.clone();invalid.remove(&(1,129,1));invalid.insert((1,301,1),serde_json::json!(2));
        assert!(partitioned.set_computed(0,invalid).is_err());
        full.set_computed(0,values.clone()).unwrap();
        partitioned.set_computed(0,values).unwrap();
        let rules=[Rule{filter:None,sort:Some("asc".into())},Rule{filter:Some(">128".into()),sort:None}];
        let keys=partitioned.sort_keys_json(1,0,true).unwrap();
        assert_eq!(keys,full.sort_keys_json(1,0,true).unwrap());
        let keys:Vec<String>=serde_json::from_str(&keys).unwrap();
        let ranks=keys.into_iter().enumerate().map(|(i,k)|(k,i)).collect::<std::collections::BTreeMap<_,_>>();
        assert_eq!(partitioned.project_cached(0,1,&rules,Some(ranks.clone()),true).unwrap(),full.project_cached(0,1,&rules,Some(ranks),true).unwrap());
        assert_eq!(partitioned.project_cached(0,1,&rules,None,true).unwrap(),full.project_cached(0,1,&rules,None,true).unwrap());
        for (interactive,hosted) in [(false,false),(true,false),(true,true)]{
            assert_eq!(partitioned.render_body(true,interactive,hosted).unwrap(),full.render_body(true,interactive,hosted).unwrap());
        }
        assert!(matches!(&partitioned.document,Storage::Partitioned(_)));
    }
}

#[cfg(test)]
mod collation_cache_tests {
    use super::*;
    use crate::projection::Rule;
    #[test]
    fn cache_is_revision_and_column_bound() {
        let mut s=Session::open("@sheet S\n| b | 2 |\n| a | 1 |".into()).unwrap();
        let rules=[Rule{sort:Some("asc".into()),filter:None}];
        let ranks=[("a".to_owned(),0),("b".to_owned(),1)].into_iter().collect();
        let result=s.project_cached(0,0,&rules,Some(ranks),false).unwrap();
        assert_eq!(s.project_cached(0,0,&rules,None,false).unwrap(),result);
        let other=[Rule{sort:None,filter:None},Rule{sort:Some("asc".into()),filter:None}];
        assert!(s.project_cached(0,0,&other,None,false).is_err());
        s.edit(0,0,0,0,"c",Layout::Compact).unwrap();
        assert!(s.project_cached(0,0,&rules,None,false).is_err());
        assert!(s.project_cached(1,0,&rules,None,false).is_err());
        assert!(s.undo(1).unwrap());
        assert!(s.project_cached(2,0,&rules,None,false).is_err());
    }
}

impl Session {
    pub(crate) fn structure(&mut self,expected:u32,sheet:usize,op:Operation,layout:Layout)->Result<(),&'static str>{
        self.apply_structure(expected,|source,inputs|{
            crate::document::structure::apply(source,inputs,sheet,op,layout)
        })
    }
    pub fn insert_row(&mut self,expected:u32,sheet:usize,after:Option<usize>,layout:Layout)->Result<(),&'static str>{
        self.structure(expected,sheet,Operation::Insert(Axis::Row,after),layout)
    }
}


impl Session{
    pub fn set_computed(&mut self,expected:u32,values:crate::computed::ComputedValues)->Result<(),&'static str>{
        if expected!=self.revision{return Err("stale revision");}
        self.document.validate_computed(&values)?;
        self.computed=Some(values);
        self.collation=None;
        Ok(())
    }

    pub fn project_evaluated(&mut self,sheet:usize,rules:&[crate::projection::Rule])->Result<String,&'static str>{
        let values=self.computed.as_ref().ok_or("computed snapshot not supplied")?;
        self.document.project_with_values(sheet,rules,None,Some(values))
    }
}

impl Session{
    fn apply_structure(&mut self,expected:u32,build:impl FnOnce(&str,&std::sync::Arc<crate::foreign::DocumentInputs>)->Result<OwnedDocument,&'static str>)->Result<(),&'static str>{
        if expected!=self.revision{return Err("stale revision");}
        let empty=Default::default();
        let external=match &self.document{
            Storage::Full(doc)=>{
                if doc.borrow_dependent().ambiguous_identity(){return Err("ambiguous workbook identity");}
                &doc.borrow_owner().inputs
            },
            Storage::Partitioned(_)=>&empty
        };
        let document=build(self.source().as_ref(),external)?;
        self.commit_visual(document)
    }
    fn commit_visual(&mut self,document:OwnedDocument)->Result<(),&'static str>{
        self.commit_visual_storage(Storage::Full(document))
    }
    fn commit_visual_storage(&mut self,document:Storage)->Result<(),&'static str>{
        if self.source()==document.source(){return Ok(());}
        let revision=self.revision.checked_add(1).ok_or("revision exhausted")?;
        self.record_change(document,revision,HistoryMode::Visual,false,None)
    }

    fn record_change(&mut self,document:Storage,revision:u32,mode:HistoryMode,merge:bool,group:Option<&str>)->Result<(),&'static str>{
        if let Some(history)=&mut self.history{
            let before=self.document.source();
            let after=document.source();
            history.record(before.as_bytes(),after.as_bytes(),mode,merge,group.map(str::as_bytes))?;
        }
        self.install(document,revision);
        Ok(())
    }
    pub fn save_view(&mut self,expected:u32,sheet:usize,name:&str,rules:&[crate::projection::Rule],layout:Layout)->Result<(),&'static str>{
        self.apply_structure(expected,|source,inputs|crate::document::with_save_view(source,inputs,sheet,name,rules,layout,|next,expected|verified_document(next,expected,inputs)))
    }
    pub fn set_sheet_layout(&mut self,expected:u32,sheet:usize,columns:Option<Option<&'static str>>,rows:Option<Option<&'static str>>)->Result<(),&'static str>{
        self.set_sheet_layout_with_layout(expected,sheet,columns,rows,Layout::Compact)
    }
    pub fn set_sheet_layout_with_layout(&mut self,expected:u32,sheet:usize,columns:Option<Option<&'static str>>,rows:Option<Option<&'static str>>,layout:Layout)->Result<(),&'static str>{
        self.apply_structure(expected,|source,inputs|crate::document::with_sheet_layout(source,inputs,sheet,columns,rows,layout,|next,expected|verified_document(next,expected,inputs)))
    }
    pub fn rename_sheet(&mut self,expected:u32,sheet:usize,name:&str)->Result<(),&'static str>{
        self.rename_sheet_with_layout(expected,sheet,name,Layout::Compact)
    }
    pub fn rename_sheet_with_layout(&mut self,expected:u32,sheet:usize,name:&str,layout:Layout)->Result<(),&'static str>{
        self.apply_structure(expected,|source,inputs|crate::document::with_rename(source,inputs,sheet,name,layout,|next,expected|verified_document(next,expected,inputs)))
    }
    pub fn insert_column(&mut self,expected:u32,sheet:usize,after:Option<usize>,layout:Layout)->Result<(),&'static str>{
        self.structure(expected,sheet,Operation::Insert(Axis::Column,after),layout)
    }
}

fn verified_persisted(next:String,expected:&crate::semantic::Workbook<'_>,inputs:&std::sync::Arc<crate::foreign::DocumentInputs>)->Result<OwnedDocument,&'static str>{
    let doc=OwnedDocument::parse_shared_inputs(next,inputs.clone())?;
    if !doc.borrow_dependent().matches_persisted(expected){return Err("structural postcondition failed");}
    Ok(doc)
}

fn verified_document(next:String,expected:&crate::semantic::Workbook<'_>,external:&std::sync::Arc<crate::foreign::DocumentInputs>)->Result<OwnedDocument,&'static str>{
    let doc=OwnedDocument::parse_shared_inputs(next,external.clone())?;
    if !doc.borrow_dependent().matches_workbook(expected){return Err("structural postcondition failed");}
    Ok(doc)
}

impl Session{
    pub fn append_sheet(&mut self,expected:u32,layout:Layout)->Result<(),&'static str>{
        self.apply_structure(expected,|source,inputs|crate::document::with_append_sheet(source,inputs,layout,|next,expected|verified_document(next,expected,inputs)))
    }
    pub fn remove_sheet(&mut self,expected:u32,sheet:usize,layout:Layout)->Result<(),&'static str>{
        self.apply_structure(expected,|source,inputs|crate::document::with_remove_sheet(source,inputs,sheet,layout,|next,expected|verified_persisted(next,expected,inputs)))
    }
}

impl Session{
    pub fn render_static_body(&mut self,evaluated:bool)->Result<String,&'static str>{
        self.render_body(evaluated,false,false)
    }
    pub fn render_body(&mut self,evaluated:bool,interactive:bool,hosted:bool)->Result<String,&'static str>{
        let values=if evaluated{Some(self.computed.as_ref().ok_or("computed snapshot not supplied")?)}else{None};
        match &self.document{Storage::Full(doc)=>doc.borrow_dependent().render_body(values,interactive,hosted),Storage::Partitioned(doc)=>doc.render_body(values,interactive,hosted)}
    }
}

#[cfg(test)]
mod storage_tests{
    use super::*;
    #[test]
    fn compact_visual_edits_reuse_blocks_and_history(){
        let source=format!("@sheet S\r\n@header |A|B|\r\n{}",(0..300).map(|i|format!("|{i}|😀|")).collect::<Vec<_>>().join("\r\n"));
        let mut full=Session::open(source.clone()).unwrap();
        let mut incremental=Session::open_incremental(source.clone()).unwrap();
        let edits=[ScalarEdit{sheet:0,row:128,col:1,replacement:"é"},ScalarEdit{sheet:0,row:129,col:0,replacement:"=A*2"}];
        full.edit_tokens(0,&edits,Layout::Compact).unwrap();
        incremental.edit_tokens(0,&edits,Layout::Compact).unwrap();
        assert_eq!(incremental.parsed_blocks(),2);
        assert_eq!(incremental.source(),full.source());
        assert_eq!(incremental.window(0,126,6),full.window(0,126,6));
        let changed=incremental.source().into_owned();
        let invalid=[ScalarEdit{sheet:0,row:1,col:0,replacement:"7"},ScalarEdit{sheet:0,row:300,col:0,replacement:"^"}];
        assert!(incremental.edit_tokens(1,&invalid,Layout::Compact).is_err());
        assert_eq!(incremental.source(),changed);
        assert_eq!(incremental.revision(),1);
        assert!(incremental.undo(1).unwrap());
        assert_eq!(incremental.source(),source);
        assert_eq!(incremental.parsed_blocks(),2);
        assert!(incremental.redo(2).unwrap());
        assert_eq!(incremental.source(),changed);
        assert_eq!(incremental.parsed_blocks(),2);
        incremental.edit_tokens(3,&edits,Layout::Compact).unwrap();
        assert_eq!(incremental.revision(),3);
        assert_eq!(incremental.parsed_blocks(),0);
    }

    #[test]
    fn one_session_across_incremental_fallback_and_commands(){
        let source=format!("@sheet S\n@header | A | B |\n{}",(0..300).map(|i|format!("|{i}|2|")).collect::<Vec<_>>().join("\n"));
        let mut session=Session::open_incremental(source.clone()).unwrap();
        assert_eq!(session.parsed_blocks(),3);
        let next=source.replace("|150|2|","|9001|2|");
        session.replace(0,next.clone()).unwrap();
        assert_eq!(session.parsed_blocks(),1);
        assert!(session.window(0,151,1).unwrap().contains("9001"));
        assert_eq!(session.source(),next);
        assert!(session.replace(0,source.clone()).is_err());
        assert_eq!(session.revision(),1);
        // Visual command promotes to the full canonical model, retaining
        // exactly the same revision and undo semantics.
        session.edit(1,0,151,0,"9002",Layout::Compact).unwrap();
        assert_eq!(session.parsed_blocks(),0);
        assert_eq!(session.revision(),2);
        let edited=session.source().into_owned();
        assert!(edited.contains("9002"));
        assert!(session.undo(2).unwrap());
        assert_eq!(session.source(),next);
        assert!(session.redo(3).unwrap());
        assert_eq!(session.source(),edited);
        // Global aliases are valid but not independently partitionable.
        let fallback=format!("@tone important [bold]\n{source}");
        session.replace(4,fallback.clone()).unwrap();
        assert_eq!(session.source(),fallback);
        assert_eq!(session.parsed_blocks(),0);
        assert!(!session.undo(5).unwrap());
        session.replace(5,source.clone()).unwrap();
        assert_eq!(session.parsed_blocks(),3);
        assert_eq!(session.source(),source);
    }
}

#[cfg(test)]
mod cleanup_regressions {
    use super::*;
    #[test]
    fn ambiguous_workbooks_reject_every_visual_edit() {
        let source="@sheet Duplicate\n| A |\n@sheet Duplicate\n| B |";
        let mut session=Session::open_incremental(source.into()).unwrap();
        assert!(session.edit_cell(0,0,0,0,"X",1,Layout::Compact).is_err());
        assert!(session.edit_tokens(0,&[ScalarEdit{sheet:0,row:0,col:0,replacement:"X"}],Layout::Compact).is_err());
        assert_eq!(session.revision(),0);
        assert_eq!(session.source(),source);
    }
    #[test]
    fn json_edits_keep_signed_zero_and_reject_overflow() {
        let mut session=Session::open("@sheet D [json]\n[{\"qty\":5}]".into()).unwrap();
        session.edit_cell(0,0,1,0,"-0",1,Layout::Compact).unwrap();
        assert!(session.source().contains("\"qty\":-0"));
        let workbook:serde_json::Value=serde_json::from_str(&session.workbook_json()).unwrap();
        assert!(workbook["sheets"][0]["rows"][1]["cells"][0]["value"].as_f64().unwrap().is_sign_negative());
        assert!(session.edit_cell(1,0,1,0,"1e999",1,Layout::Compact).is_err());
        assert_eq!(session.revision(),1);
        assert!(session.source().contains("\"qty\":-0"));
        session.edit_cell(1,0,1,0,"0",1,Layout::Compact).unwrap();
        assert!(session.source().contains("\"qty\":0"));
    }
}
