//! The few places where text and JSON must be read as JavaScript reads them,
//! because the page and the saved files were made for that.

use serde_json::Value;

/// What `trim` removes and `\s` matches in JavaScript.
pub fn is_space(letter: char) -> bool {
    letter == '\u{feff}' || (letter != '\u{85}' && letter.is_whitespace())
}

pub fn trim(text: &str) -> &str {
    text.trim_matches(is_space)
}

/// The length the page sees: UTF-16 units.
pub fn length(text: &str) -> usize {
    text.encode_utf16().count()
}

/// The start of a text, at most `limit` UTF-16 units, never half a character.
pub fn start(text: &str, limit: usize) -> &str {
    let mut units = 0;
    for (position, letter) in text.char_indices() {
        units += letter.len_utf16();
        if units > limit {
            return &text[..position];
        }
    }
    text
}

pub fn is_truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(value) => *value,
        Value::Number(number) => number.as_f64() != Some(0.0),
        Value::String(text) => !text.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// `String(value || '')`
pub fn text(value: &Value) -> String {
    match value {
        value if !is_truthy(value) => String::new(),
        Value::String(text) => text.clone(),
        Value::Array(items) => {
            let items: Vec<String> = items
                .iter()
                .map(|item| match item {
                    Value::Bool(_) | Value::Number(_) => item.to_string(),
                    _ => text(item),
                })
                .collect();
            items.join(",")
        }
        Value::Object(_) => "[object Object]".into(),
        _ => value.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn spaces_are_those_of_javascript() {
        assert_eq!(trim("\u{feff} \u{a0}\n a b \u{3000}\u{2028}"), "a b");
        assert_eq!(trim("\u{85}a"), "\u{85}a");
        assert_eq!(trim(" \t"), "");
    }

    #[test]
    fn lengths_count_utf16_units() {
        assert_eq!(length("ệ😀"), 3);
        assert_eq!(start("ab😀c", 4), "ab😀");
        assert_eq!(start("ab😀c", 3), "ab");
        assert_eq!(start("ab", 2), "ab");
        assert_eq!(start("ab", 0), "");
    }

    #[test]
    fn values_become_text() {
        for (value, expected) in [
            (json!(null), ""),
            (json!(0), ""),
            (json!(false), ""),
            (json!(true), "true"),
            (json!(10.5), "10.5"),
            (json!("a"), "a"),
            (json!([]), ""),
            (json!(["a", null, 0, false, ["b", "c"]]), "a,,0,false,b,c"),
            (json!({}), "[object Object]"),
        ] {
            assert_eq!(text(&value), expected, "{value}");
        }
    }
}
