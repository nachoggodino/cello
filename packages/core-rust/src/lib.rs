//! Experimental formatter for a deliberately narrow native Cello subset.
//! Not a replacement for parseDocument or the public formatter.
#[derive(Clone, Copy, Debug)]
pub enum Layout {
    Compact,
    Pretty,
}

struct Row<'a> {
    prefix: &'a str,
    cells: Vec<&'a str>,
    ending: &'a str,
}

fn trim(value: &str) -> &str {
    value.trim_matches([' ', '\t'])
}

fn plain(value: &str) -> bool {
    value.bytes().all(|b| {
        b.is_ascii_alphanumeric() || matches!(b, b' ' | b'\t' | b'.' | b'_' | b'-' | b'+')
    })
}

fn flush(rows: &mut Vec<Row<'_>>, output: &mut String, layout: Layout) {
    if rows.is_empty() {
        return;
    }
    let mut prefix_width = 0;
    let mut widths = Vec::new();
    if matches!(layout, Layout::Pretty) {
        for row in rows.iter() {
            prefix_width = prefix_width.max(row.prefix.len());
            if row.cells.len() > widths.len() {
                widths.resize(row.cells.len(), 0usize);
            }
            for (index, cell) in row.cells.iter().enumerate() {
                widths[index] = widths[index].max(cell.len());
            }
        }
    }
    for row in rows.drain(..) {
        output.push_str(row.prefix);
        match layout {
            Layout::Compact => {
                if !row.prefix.is_empty() {
                    output.push(' ');
                }
            }
            Layout::Pretty => {
                if prefix_width > 0 {
                    for _ in row.prefix.len()..=prefix_width {
                        output.push(' ');
                    }
                }
            }
        }
        output.push('|');
        for (index, cell) in row.cells.iter().enumerate() {
            if matches!(layout, Layout::Pretty) {
                output.push(' ');
            }
            output.push_str(cell);
            if matches!(layout, Layout::Pretty) {
                for _ in cell.len()..=widths[index] {
                    output.push(' ');
                }
            }
            output.push('|');
        }
        output.push_str(row.ending);
    }
}

/// Accepts one named native sheet, plain ASCII cells, comments and blank lines.
/// Rejects everything outside that subset rather than silently misformatting.
pub fn format_plain(source: &str, layout: Layout) -> Result<String, &'static str> {
    let mut output = String::with_capacity(source.len());
    let mut rows = Vec::new();
    let mut seen_sheet = false;
    let mut seen_header = false;
    let mut seen_row = false;

    for raw in source.split_inclusive('\n') {
        let (line, ending) = if let Some(line) = raw.strip_suffix("\r\n") {
            (line, "\r\n")
        } else if let Some(line) = raw.strip_suffix('\n') {
            (line, "\n")
        } else {
            (raw, "")
        };
        let content = trim(line);
        if content.is_empty() || content.starts_with("//") {
            flush(&mut rows, &mut output, layout);
            output.push_str(raw);
            continue;
        }
        if let Some(name) = content.strip_prefix("@sheet ") {
            if seen_sheet || trim(name).is_empty() || !plain(name) {
                return Err("unsupported sheet declaration");
            }
            seen_sheet = true;
            flush(&mut rows, &mut output, layout);
            output.push_str(raw);
            continue;
        }
        if !seen_sheet {
            return Err("explicit native sheet required");
        }
        let pipe = content.find('|').ok_or("unsupported line")?;
        let prefix = trim(&content[..pipe]);
        if prefix == "@header" {
            if seen_header || seen_row {
                return Err("unsupported header position");
            }
            seen_header = true;
        } else if !prefix.is_empty() {
            return Err("unsupported row prefix");
        } else {
            seen_row = true;
        }
        let body = content[pipe + 1..]
            .strip_suffix('|')
            .ok_or("missing closing pipe")?;
        let cells: Vec<_> = body.split('|').map(trim).collect();
        if !cells.iter().all(|cell| plain(cell)) {
            return Err("unsupported cell syntax");
        }
        rows.push(Row { prefix, cells, ending });
    }
    flush(&mut rows, &mut output, layout);
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aligns_and_compacts() {
        let input = "@sheet Report\n@header | A | B |\n| 1 | 22 |";
        assert_eq!(
            format_plain(input, Layout::Pretty).unwrap(),
            "@sheet Report\n@header | A | B  |\n        | 1 | 22 |"
        );
        assert_eq!(
            format_plain(input, Layout::Compact).unwrap(),
            "@sheet Report\n@header |A|B|\n|1|22|"
        );
    }

    #[test]
    fn keeps_comments_blank_lines_and_crlf() {
        let input = "// keep\r\n@sheet Report\r\n@header | A | B |\r\n\r\n| 1 | 2 |\r\n";
        let expected = "// keep\r\n@sheet Report\r\n@header |A|B|\r\n\r\n|1|2|\r\n";
        assert_eq!(format_plain(input, Layout::Compact).unwrap(), expected);
    }

    #[test]
    fn rejects_unsupported_grammar() {
        for input in [
            "@sheet Report [csv]\na,b",
            "@sheet Report\n| =SUM(A1) |",
            "@sheet Report\n@defaults | 0 |",
            "@sheet Report\n| quoted \"text\" |",
            "@sheet Report\n| unclosed",
            "@sheet Report\n@sheet Other\n| 1 |",
        ] {
            assert!(format_plain(input, Layout::Pretty).is_err(), "{input}");
        }
    }
}

pub mod scanner;
#[cfg(target_arch = "wasm32")]
mod wasm;

pub mod semantic;

pub mod document;

pub mod retained;

pub mod views;

pub mod foreign;

pub mod projection;

pub mod computed;

pub mod incremental;

pub mod render;

pub mod row_blocks;
