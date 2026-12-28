//! A JSON reader that accepts and rejects what Go's `encoding/json` does.
//!
//! serde_json differs where old clients could notice: Go matches keys without
//! regard to case, lets the last duplicate win, treats null as "leave as is",
//! replaces broken UTF-8 and lone surrogates, and nests 10,000 levels deep.

use serde_json::{Map, Number, Value};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    /// The input ended before the value did.
    Incomplete,
    Invalid,
}

pub type Result<T> = std::result::Result<T, Error>;

const MAX_DEPTH: usize = 10_000;
const MAX_VALUE_DEPTH: usize = 1000;

pub struct Reader<'a> {
    input: &'a [u8],
    position: usize,
    depth: usize,
    /// A value had the wrong type. Go keeps reading and reports it at the end.
    mismatch: bool,
}

/// Reads exactly one value; only whitespace may follow it.
pub fn read_single<'a, T>(
    input: &'a [u8],
    read: impl FnOnce(&mut Reader<'a>) -> Result<T>,
) -> Result<T> {
    let mut reader = Reader {
        input,
        position: 0,
        depth: 0,
        mismatch: false,
    };
    let value = read(&mut reader)?;
    if reader.mismatch || reader.peek().is_ok() {
        return Err(Error::Invalid);
    }
    Ok(value)
}

impl<'a> Reader<'a> {
    /// The next byte that is not whitespace, without consuming it.
    fn peek(&mut self) -> Result<u8> {
        while let Some(&byte) = self.input.get(self.position) {
            if !matches!(byte, b' ' | b'\t' | b'\r' | b'\n') {
                return Ok(byte);
            }
            self.position += 1;
        }
        Err(Error::Incomplete)
    }

    fn next(&mut self) -> Result<u8> {
        let byte = *self.input.get(self.position).ok_or(Error::Incomplete)?;
        self.position += 1;
        Ok(byte)
    }

