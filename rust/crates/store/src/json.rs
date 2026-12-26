//! JSON objects read one level at a time. Values keep their exact text, so
//! nothing changes for fields this version of the app does not know.

use std::fmt;

use serde::de::{Deserialize, Deserializer, MapAccess, Visitor};
use serde_json::value::RawValue;

use crate::error::{Result, StoreError};

pub struct Fields<'a>(pub Vec<(String, &'a RawValue)>);

impl<'de: 'a, 'a> Deserialize<'de> for Fields<'a> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        struct Object;
        impl<'de> Visitor<'de> for Object {
            type Value = Vec<(String, &'de RawValue)>;
            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("an object")
            }
            fn visit_map<A: MapAccess<'de>>(
                self,
                mut map: A,
            ) -> std::result::Result<Self::Value, A::Error> {
                let mut fields = Vec::new();
                while let Some(field) = map.next_entry()? {
                    fields.push(field);
                }
                Ok(fields)
            }
        }
        deserializer.deserialize_map(Object).map(Self)
    }
}

impl<'a> Fields<'a> {
    pub fn parse(text: &'a [u8]) -> Result<Self> {
        Ok(serde_json::from_slice(text)?)
    }

    /// The last of several equal names wins, as in JavaScript.
    pub fn get(&self, name: &str) -> Option<&'a str> {
        self.0
            .iter()
            .rev()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.get())
    }

    pub fn text(&self, name: &str) -> Option<String> {
        text(self.get(name)?)
    }
}

pub fn object(raw: &str) -> Option<Fields<'_>> {
    serde_json::from_str(raw).ok()
}

pub fn array(raw: &str) -> Option<Vec<&RawValue>> {
    serde_json::from_str(raw).ok()
}

pub fn text(raw: &str) -> Option<String> {
    serde_json::from_str(raw).ok()
}

pub fn quote(text: &str) -> String {
    serde_json::Value::from(text).to_string()
}

/// Writes an object one field at a time.
pub struct Writer {
    text: String,
}

impl Writer {
    pub fn new() -> Self {
        Self { text: "{".into() }
    }

    pub fn field(&mut self, name: &str, raw: &str) {
        if self.text.len() > 1 {
            self.text.push(',');
        }
        self.text.push_str(&quote(name));
        self.text.push(':');
        self.text.push_str(raw);
    }

    pub fn finish(mut self) -> String {
        self.text.push('}');
        self.text
    }
}

pub fn list<T: AsRef<str>>(items: impl IntoIterator<Item = T>) -> String {
    let mut text = String::from("[");
    for (index, item) in items.into_iter().enumerate() {
        if index > 0 {
            text.push(',');
        }
        text.push_str(item.as_ref());
    }
    text.push(']');
    text
}

/// With a checksum of the text, which `decompress` compares: SQLite only
/// notices damage to the shape of its pages, not to what is in them.
pub fn compress(text: &str) -> Result<Vec<u8>> {
    let mut compressor = zstd::bulk::Compressor::new(3)?;
    compressor.include_checksum(true)?;
    Ok(compressor.compress(text.as_bytes())?)
}

pub fn decompress(bytes: &[u8]) -> Result<String> {
    let text = zstd::stream::decode_all(bytes)
        .map_err(|error| StoreError::Damaged(format!("không giải nén được: {error}")))?;
    String::from_utf8(text).map_err(|error| StoreError::Damaged(error.to_string()))
}
