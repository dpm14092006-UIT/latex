//! What the TeX log says about the look of the document: boxes that stick
//! out, and characters no font could print.
//!
//! The result travels in a header, so it holds bounded numbers only and never
//! a piece of the log or the document.

use std::fmt::Write;

use unicode_properties::{GeneralCategory, UnicodeGeneralCategory};

const MAX_WARNINGS: usize = 64;
const MAX_GLYPHS: usize = 16;
/// How far below its first line the cause of a box is looked for.
const MAX_SPAN: usize = 128;
/// What follows an overfull box in the log and may name its lines.
const MAX_CONTEXT: usize = 180;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Table,
    Image,
    Math,
}

impl Kind {
    fn name(self) -> &'static str {
        match self {
            Self::Table => "table",
            Self::Image => "image",
            Self::Math => "math",
        }
    }
}

/// `kind:direction:size:line`, separated with commas.
pub fn warnings(log: &[u8], source: &str) -> String {
    let lines: Vec<_> = source.split('\n').collect();
    let mut warnings = missing_glyphs(log, &lines);
    let boxes: Vec<_> = OverfullBoxes { log }.take(MAX_WARNINGS).collect();
    if !boxes.is_empty() {
        let kinds = kinds(&lines);
        let printed = boxes
            .iter()
            .filter(|found| found.size.parse::<f64>().is_ok_and(|size| size > 0.0))
            .map(|found| {
                let (kind, line) = cause(found, &lines, &kinds);
                let (direction, size) = (found.direction, found.size);
                format!(
                    "{}:{direction}:{size}:{line}",
                    kind.map_or("box", Kind::name)
                )
            });
        let room = MAX_WARNINGS - warnings.len();
        warnings.extend(printed.take(room));
    }
    warnings.join(",")
}

/// The object a box belongs to, and the line to show for it.
fn cause(found: &Overfull, lines: &[&str], kinds: &[Option<Kind>]) -> (Option<Kind>, usize) {
    let Some((start, end)) = found.lines else {
        return (None, 0);
    };
    let Some(first) = start.checked_sub(1) else {
        return (None, start);
    };
    let last = end.max(start).min(start + MAX_SPAN).min(kinds.len());
    for index in first..last {
        // A paragraph after display math can start on the line that closed
        // the equation. Prefer its own object in that span.
        if index == first && end > start && lines[index].trim_start().starts_with(r"\end{") {
            continue;
        }
        if let Some(kind) = kinds[index] {
            return (Some(kind), index + 1);
        }
    }
    (None, start)
}

/// The table, picture or formula each source line belongs to.
fn kinds(lines: &[&str]) -> Vec<Option<Kind>> {
    let mut open: Vec<Kind> = Vec::new();
    let mut kinds = Vec::with_capacity(lines.len());
    for line in lines {
        let mut kind = None;
        for (index, _) in line.match_indices('\\') {
            let rest = &line[index + 1..];
            let (begins, rest) = match rest.strip_prefix("begin{") {
                Some(rest) => (true, rest),
                None => match rest.strip_prefix("end{") {
                    Some(rest) => (false, rest),
                    None => continue,
                },
            };
            // No name is longer than `longtable`; a line may be very long.
            let end = rest.bytes().take(10).position(|byte| byte == b'}');
            let Some(found) = end.and_then(|end| environment(&rest[..end])) else {
                continue;
            };
            if begins {
                open.push(found);
            }
            kind = open.last().copied().or(kind);
            if !begins {
                open.pop();
            }
        }
        kinds.push(if line.contains(r"\includegraphics") {
            Some(Kind::Image)
        } else if [r"\[", r"\]", "$$"].iter().any(|mark| line.contains(mark)) {
            Some(Kind::Math)
        } else {
            kind.or(open.last().copied())
        });
    }
    kinds
}

fn environment(name: &str) -> Option<Kind> {
    match name {
        "longtable" | "tabularx" => return Some(Kind::Table),
        _ => {}
    }
    match name.strip_suffix('*').unwrap_or(name) {
        "tabular" | "table" => Some(Kind::Table),
        "figure" => Some(Kind::Image),
        "equation" | "align" | "gather" => Some(Kind::Math),
        _ => None,
    }
}

