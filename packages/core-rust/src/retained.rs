//! Retained document and optimistic revision contract. Owns source and borrowed
//! semantic data without copying every token or exposing internal pointers.
use crate::{document::{parse_document, ScalarEdit, Document}, Layout};
use self_cell::self_cell;

self_cell!(
    struct OwnedDocument {
        owner: String,

        #[covariant]
        dependent: Document,
    }
);

pub struct Session {
    document: OwnedDocument,
    revision: u32,
    past: std::collections::VecDeque<Change>,
    future: Vec<Change>,
    collation: Option<CollationCache>,
    computed: Option<crate::computed::ComputedValues>,
}

impl Session {
    pub fn open(source: String) -> Result<Self, &'static str> {
        Ok(Self {
            document: OwnedDocument::try_new(source, |source| parse_document(source))?,
            revision: 0,
            past: std::collections::VecDeque::new(),
            future: Vec::new(),
            collation: None,
            computed: None,
        })
    }

    pub fn source(&self) -> &str { self.document.borrow_owner() }
    pub fn revision(&self) -> u32 { self.revision }

    pub fn window(&self, sheet: usize, start: usize, count: usize) -> Option<String> {
        self.document.borrow_dependent().window_json(sheet, start, count)
    }

    fn prepare(&self, expected: u32, source: String) -> Result<Option<(OwnedDocument, u32)>, &'static str> {
        if expected != self.revision { return Err("stale revision"); }
        if self.source() == source { return Ok(None); }
        let revision = self.revision.checked_add(1).ok_or("revision exhausted")?;
        let document = OwnedDocument::try_new(source, |source| parse_document(source))?;
        Ok(Some((document, revision)))
    }

    fn install(&mut self, document: OwnedDocument, revision: u32) {
        self.document = document;
        self.revision = revision;
        self.collation = None;
        self.computed = None;
    }

    fn push_past(&mut self, change: Change) {
        if self.past.len() == 100 { self.past.pop_front(); }
        self.past.push_back(change);
    }

    /// Bytes of changed text retained by visual history (excludes metadata/capacity).
    pub fn history_bytes(&self) -> usize {
        self.past.iter().chain(&self.future).map(|c| c.before.len()+c.after.len()).sum()
    }

    /// External replacement resets visual history, like the existing editor.
    pub fn replace(&mut self, expected: u32, source: String) -> Result<(), &'static str> {
        if let Some((document, revision)) = self.prepare(expected, source)? {
            self.install(document, revision);
            self.past.clear();
            self.future.clear();
        }
        Ok(())
    }

    pub fn edit(&mut self, expected: u32, sheet: usize, row: usize, col: usize, value: &str, layout: Layout) -> Result<(), &'static str> {
        self.edit_batch(expected, &[ScalarEdit { sheet, row, col, replacement: value }], layout)
    }

    pub fn edit_batch(&mut self, expected: u32, edits: &[ScalarEdit<'_>], layout: Layout) -> Result<(), &'static str> {
        self.edit_batch_kind(expected,edits,layout,false)
    }

    /// Complete cell-source tokens, not evaluated formula values. This uses
    /// the same parser and history path, with a stricter provenance boundary.
    pub fn edit_tokens(&mut self,expected:u32,edits:&[ScalarEdit<'_>],layout:Layout)->Result<(),&'static str>{
        self.edit_batch_kind(expected,edits,layout,true)
    }

    fn edit_batch_kind(&mut self, expected: u32, edits: &[ScalarEdit<'_>], layout: Layout, token:bool) -> Result<(), &'static str> {
        if expected != self.revision { return Err("stale revision"); }
        let before=self.document.borrow_dependent();
        let next=before.edit_source(edits,layout,token)?;
        if let Some(next)=next{
            let document=OwnedDocument::try_new(next,|source|parse_document(source))?;
            if !document.borrow_dependent().matches_edit_update(before,edits,token)?{return Err("semantic postcondition failed");}
            if document.borrow_owner() == self.source() { return Ok(()); }
            let revision = self.revision.checked_add(1).ok_or("revision exhausted")?;
            self.push_past(Change::between(self.source(), document.borrow_owner()));
            self.future.clear();
            self.install(document, revision);
        }
        Ok(())
    }

    pub fn undo(&mut self, expected: u32) -> Result<bool, &'static str> {
        if expected != self.revision { return Err("stale revision"); }
        let Some(change) = self.past.back() else { return Ok(false); };
        let source = change.apply(self.source(), false)?;
        let Some((document, revision)) = self.prepare(expected, source)? else { return Ok(false); };
        self.future.push(self.past.pop_back().unwrap());
        self.install(document, revision);
        Ok(true)
    }

    pub fn redo(&mut self, expected: u32) -> Result<bool, &'static str> {
        if expected != self.revision { return Err("stale revision"); }
        let Some(change) = self.future.last() else { return Ok(false); };
        let source = change.apply(self.source(), true)?;
        let Some((document, revision)) = self.prepare(expected, source)? else { return Ok(false); };
        let change = self.future.pop().unwrap();
        self.push_past(change);
        self.install(document, revision);
        Ok(true)
    }

}

#[cfg(test)]
mod tests {
    use super::*;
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
        let edited = session.source().to_owned();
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
    pub fn projection_json(&self,sheet:usize,rules:&[crate::projection::Rule])->Result<String,&'static str>{self.document.borrow_dependent().projection_json(sheet,rules)}
    pub fn saved_projection_json(&self,sheet:usize,view:usize)->Result<String,&'static str>{self.document.borrow_dependent().saved_projection_json(sheet,view)}
}

/// Reversible source delta, bounded to UTF-8 scalar boundaries. The source remains
/// authoritative; applying a delta validates the exact replaced fragment.
struct Change {
    offset: usize,
    before: String,
    after: String,
}
impl Change {
    fn between(before: &str, after: &str) -> Self {
        let mut start = before.as_bytes().iter().zip(after.as_bytes()).take_while(|(a,b)|a==b).count();
        while !before.is_char_boundary(start) || !after.is_char_boundary(start) { start -= 1; }
        let mut suffix = before.as_bytes()[start..].iter().rev().zip(after.as_bytes()[start..].iter().rev()).take_while(|(a,b)|a==b).count();
        while !before.is_char_boundary(before.len()-suffix) || !after.is_char_boundary(after.len()-suffix) { suffix -= 1; }
        Self { offset:start,before:before[start..before.len()-suffix].into(),after:after[start..after.len()-suffix].into() }
    }

    fn apply(&self, source:&str, forward:bool)->Result<String,&'static str>{
        let (old,new)=if forward{(&self.before,&self.after)}else{(&self.after,&self.before)};
        let end=self.offset.checked_add(old.len()).ok_or("history offset")?;
        if source.get(self.offset..end)!=Some(old.as_str()){return Err("history source mismatch");}
        let mut next=String::with_capacity(source.len()-old.len()+new.len());
        next.push_str(&source[..self.offset]);next.push_str(new);next.push_str(&source[end..]);
        Ok(next)
    }
}

#[cfg(test)]
mod delta_tests {
    use super::*;
    #[test]
    fn reversible_unicode_and_history_bound() {
        for (a,b) in [("a😀z","a😎z"),("é","e"),("","😀"),("abc","ab"),("xéx","yéy"),("a\r\nb","a\r\n😀b")] {
            let change=Change::between(a,b);
            assert_eq!(change.apply(a,true).unwrap(),b);
            assert_eq!(change.apply(b,false).unwrap(),a);
        }
        let original="@sheet S\n|1|";
        let mut session=Session::open(original.into()).unwrap();
        for i in 0..105 {
            let next=if i%2==0{"2"}else{"1"};
            session.edit(session.revision(),0,0,0,next,Layout::Compact).unwrap();
        }
        assert_eq!(session.past.len(),100);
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

    pub fn projection_with_ranks(&self,sheet:usize,rules:&[crate::projection::Rule],ranks:&std::collections::BTreeMap<String,usize>)->Result<String,&'static str>{self.document.borrow_dependent().projection_with_ranks(sheet,rules,ranks)}
    pub fn sort_keys_json(&self,sheet:usize,col:usize)->Result<String,&'static str>{self.document.borrow_dependent().sort_keys_json(sheet,col)}
    pub fn saved_rules_json(&self,sheet:usize,view:usize)->Result<String,&'static str>{self.document.borrow_dependent().saved_rules_json(sheet,view)}
}

struct CollationCache {
    sheet: usize,
    col: usize,
    ranks: std::collections::BTreeMap<String,usize>,
}

impl Session {
    /// Retain the active sort column's host-computed ranks for this revision.
    /// A failed projection never publishes a replacement cache.
    pub fn project_cached(&mut self,expected:u32,sheet:usize,rules:&[crate::projection::Rule],ranks:Option<std::collections::BTreeMap<String,usize>>)->Result<String,&'static str>{
        if expected!=self.revision{return Err("stale revision");}
        let col=rules.iter().position(|r|r.sort.is_some()).ok_or("missing sort")?;
        if let Some(ranks)=ranks{
            let result=self.projection_with_ranks(sheet,rules,&ranks)?;
            self.collation=Some(CollationCache{sheet,col,ranks});
            return Ok(result);
        }
        let cached=self.collation.as_ref().filter(|c|c.sheet==sheet&&c.col==col).ok_or("sort ranks not cached")?;
        self.projection_with_ranks(sheet,rules,&cached.ranks)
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
        let result=s.project_cached(0,0,&rules,Some(ranks)).unwrap();
        assert_eq!(s.project_cached(0,0,&rules,None).unwrap(),result);
        let other=[Rule{sort:None,filter:None},Rule{sort:Some("asc".into()),filter:None}];
        assert!(s.project_cached(0,0,&other,None).is_err());
        s.edit(0,0,0,0,"c",Layout::Compact).unwrap();
        assert!(s.project_cached(0,0,&rules,None).is_err());
        assert!(s.project_cached(1,0,&rules,None).is_err());
        assert!(s.undo(1).unwrap());
        assert!(s.project_cached(2,0,&rules,None).is_err());
    }
}

impl Session {
    pub fn insert_row(&mut self,expected:u32,sheet:usize,after:Option<usize>,layout:Layout)->Result<(),&'static str>{
        if expected!=self.revision{return Err("stale revision");}
        let document=crate::document::with_insert_row(self.source(),sheet,after,layout,|next,expected_workbook|{
            let document=OwnedDocument::try_new(next,|source|parse_document(source))?;
            if !document.borrow_dependent().matches_workbook(expected_workbook){return Err("structural postcondition failed");}
            Ok(document)
        })?;
        let revision=self.revision.checked_add(1).ok_or("revision exhausted")?;
        self.push_past(Change::between(self.source(),document.borrow_owner()));
        self.future.clear();self.install(document,revision);
        Ok(())
    }
}


impl Session{
    pub fn set_computed(&mut self,expected:u32,values:crate::computed::ComputedValues)->Result<(),&'static str>{
        if expected!=self.revision{return Err("stale revision");}
        self.document.borrow_dependent().validate_computed(&values)?;
        self.computed=Some(values);
        Ok(())
    }

    pub fn project_evaluated(&self,sheet:usize,rules:&[crate::projection::Rule])->Result<String,&'static str>{
        let values=self.computed.as_ref().ok_or("computed snapshot not supplied")?;
        self.document.borrow_dependent().project_evaluated(sheet,rules,values)
    }
}

