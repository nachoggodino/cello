//! Lexical line and pipe index, using the public API's UTF-16 offsets.
#[derive(Debug, PartialEq, Eq)]
pub struct Line {
    pub start: usize,
    pub end: usize,
    pub pipes: Vec<usize>,
}

pub fn scan(source: &str) -> Vec<Line> {
    let mut result = Vec::new();
    let mut offset = 0;
    for raw in source.split('\n') {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        let mut end = offset;
        let mut pipes = Vec::new();
        for ch in line.chars() {
            if ch == '|' {
                pipes.push(end);
            }
            end += ch.len_utf16();
        }
        result.push(Line { start: offset, end, pipes });
        offset = end + usize::from(raw.ends_with('\r')) + 1;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unicode_crlf_and_final_empty_line() {
        assert_eq!(
            scan("😀|é|\r\n|x|\n"),
            vec![
                Line { start: 0, end: 5, pipes: vec![2, 4] },
                Line { start: 7, end: 10, pipes: vec![7, 9] },
                Line { start: 11, end: 11, pipes: vec![] }
            ]
        );
    }
}