struct Overfull<'a> {
    direction: char,
    size: &'a str,
    lines: Option<(usize, usize)>,
}

/// `Overfull \hbox (12.3pt too wide) in paragraph at lines 4--5`
struct OverfullBoxes<'a> {
    log: &'a [u8],
}

impl<'a> Iterator for OverfullBoxes<'a> {
    type Item = Overfull<'a>;

    fn next(&mut self) -> Option<Overfull<'a>> {
        loop {
            self.log = after(self.log, br"Overfull \")?;
            if let Some((found, rest)) = overfull(self.log) {
                self.log = rest;
                return Some(found);
            }
        }
    }
}

fn overfull(text: &[u8]) -> Option<(Overfull<'_>, &[u8])> {
    let (direction, text) = text.split_first()?;
    let direction = match direction {
        b'h' => 'h',
        b'v' => 'v',
        _ => return None,
    };
    let text = text.strip_prefix(b"box (")?;
    let end = text
        .iter()
        .position(|byte| !byte.is_ascii_digit() && *byte != b'.')?;
    let (size, text) = text.split_at(end);
    if !(1..=18).contains(&size.len()) {
        return None;
    }
    let text = text.strip_prefix(b"pt too ")?;
    let text = text
        .strip_prefix(b"wide)")
        .or_else(|| text.strip_prefix(b"high)"))?;
    let (context, rest) = text.split_at(context_length(text));
    let found = Overfull {
        direction,
        size: std::str::from_utf8(size).ok()?,
        lines: line_numbers(context),
    };
    Some((found, rest))
}

/// At most `MAX_CONTEXT` characters of the same log line, where each damaged
/// byte counts as one.
fn context_length(text: &[u8]) -> usize {
    let mut length = 0;
    let mut room = MAX_CONTEXT;
    for chunk in text.utf8_chunks() {
        let pieces = chunk
            .valid()
            .chars()
            .map(|character| (matches!(character, '\r' | '\n'), character.len_utf8()))
            .chain(chunk.invalid().iter().map(|_| (false, 1)));
        for (ends, size) in pieces {
            if ends || room == 0 {
                return length;
            }
            length += size;
            room -= 1;
        }
    }
    length
}

/// The numbers in `line 7` or `lines 7--9`; the second is 0 when missing.
fn line_numbers(mut context: &[u8]) -> Option<(usize, usize)> {
    loop {
        context = after(context, b"line")?;
        let rest = context.strip_prefix(b"s").unwrap_or(context);
        let Some((start, rest)) = rest.strip_prefix(b" ").and_then(line_number) else {
            continue;
        };
        let end = rest.strip_prefix(b"--").and_then(line_number);
        return Some((start, end.map_or(0, |(end, _)| end)));
    }
}

fn line_number(text: &[u8]) -> Option<(usize, &[u8])> {
    let length = text
        .iter()
        .take(7)
        .take_while(|byte| byte.is_ascii_digit())
        .count();
    let (digits, rest) = text.split_at(length);
    Some((std::str::from_utf8(digits).ok()?.parse().ok()?, rest))
}

fn after<'a>(text: &'a [u8], mark: &[u8]) -> Option<&'a [u8]> {
    memchr::memmem::find(text, mark).map(|index| &text[index + mark.len()..])
}

/// The characters the document fonts could not print. TeX only notes them in
/// the log, and the PDF silently lacks them.
fn missing_glyphs(mut log: &[u8], lines: &[&str]) -> Vec<String> {
    let mut seen = Vec::new();
    let mut warnings = Vec::new();
    while let Some(rest) = after(log, b"Missing character: There is no ") {
        log = rest;
        let Some(glyph) = first_character(rest) else {
            continue;
        };
        if rest.get(glyph.len_utf8()) != Some(&b' ') || !printable(glyph) || seen.contains(&glyph) {
            continue;
        }
        seen.push(glyph);
        let line = lines.iter().position(|line| line.contains(glyph));
        let mut warning = String::new();
        let line = line.map_or(0, |index| index + 1);
        let _ = write!(warning, "glyph:u:{:X}:{line}", glyph as u32);
        warnings.push(warning);
        if warnings.len() == MAX_GLYPHS {
            break;
        }
    }
    warnings
}

