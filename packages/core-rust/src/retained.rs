//! Retained document and optimistic revision contract. Owns source and borrowed
//! semantic data without copying every token or exposing internal pointers.
use crate::{document::{parse_document, update_scalars, ScalarEdit, Document}, Layout};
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
    past: std::collections::VecDeque<String>,
    future: Vec<String>,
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

    fn push_past(&mut self, source: String) {
        if self.past.len() == 100 { self.past.pop_front(); }
        self.past.push_back(source);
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
        let source = update_scalars(self.source(), edits, layout)?;
        if let Some((document, revision)) = self.prepare(expected, source)? {
            self.push_past(self.source().to_owned());
            self.future.clear();
            self.install(document, revision);
        }
        Ok(())
    }

    pub fn undo(&mut self, expected: u32) -> Result<bool, &'static str> {
        if expected != self.revision { return Err("stale revision"); }
        let Some(source) = self.past.back().cloned() else { return Ok(false); };
        let Some((document, revision)) = self.prepare(expected, source)? else { return Ok(false); };
        self.past.pop_back();
        self.future.push(self.source().to_owned());
        self.install(document, revision);
        Ok(true)
    }

    pub fn redo(&mut self, expected: u32) -> Result<bool, &'static str> {
        if expected != self.revision { return Err("stale revision"); }
        let Some(source) = self.future.last().cloned() else { return Ok(false); };
        let Some((document, revision)) = self.prepare(expected, source)? else { return Ok(false); };
        self.future.pop();
        self.push_past(self.source().to_owned());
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
