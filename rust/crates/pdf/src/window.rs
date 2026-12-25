//! What the window that shows a PDF needs to know: its title and its place.

use crate::MAGIC;

pub const MAX_BYTES: usize = 100 << 20;
const MAX_TITLE: usize = 120;

/// Checks what the page asks to show. The error is a message for the user.
pub fn check(pdf: &[u8]) -> Result<(), &'static str> {
    if pdf.is_empty() {
        Err("Tệp PDF trống.")
    } else if pdf.len() > MAX_BYTES {
        Err("Tệp PDF vượt quá 100 MB.")
    } else if !pdf.starts_with(MAGIC) {
        Err("Dữ liệu không phải tệp PDF.")
    } else {
        Ok(())
    }
}

pub fn title(document: &str) -> String {
    // Such characters could make the title look like another one.
    let is_hidden = |letter: char| {
        letter.is_control()
            || matches!(letter, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
    };
    let words = document
        .split(|letter: char| is_hidden(letter) || letter.is_whitespace())
        .filter(|word| !word.is_empty());
    let mut name = words.collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        name = "Tài liệu".into();
    }
    if name.chars().count() > MAX_TITLE {
        let start: String = name.chars().take(MAX_TITLE - 1).collect();
        name = format!("{}…", start.trim_end());
    }
    format!("PDF — {name}")
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Bounds {
    /// Whether a window remembered here can still be seen and moved. The
    /// second monitor may be gone.
    pub fn is_visible(&self, screens: &[Self]) -> bool {
        let is_finite = [self.x, self.y, self.width, self.height]
            .iter()
            .all(|value| value.is_finite());
        let overlap = |start: f64, size: f64, other: f64, other_size: f64| {
            (start + size).min(other + other_size) - start.max(other)
        };
        let is_on = |screen: &Self| {
            overlap(self.x, self.width, screen.x, screen.width) >= 120.0
                && overlap(self.y, self.height, screen.y, screen.height) >= 80.0
        };
        is_finite && self.width >= 200.0 && self.height >= 200.0 && screens.iter().any(is_on)
    }
}

/// The width and height of a new window.
pub fn default_size(screen: &Bounds) -> (f64, f64) {
    let part = |size: f64, share: f64, most: f64| {
        let wanted = (size * share + 0.5).floor();
        wanted.clamp(480.0, most).min(size)
    };
    (
        part(screen.width, 0.5, 960.0),
        part(screen.height, 0.92, 1200.0),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_the_pdf() {
        let mut pdf = b"%PDF-".to_vec();
        assert_eq!(check(&pdf), Ok(()));
        assert_eq!(check(b""), Err("Tệp PDF trống."));
        assert_eq!(check(b"%PDF"), Err("Dữ liệu không phải tệp PDF."));
        assert_eq!(check(b" %PDF-"), Err("Dữ liệu không phải tệp PDF."));
        pdf.resize(MAX_BYTES, 0);
        assert_eq!(check(&pdf), Ok(()));
        pdf.push(0);
        assert_eq!(check(&pdf), Err("Tệp PDF vượt quá 100 MB."));
    }

    #[test]
    fn titles_are_clean_and_short() {
        let long = "ế".repeat(121);
        let cut = format!("PDF — {}…", "ế".repeat(119));
        let spaced = "a".repeat(118) + " bcd";
        for (document, expected) in [
            ("Luận văn", "PDF — Luận văn"),
            ("", "PDF — Tài liệu"),
            (" \n\u{200b}\u{feff}", "PDF — Tài liệu"),
            ("a\u{202e}fdp.exe\u{0}\t b", "PDF — a fdp.exe b"),
            (&long[3..], &format!("PDF — {}", "ế".repeat(120))),
            (&long, &cut),
            (&spaced, &format!("PDF — {}…", "a".repeat(118))),
        ] {
            assert_eq!(title(document), expected);
        }
    }

    fn bounds(x: f64, y: f64, width: f64, height: f64) -> Bounds {
        Bounds {
            x,
            y,
            width,
            height,
        }
    }

    #[test]
    fn a_window_returns_only_to_a_visible_place() {
        let screens = [
            bounds(0.0, 0.0, 1920.0, 1040.0),
            bounds(-1280.0, 0.0, 1280.0, 1024.0),
        ];
        for (place, is_visible) in [
            (bounds(10.0, 10.0, 800.0, 600.0), true),
            (bounds(-1200.0, 10.0, 800.0, 600.0), true),
            (bounds(1800.0, 10.0, 800.0, 600.0), true),
            (bounds(1801.0, 10.0, 800.0, 600.0), false),
            (bounds(10.0, 960.0, 800.0, 600.0), true),
            (bounds(10.0, 961.0, 800.0, 600.0), false),
            (bounds(10.0, 10.0, 199.0, 600.0), false),
            (bounds(10.0, 10.0, 200.0, 199.0), false),
            (bounds(f64::NAN, 10.0, 800.0, 600.0), false),
            (bounds(10.0, 10.0, f64::INFINITY, 600.0), false),
        ] {
            assert_eq!(place.is_visible(&screens), is_visible, "{place:?}");
        }
        assert!(!bounds(-1200.0, 10.0, 800.0, 600.0).is_visible(&screens[..1]));
        assert!(!bounds(0.0, 0.0, 800.0, 600.0).is_visible(&[]));
    }

    #[test]
    fn new_windows_fit_the_screen() {
        for (width, height, expected) in [
            (1920.0, 1040.0, (960.0, 957.0)),
            (5120.0, 2880.0, (960.0, 1200.0)),
            (1000.0, 600.0, (500.0, 552.0)),
            (400.0, 300.0, (400.0, 300.0)),
        ] {
            assert_eq!(default_size(&bounds(0.0, 0.0, width, height)), expected);
        }
    }
}