    fn enter(&mut self) -> Result<()> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return Err(Error::Invalid);
        }
        self.position += 1;
        Ok(())
    }

    fn leave(&mut self) {
        self.depth -= 1;
        self.position += 1;
    }

    /// After a member: true when another follows, false when `close` ended it.
    fn another(&mut self, close: u8) -> Result<bool> {
        match self.peek()? {
            b',' => {
                self.position += 1;
                Ok(true)
            }
            byte if byte == close => {
                self.leave();
                Ok(false)
            }
            _ => Err(Error::Invalid),
        }
    }

    fn key(&mut self) -> Result<String> {
        if self.peek()? != b'"' {
            return Err(Error::Invalid);
        }
        let key = self.quoted()?;
        if self.peek()? != b':' {
            return Err(Error::Invalid);
        }
        self.position += 1;
        Ok(key)
    }

    /// Calls `member` for each key with the reader at its value. Null and
    /// values of another type are skipped.
    pub fn object(&mut self, mut member: impl FnMut(&mut Self, &str) -> Result<()>) -> Result<()> {
        self.exact_object(|reader, key| member(reader, &fold(&key)))
    }

    /// Like `object`, but passes the keys on as they are.
    pub fn exact_object(
        &mut self,
        mut member: impl FnMut(&mut Self, String) -> Result<()>,
    ) -> Result<()> {
        if self.peek()? != b'{' {
            return self.skip_other();
        }
        self.enter()?;
        if self.peek()? == b'}' {
            self.leave();
            return Ok(());
        }
        loop {
            let key = self.key()?;
            member(self, key)?;
            if !self.another(b'}')? {
                return Ok(());
            }
        }
    }

    pub fn is_array(&mut self) -> Result<bool> {
        Ok(self.peek()? == b'[')
    }

    /// Reads any value. The last of several equal keys counts. Values are
    /// handled by recursion, so they may not nest as deep as in Go.
    pub fn value(&mut self) -> Result<Value> {
        if self.depth >= MAX_VALUE_DEPTH {
            return Err(Error::Invalid);
        }
        Ok(match self.peek()? {
            b'{' => {
                let mut members = Map::new();
                self.exact_object(|reader, key| {
                    members.insert(key, reader.value()?);
                    Ok(())
                })?;
                Value::Object(members)
            }
            b'[' => {
                let mut items = Vec::new();
                self.array(&mut items, Self::value)?;
                Value::Array(items)
            }
            b'"' => Value::String(self.quoted()?),
            byte @ (b't' | b'f') => {
                self.skip()?;
                Value::Bool(byte == b't')
            }
            b'-' | b'0'..=b'9' => {
                let start = self.position;
                self.number()?;
                let text = std::str::from_utf8(&self.input[start..self.position]);
                Value::Number(number(text.unwrap_or_default()).ok_or(Error::Invalid)?)
            }
            _ => {
                self.skip()?;
                Value::Null
            }
        })
    }

    /// Replaces `target` with the array; null empties it, as in Go.
    pub fn array<T>(
        &mut self,
        target: &mut Vec<T>,
        mut item: impl FnMut(&mut Self) -> Result<T>,
    ) -> Result<()> {
        match self.peek()? {
            b'[' => {}
            b'n' => {
                self.skip()?;
                target.clear();
                return Ok(());
            }
            _ => return self.skip_other(),
        }
        target.clear();
        self.enter()?;
        if self.peek()? == b']' {
            self.leave();
            return Ok(());
        }
        loop {
            target.push(item(self)?);
            if !self.another(b']')? {
                return Ok(());
            }
        }
    }

    pub fn string(&mut self, target: &mut String) -> Result<()> {
        if self.peek()? != b'"' {
            return self.skip_other();
        }
        *target = self.quoted()?;
        Ok(())
    }

    pub fn boolean(&mut self, target: &mut bool) -> Result<()> {
        let value = self.peek()?;
        if !matches!(value, b't' | b'f') {
            return self.skip_other();
        }
        self.skip()?;
        *target = value == b't';
        Ok(())
    }

    /// Skips null silently and any other value as a type mismatch.
    fn skip_other(&mut self) -> Result<()> {
        self.mismatch |= self.peek()? != b'n';
        self.skip()
    }

    /// Skips one value of any kind without recursing.
    pub fn skip(&mut self) -> Result<()> {
        let mut open = Vec::new();
        loop {
            match self.peek()? {
                b'{' => {
                    self.enter()?;
                    if self.peek()? != b'}' {
                        self.skip_key()?;
                        open.push(b'}');
                        continue;
                    }
                    self.leave();
                }
                b'[' => {
                    self.enter()?;
                    if self.peek()? != b']' {
                        open.push(b']');
                        continue;
                    }
                    self.leave();
                }
                b'"' => self.scan_string(|_| {})?,
                b't' => self.literal(b"true")?,
                b'f' => self.literal(b"false")?,
                b'n' => self.literal(b"null")?,
                b'-' | b'0'..=b'9' => self.number()?,
                _ => return Err(Error::Invalid),
            }
            loop {
                let Some(&close) = open.last() else {
                    return Ok(());
                };
                if self.another(close)? {
                    if close == b'}' {
                        self.skip_key()?;
                    }
                    break;
                }
                open.pop();
            }
        }
    }

    fn skip_key(&mut self) -> Result<()> {
        if self.peek()? != b'"' {
            return Err(Error::Invalid);
        }
        self.scan_string(|_| {})?;
        if self.peek()? != b':' {
            return Err(Error::Invalid);
        }
        self.position += 1;
        Ok(())
    }

    fn literal(&mut self, word: &[u8]) -> Result<()> {
        for &expected in word {
            if self.next()? != expected {
                return Err(Error::Invalid);
            }
        }
        Ok(())
    }

    fn number(&mut self) -> Result<()> {
        if self.input[self.position] == b'-' {
            self.position += 1;
        }
        match self.next()? {
            b'0' => {}
            b'1'..=b'9' => self.digits(),
            _ => return Err(Error::Invalid),
        }
        if self.input.get(self.position) == Some(&b'.') {
            self.position += 1;
            self.first_digit()?;
        }
        if matches!(self.input.get(self.position), Some(b'e' | b'E')) {
            self.position += 1;
            if matches!(self.input.get(self.position), Some(b'+' | b'-')) {
                self.position += 1;
            }
            self.first_digit()?;
        }
        Ok(())
    }

    fn first_digit(&mut self) -> Result<()> {
        if !self.next()?.is_ascii_digit() {
            return Err(Error::Invalid);
        }
        self.digits();
        Ok(())
    }

    fn digits(&mut self) {
        while self
            .input
            .get(self.position)
            .is_some_and(u8::is_ascii_digit)
        {
            self.position += 1;
        }
    }

    fn quoted(&mut self) -> Result<String> {
        let mut text = Vec::new();
        self.scan_string(|piece| text.extend_from_slice(piece))?;
        // `scan_string` passes escapes on as UTF-8; only raw bytes can be broken.
        Ok(match String::from_utf8(text) {
            Ok(text) => text,
            Err(broken) => replace_broken_utf8(broken.as_bytes()),
        })
    }

    /// Passes the contents of a string to `emit` in pieces.
    fn scan_string(&mut self, mut emit: impl FnMut(&[u8])) -> Result<()> {
        self.position += 1;
        loop {
            let rest = &self.input[self.position..];
            let plain = rest
                .iter()
                .position(|&byte| byte == b'"' || byte == b'\\' || byte < b' ')
                .unwrap_or(rest.len());
            emit(&rest[..plain]);
            self.position += plain;
            match self.next()? {
                b'"' => return Ok(()),
                b'\\' => self.escape(&mut emit)?,
                _ => return Err(Error::Invalid),
            }
        }
    }

    fn escape(&mut self, emit: &mut impl FnMut(&[u8])) -> Result<()> {
        let byte = match self.next()? {
            byte @ (b'"' | b'\\' | b'/') => byte,
            b'b' => 8,
            b'f' => 12,
            b'n' => b'\n',
            b'r' => b'\r',
            b't' => b'\t',
            b'u' => {
                let first = self.hex()?;
                let mut character = char::from_u32(first);
                if (0xd800..0xdc00).contains(&first)
                    && self.input[self.position..].starts_with(b"\\u")
                {
                    let before = self.position;
                    self.position += 2;
                    let second = self.hex()?;
                    if (0xdc00..0xe000).contains(&second) {
                        character =
                            char::from_u32(0x10000 + ((first - 0xd800) << 10) + second - 0xdc00);
                    } else {
                        self.position = before;
                    }
                }
                let character = character.unwrap_or(char::REPLACEMENT_CHARACTER);
                emit(character.encode_utf8(&mut [0; 4]).as_bytes());
                return Ok(());
            }
            _ => return Err(Error::Invalid),
        };
        emit(&[byte]);
        Ok(())
    }

    fn hex(&mut self) -> Result<u32> {
        let mut value = 0;
        for _ in 0..4 {
            let digit = (self.next()? as char).to_digit(16).ok_or(Error::Invalid)?;
            value = value * 16 + digit;
        }
        Ok(value)
    }
}

