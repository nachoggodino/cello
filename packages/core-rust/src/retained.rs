//! Retained document and optimistic revision contract. Owns source and borrowed
//! semantic data without copying every token or exposing internal pointers.
use crate::{document::{parse_document, update_scalar, Document}, Layout};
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
}

impl Session {
    pub fn open(source: String) -> Result<Self, &'static str> {
        Ok(Self {
            document: OwnedDocument::try_new(source, |source| parse_document(source))?,
            revision: 0,
        })
    }

    pub fn source(&self) -> &str { self.document.borrow_owner() }
    pub fn revision(&self) -> u32 { self.revision }

    pub fn window(&self, sheet: usize, start: usize, count: usize) -> Option<String> {
        self.document.borrow_dependent().window_json(sheet, start, count)
    }

    pub fn replace(&mut self, expected: u32, source: String) -> Result<(), &'static str> {
        if expected != self.revision { return Err("stale revision"); }
        if self.source() == source { return Ok(()); }
        let revision = self.revision.checked_add(1).ok_or("revision exhausted")?;
        let document = OwnedDocument::try_new(source, |source| parse_document(source))?;
        self.document = document;
        self.revision = revision;
        Ok(())
    }

    pub fn edit(&mut self, expected: u32, sheet: usize, row: usize, col: usize, value: &str, layout: Layout) -> Result<(), &'static str> {
        if expected != self.revision { return Err("stale revision"); }
        let source = update_scalar(self.source(), sheet, row, col, value, layout)?;
        self.replace(expected, source)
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
        assert!(session.replace(1, "@sheet S [json]\n[]".into()).is_err());
        assert_eq!(session.revision(), 1);
        assert!(session.window(0, 0, 1001).is_none());
    }
}