impl Session{
    fn apply_structure(&mut self,expected:u32,build:impl FnOnce(&str)->Result<OwnedDocument,&'static str>)->Result<(),&'static str>{
        if expected!=self.revision{return Err("stale revision");}
        let document=build(self.source())?;
        if document.borrow_owner()==self.source(){return Ok(());}
        let revision=self.revision.checked_add(1).ok_or("revision exhausted")?;
        self.push_past(Change::between(self.source(),document.borrow_owner()));
        self.future.clear();self.install(document,revision);
        Ok(())
    }
    pub fn rename_sheet(&mut self,expected:u32,sheet:usize,name:&str)->Result<(),&'static str>{
        self.apply_structure(expected,|source|crate::document::with_rename(source,sheet,name,verified_document))
    }
    pub fn insert_column(&mut self,expected:u32,sheet:usize,after:Option<usize>,layout:Layout)->Result<(),&'static str>{
        self.apply_structure(expected,|source|crate::document::with_insert_column(source,sheet,after,layout,verified_document))
    }
}

fn verified_document(next:String,expected:&crate::semantic::Workbook<'_>)->Result<OwnedDocument,&'static str>{
    let doc=OwnedDocument::try_new(next,|s|parse_document(s))?;
    if !doc.borrow_dependent().matches_workbook(expected){return Err("structural postcondition failed");}
    Ok(doc)
}

impl Session{
    pub fn append_sheet(&mut self,expected:u32,layout:Layout)->Result<(),&'static str>{
        self.apply_structure(expected,|source|crate::document::with_append_sheet(source,layout,verified_document))
    }
    pub fn remove_sheet(&mut self,expected:u32,sheet:usize,layout:Layout)->Result<(),&'static str>{
        self.apply_structure(expected,|source|crate::document::with_remove_sheet(source,sheet,layout,verified_document))
    }
}

impl Session{
    pub fn render_static_body(&self,evaluated:bool)->Result<String,&'static str>{
        let values=if evaluated{Some(self.computed.as_ref().ok_or("computed snapshot not supplied")?)}else{None};
        self.document.borrow_dependent().render_static_body(values)
    }
}
