//! Rewrite authored reference tokens without expanding dynamic named totals.
use super::{column, name_end, quoted_end, reference, replace, word, Span};

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Axis {
    Row,
    Column,
}
#[derive(Clone, Copy)]
pub(crate) struct Shift {
    pub axis: Axis,
    pub at: usize,
    pub delete: bool,
}

impl Shift {
    // Formula endpoints are one based. A range keeps its original direction.
    fn interval(self, a: usize, b: usize) -> Option<(usize, usize)> {
        if a > b {
            return self.interval(b, a).map(|(x, y)| (y, x));
        }
        let p = self.at + 1;
        if !self.delete {
            return Some((a + usize::from(a >= p), b + usize::from(b >= p)));
        }
        if a == p && b == p {
            return None;
        }
        Some((a - usize::from(a > p), b - usize::from(b >= p)))
    }

    pub fn rewrite(self, s: &str, local: bool, target: &str, first: bool) -> String {
        replace(s, |i| {
            if s.as_bytes()[i] == b'"' {
                let end = quoted_end(s, i).unwrap_or(s.len());
                return Some((end, s[i..end].into()));
            }
            if i > 0
                && (word(s.as_bytes()[i - 1])
                    || matches!(s.as_bytes()[i - 1], b'.' | b'$' | b'!' | b'#'))
            {
                return None;
            }
            let (start, applies) = qualifier(s, i, target, first).unwrap_or((i, local));
            let prefix = &s[i..start];
            if let Some((a, mut end)) = coord(s, start) {
                let mut b = a;
                let mut sep = None;
                let colon = skip_space(s, end);
                if s.as_bytes().get(colon) == Some(&b':') {
                    let next = skip_space(s, colon + 1);
                    let (right, other) =
                        qualifier(s, next, target, first).unwrap_or((next, applies));
                    let (last, stop) = coord(s, right)?;
                    if last.kind() != a.kind() || other != applies {
                        return Some((stop, s[i..stop].into()));
                    }
                    sep = Some(&s[end..right]);
                    b = last;
                    end = stop;
                }
                if (a.kind() == 3 || sep.is_some()) && boundary(s, end) {
                    let original = || Some((end, s[i..end].to_owned()));
                    let (x, y) = (a.value(self.axis), b.value(self.axis));
                    if !applies || x == 0 || y == 0 {
                        return original();
                    }
                    let Some((u, v)) = self.interval(x, y) else {
                        return Some((end, "#REF!".into()));
                    };
                    if (u, v) == (x, y) {
                        return original();
                    }
                    let mut out = format!("{prefix}{}", a.with(self.axis, u));
                    if let Some(join) = sep {
                        out.push_str(join);
                        out.push_str(&b.with(self.axis, v));
                    }
                    return Some((end, out));
                }
            }
            let (name, span, end) = reference(s, start)?;
            if !applies || self.axis != Axis::Row {
                return Some((end, s[i..end].into()));
            }
            let (lo, hi) = match span {
                Span::Single(a) => (a, a),
                Span::Range(a, b) => (a, b),
                _ => return Some((end, s[i..end].into())),
            };
            let (x, y) = (number(lo)?, number(hi)?);
            let Some((u, v)) = self.interval(x, y) else {
                return Some((end, "#REF!".into()));
            };
            if (x, y) == (u, v) {
                return Some((end, s[i..end].into()));
            }
            let rows = if matches!(span, Span::Single(_)) {
                u.to_string()
            } else {
                format!("{u}:{v}")
            };
            Some((end, format!("{prefix}{name}[{rows}]")))
        })
    }
}

