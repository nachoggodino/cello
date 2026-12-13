//! Retained document and optimistic revision contract. Owns source and borrowed
//! semantic data without copying every token or exposing internal pointers.
use crate::{document::{parse_document, with_scalar_update, ScalarEdit, Document}, Layout};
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
}

impl Session {
    pub fn open(source: String) -> Result<Self, &'static str> {
        Ok(Self {
            document: OwnedDocument::try_new(source, |source| parse_document(source))?,
            revision: 0,
            past: std::collections::VecDeque::new(),
            future: Vec::new(),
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
        if expected != self.revision { return Err("stale revision"); }
        let document = with_scalar_update(self.source(), edits, layout, |next, expected_workbook| {
            let document = OwnedDocument::try_new(next, |source| parse_document(source))?;
            if !document.borrow_dependent().matches_workbook(expected_workbook) { return Err("semantic postcondition failed"); }
            Ok(document)
        })?;
        if let Some(document) = document {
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