fn first_character(text: &[u8]) -> Option<char> {
    let start = &text[..text.len().min(4)];
    start.utf8_chunks().next()?.valid().chars().next()
}

/// Whether a reader would miss it: not ASCII, not a control or format
/// character, and not one that only picks a variant of the one before.
fn printable(glyph: char) -> bool {
    use GeneralCategory::{
        Control, Format, LineSeparator, ParagraphSeparator, PrivateUse, Surrogate, Unassigned,
    };
    let variant = matches!(
        glyph,
        '\u{180b}'..='\u{180d}' | '\u{180f}' | '\u{fe00}'..='\u{fe0f}' | '\u{e0100}'..='\u{e01ef}'
    );
    let hidden = matches!(
        glyph.general_category(),
        Control | Format | LineSeparator | ParagraphSeparator | PrivateUse | Surrogate | Unassigned
    );
    !glyph.is_ascii() && glyph != char::REPLACEMENT_CHARACTER && !variant && !hidden
}

#[cfg(test)]
mod tests {
    use super::*;

    const SOURCE: &str = "\\begin{tabular}{c}\nwide\n\\end{tabular}\n\\includegraphics{a}\n\\begin{equation}\nx\n\\end{equation}";
    const LOG: &str = "Overfull \\hbox (23.55pt too wide) in paragraph at lines 2--3\nOverfull \\vbox (10pt too high) detected at line 4\nOverfull \\hbox (1.1pt too wide) detected at line 7\n";

    fn check(log: &str, source: &str) -> String {
        warnings(log.as_bytes(), source)
    }

    fn at(lines: &str, source: &str) -> String {
        check(&format!("Overfull \\hbox (1pt too wide) {lines}\n"), source)
    }

    fn missing(glyph: impl std::fmt::Display) -> String {
        format!("Missing character: There is no {glyph} (U+0) in font x!\n")
    }

    #[test]
    fn names_the_object_that_sticks_out() {
        let expected = "table:h:23.55:2,image:v:10:4,math:h:1.1:7";
        assert_eq!(check(LOG, SOURCE), expected);
        assert_eq!(check("Underfull \\hbox (badness 10000)", SOURCE), "");
        assert_eq!(check("", SOURCE), "");
        assert_eq!(check(&LOG.repeat(40), SOURCE).split(',').count(), 64);
    }

    #[test]
    fn knows_every_environment() {
        for (name, kind) in [
            ("tabular", "table"),
            ("tabular*", "table"),
            ("tabularx", "table"),
            ("longtable", "table"),
            ("table*", "table"),
            ("equation", "math"),
            ("align*", "math"),
            ("gather", "math"),
            ("figure*", "image"),
            ("longtable*", "box"),
            ("tabularx*", "box"),
            ("tabular**", "box"),
            ("quote", "box"),
            ("", "box"),
        ] {
            let source = format!("\\begin{{{name}}}\nx\n\\end{{{name}}}\n");
            assert!(at("at line 2", &source).starts_with(kind), "{name}");
            assert_eq!(at("at line 4", &source), "box:h:1:4", "{name}");
        }
        for source in [r"\[x", r"x\]", "$$x$$"] {
            assert_eq!(at("at line 1", source), "math:h:1:1", "{source}");
        }
        // The innermost one counts, then the one around it.
        let nested = "\\begin{table}\n\\begin{align}\n\\end{align}\nx\n\\end{table}\\end{table}\nx";
        let kinds: Vec<_> = (1..=6)
            .map(|line| at(&format!("at line {line}"), nested))
            .collect();
        assert_eq!(
            kinds,
            [
                "table:h:1:1",
                "math:h:1:2",
                "math:h:1:3",
                "table:h:1:4",
                "table:h:1:5",
                "box:h:1:6"
            ]
        );
        assert_eq!(at("at line 1", r"\begin{table"), "box:h:1:1");
    }