fn skip_space(s: &str, i: usize) -> usize {
    s.len() - s[i..].trim_start().len()
}
fn boundary(s: &str, i: usize) -> bool {
    !s.as_bytes()
        .get(i)
        .is_some_and(|&c| word(c) || matches!(c, b'.' | b'!' | b'[' | b'$'))
        && !s[skip_space(s, i)..].starts_with('(')
}
fn qualifier(s: &str, i: usize, target: &str, first: bool) -> Option<(usize, bool)> {
    if s[i..].starts_with("!!") {
        return Some((i + 2, first));
    }
    if s[i..].starts_with('\'') {
        let mut j = i + 1;
        loop {
            let end = j + s[j..].find('\'')?;
            if s.as_bytes().get(end + 1) == Some(&b'\'') {
                j = end + 2;
                continue;
            }
            if s.as_bytes().get(end + 1) != Some(&b'!') {
                return None;
            }
            return Some((
                end + 2,
                s[i + 1..end]
                    .replace("''", "'")
                    .eq_ignore_ascii_case(target),
            ));
        }
    }
    let end = name_end(s.as_bytes(), i)?;
    (s.as_bytes().get(end) == Some(&b'!'))
        .then(|| (end + 1, s[i..end].eq_ignore_ascii_case(target)))
}
fn number(s: &str) -> Option<usize> {
    s.parse::<u32>()
        .ok()
        .filter(|n| *n > 0 && *n < u32::MAX)
        .map(|n| n as usize)
}

#[derive(Clone, Copy)]
struct Coord<'a> {
    letters: &'a str,
    digits: &'a str,
    abs_col: bool,
    abs_row: bool,
}
impl Coord<'_> {
    fn kind(self) -> u8 {
        u8::from(!self.letters.is_empty()) + 2 * u8::from(!self.digits.is_empty())
    }
    fn value(self, axis: Axis) -> usize {
        match axis {
            Axis::Column => self.letters.bytes().fold(0, |n, c| {
                n * 26 + usize::from(c.to_ascii_uppercase() - b'A' + 1)
            }),
            Axis::Row => number(self.digits).unwrap_or(0),
        }
    }
    fn with(self, axis: Axis, n: usize) -> String {
        let col = match axis {
            Axis::Column if self.letters.as_bytes()[0].is_ascii_lowercase() => {
                column(n).to_ascii_lowercase()
            }
            Axis::Column => column(n),
            _ => self.letters.into(),
        };
        let row = if axis == Axis::Row {
            n.to_string()
        } else {
            self.digits.into()
        };
        format!(
            "{}{}{}{}",
            if self.abs_col { "$" } else { "" },
            col,
            if self.abs_row { "$" } else { "" },
            row
        )
    }
}
fn coord(s: &str, start: usize) -> Option<(Coord<'_>, usize)> {
    let b = s.as_bytes();
    let dollar = b.get(start) == Some(&b'$');
    let begin = start + usize::from(dollar);
    let n = begin
        + b[begin..]
            .iter()
            .take_while(|c| c.is_ascii_alphabetic())
            .count();
    if n - begin > 3 {
        return None;
    }
    let abs = n > begin && b.get(n) == Some(&b'$');
    let r = n + usize::from(abs);
    let end = r + b[r..].iter().take_while(|c| c.is_ascii_digit()).count();
    if end == begin || (abs && end == r) {
        return None;
    }
    Some((
        Coord {
            letters: &s[begin..n],
            digits: &s[r..end],
            abs_col: dollar && begin < n,
            abs_row: abs || (dollar && n == begin),
        },
        end,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn move_references_without_rewriting_literals_functions_or_unrelated_sheets() {
        let edit = Shift {
            axis: Axis::Row,
            at: 2,
            delete: false,
        };
        assert_eq!(
            edit.rewrite(
                r#"=LOG10($A$3)+SUM(A2:A5)+Price[2:4]+Price[*]+Other!A3+"B3""#,
                true,
                "Data",
                true
            ),
            r#"=LOG10($A$4)+SUM(A2:A6)+Price[2:5]+Price[*]+Other!A3+"B3""#
        );
        assert_eq!(
            edit.rewrite(
                "=SUM(Data!A3:B4)+!!Price[5]+A3+'Data'!$D3",
                false,
                "Data",
                true
            ),
            "=SUM(Data!A4:B5)+!!Price[6]+A3+'Data'!$D4"
        );
        let del = Shift {
            axis: Axis::Column,
            at: 1,
            delete: true,
        };
        assert_eq!(
            del.rewrite(
                "=SUM(B2:D9)+B3+C2+SUM(A:C)+Name+SUM(B2:B6)",
                true,
                "Data",
                false
            ),
            "=SUM(B2:C9)+#REF!+B2+SUM(A:B)+Name+SUM(#REF!)"
        );
    }
}