/// Whole numbers stay whole numbers, also when written as `1.0` or `1e2`.
fn number(text: &str) -> Option<Number> {
    if let Ok(whole) = text.parse::<i64>() {
        return Some(whole.into());
    }
    let value: f64 = text.parse().ok()?;
    if value.fract() == 0.0 && value.abs() < 1e15 {
        return Some((value as i64).into());
    }
    Number::from_f64(value)
}

/// Go replaces every broken byte on its own; `from_utf8_lossy` joins some.
fn replace_broken_utf8(bytes: &[u8]) -> String {
    let mut text = String::with_capacity(bytes.len());
    for chunk in bytes.utf8_chunks() {
        text.push_str(chunk.valid());
        text.extend(chunk.invalid().iter().map(|_| char::REPLACEMENT_CHARACTER));
    }
    text
}

/// Go compares keys after simple case folding, which maps two characters
/// outside ASCII onto letters.
fn fold(key: &str) -> String {
    key.chars()
        .map(|character| match character {
            'ſ' => 's',
            '\u{212a}' => 'k',
            other => other.to_ascii_lowercase(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn skip(input: &str) -> Result<()> {
        read_single(input.as_bytes(), |reader| reader.skip())
    }

    fn string(input: &[u8]) -> Result<String> {
        let mut text = "before".to_string();
        read_single(input, |reader| reader.string(&mut text))?;
        Ok(text)
    }

    #[test]
    fn accepts_valid_values() {
        for input in [
            "null",
            " true ",
            "false\r\n\t",
            "0",
            "-0",
            "-12.50e+3",
            "1E-2",
            "{}",
            "[]",
            "[{}]",
            r#"{"a":[1,{"b":null}],"c":"\u00e1\/"}"#,
        ] {
            assert_eq!(skip(input), Ok(()), "{input}");
        }
    }

    #[test]
    fn tells_cut_off_input_from_wrong_input() {
        for input in [
            "", " ", "{", "[1", "[1,", "\"a", "\"\\", "\"\\u00", "tru", "-", "1.", "1e", "{\"a\"",
            "{\"a\":",
        ] {
            assert_eq!(skip(input), Err(Error::Incomplete), "{input}");
        }
        for input in [
            "tRue",
            "nul!",
            "01",
            "+1",
            ".5",
            "1.x",
            "1ex",
            "[1,]",
            "{,}",
            "{a:1}",
            "{\"a\" 1}",
            "{\"a\":1,}",
            "[1 2]",
            "{1:2}",
            "\"\n\"",
            "\"\\x\"",
            "\"\\u00g0\"",
            "{} {}",
            "1 2",
            "nullnull",
            "[}",
            "'a'",
            "NaN",
        ] {
            assert_eq!(skip(input), Err(Error::Invalid), "{input}");
        }
    }

    #[test]
    fn nests_as_deep_as_go_without_overflowing_the_stack() {
        let nested = |depth: usize| "[".repeat(depth) + &"]".repeat(depth);
        assert_eq!(skip(&nested(MAX_DEPTH)), Ok(()));
        assert_eq!(skip(&nested(MAX_DEPTH + 1)), Err(Error::Invalid));
        assert_eq!(skip(&"{\"a\":".repeat(5_000_000)), Err(Error::Invalid));
    }

    #[test]
    fn repairs_text_as_go_does() {
        for (input, want) in [
            (&br#""\ud83d\ude00""#[..], "😀"),
            (br#""\ud83d""#, "\u{fffd}"),
            (br#""\ude00\ud83d""#, "\u{fffd}\u{fffd}"),
            (br#""\ud83d\u0041""#, "\u{fffd}A"),
            (br#""\ud83d\n""#, "\u{fffd}\n"),
            (br#""\"\\\/\b\f\n\r\t\u0000""#, "\"\\/\u{8}\u{c}\n\r\t\0"),
            (b"\"\xe1\xbb<\"", "\u{fffd}\u{fffd}<"),
            (b"\"\xed\xa0\x80\xff\"", "\u{fffd}\u{fffd}\u{fffd}\u{fffd}"),
            (
                "\"Tiếng Việt e\u{302}\u{301}\u{7f}\"".as_bytes(),
                "Tiếng Việt e\u{302}\u{301}\u{7f}",
            ),
            (b"null", "before"),
        ] {
            assert_eq!(string(input).as_deref(), Ok(want));
        }
        assert_eq!(string(b"5"), Err(Error::Invalid));
    }

    #[test]
    fn a_wrong_type_is_reported_only_after_reading_everything() {
        assert_eq!(string(b"[1,2"), Err(Error::Incomplete));
        assert_eq!(string(b"[1,2]"), Err(Error::Invalid));
    }
}