    #[test]
    fn looks_for_the_object_within_the_span() {
        let source = "\\begin{align}\nx\n\\end{align}\ntext\n\\includegraphics{a}";
        // The paragraph starts on the line that closed the formula.
        assert_eq!(at("at lines 3--5", source), "image:h:1:5");
        assert_eq!(at("at lines 3--3", source), "math:h:1:3");
        assert_eq!(at("at lines 3--4", source), "box:h:1:3");
        assert_eq!(at("at line 4", source), "box:h:1:4");
        assert_eq!(at("at lines 5--2", source), "image:h:1:5");
        for (lines, line) in [("at line 0", 0), ("at line 9999999", 9_999_999), ("", 0)] {
            assert_eq!(at(lines, source), format!("box:h:1:{line}"), "{lines}");
        }
        let far = |lines: usize| format!("{}\\[", "x\n".repeat(lines));
        assert_eq!(at("at lines 1--900", &far(128)), "math:h:1:129");
        assert_eq!(at("at lines 1--900", &far(129)), "box:h:1:1");
    }

    #[test]
    fn reads_logs_that_tex_broke_off() {
        for log in [
            "Overfull \\hbox (23.",
            "Overfull \\hbox (23.\n5pt too wide) at line 1",
            "Overfull \\xbox (1pt too wide)",
            "Overfull \\hbox (pt too wide)",
            "Overfull \\hbox (1pt too long)",
            "Overfull \\hbox (1.2.3pt too wide)",
            "Overfull \\hbox (.pt too wide)",
            "Overfull \\hbox (0.0pt too wide)",
            "Overfull \\hbox (1234567890123456789pt too wide)",
            "Overfull \\",
        ] {
            assert_eq!(check(log, SOURCE), "", "{log:?}");
        }
        for (context, line) in [
            ("at lines 4", 4),
            ("at line\n4", 0),
            ("at line x line 4", 4),
            ("at lines 4-5", 4),
            ("at lines 4--", 4),
            ("at line 12345678", 1_234_567),
            ("outline 4", 4),
        ] {
            assert_eq!(at(context, ""), format!("box:h:1:{line}"), "{context:?}");
        }
        assert_eq!(
            check("Overfull \\hbox (000000000000000001pt too wide)", ""),
            "box:h:000000000000000001:0"
        );
        // The number may be the last thing within the context, but not beyond.
        let context = |filler: &str, count| format!("{}line 4", filler.repeat(count));
        assert_eq!(at(&context("ế", 173), ""), "box:h:1:4");
        assert_eq!(at(&context("ế", 174), ""), "box:h:1:0");
        let mut damaged = b"Overfull \\hbox (1pt too wide)".to_vec();
        damaged.extend([0xe1; 174]);
        damaged.extend(b"line 4");
        assert_eq!(warnings(&damaged, ""), "box:h:1:4");
        damaged.insert(40, 0xe1);
        assert_eq!(warnings(&damaged, ""), "box:h:1:0");
    }

    #[test]
    fn lists_characters_no_font_has() {
        let twice = missing("漢").repeat(2);
        assert_eq!(
            check(&format!("{twice}{LOG}"), "a\n漢"),
            "glyph:u:6F22:2,box:h:23.55:2,box:v:10:4,box:h:1.1:7"
        );
        for glyph in ["ế", "đ", "→", "€", "😀", "\u{301}", "\u{a0}"] {
            let code = glyph.chars().next().unwrap() as u32;
            assert_eq!(check(&missing(glyph), "x"), format!("glyph:u:{code:X}:0"));
        }
        for glyph in [
            "a",
            "",
            "ab",
            "漢字",
            "\u{200b}",
            "\u{ad}",
            "\u{85}",
            "\u{2028}",
            "\u{e000}",
            "\u{378}",
            "\u{fe0f}",
            "\u{180e}",
            "\u{e0100}",
            "\u{fffd}",
        ] {
            assert_eq!(check(&missing(glyph), glyph), "", "{glyph:?}");
        }
        for end in [
            &b""[..],
            b"\xe6\xbc",
            b"\xe6\xbc ",
            b"\xff ",
            "漢".as_bytes(),
        ] {
            let log = [b"Missing character: There is no ", end].concat();
            assert_eq!(warnings(&log, "漢"), "", "{end:?}");
        }
    }

    #[test]
    fn thousands_of_warnings_stay_within_bounds() {
        let glyphs: String = ('一'..).take(2000).map(missing).collect();
        let text = check(&(glyphs + &LOG.repeat(3000)), SOURCE);
        assert_eq!(text.split(',').count(), 64);
        assert_eq!(text.matches("glyph:").count(), 16);
        assert!(text.is_ascii() && text.len() < 4096);
    }
}
