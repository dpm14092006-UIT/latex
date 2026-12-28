//! Request bodies.

use std::sync::Arc;

use crate::files::StoredFile;
use crate::json::{self, Reader};

#[derive(Debug, Default, PartialEq, Eq)]
pub struct EncodedFile {
    pub filename: String,
    /// The contents as base64, or `file:<sha256>`.
    pub data: String,
    /// The file that `data` names, once it is found.
    pub stored: Option<Arc<StoredFile>>,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct CompileRequest {
    pub latex: String,
    pub images: Vec<EncodedFile>,
    pub assets: Vec<EncodedFile>,
    pub fresh: bool,
}

impl CompileRequest {
    pub fn parse(body: &[u8]) -> json::Result<Self> {
        json::read_single(body, |reader| {
            let mut request = Self::default();
            reader.object(|reader, key| match key {
                "latex" => reader.string(&mut request.latex),
                "images" => reader.array(&mut request.images, encoded_file),
                "assets" => reader.array(&mut request.assets, encoded_file),
                "fresh" => reader.boolean(&mut request.fresh),
                _ => reader.skip(),
            })?;
            Ok(request)
        })
    }
}

fn encoded_file(reader: &mut Reader) -> json::Result<EncodedFile> {
    let mut file = EncodedFile::default();
    reader.object(|reader, key| match key {
        "filename" => reader.string(&mut file.filename),
        "data" => reader.string(&mut file.data),
        _ => reader.skip(),
    })?;
    Ok(file)
}

pub fn parse_doi(body: &[u8]) -> json::Result<String> {
    json::read_single(body, |reader| {
        let mut doi = String::new();
        reader.object(|reader, key| match key {
            "doi" => reader.string(&mut doi),
            _ => reader.skip(),
        })?;
        Ok(doi)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn latex(body: &str) -> json::Result<String> {
        CompileRequest::parse(body.as_bytes()).map(|request| request.latex)
    }

    #[test]
    fn reads_every_field() {
        let request = CompileRequest::parse(
            r#"{"id":7,"latex":"á","images":[{"filename":"image-1.png","data":"QQ==","x":{}},null],"assets":null,"fresh":true}"#
                .as_bytes(),
        )
        .unwrap();
        assert_eq!(request.latex, "á");
        assert_eq!(request.images.len(), 2);
        assert_eq!(request.images[0].filename, "image-1.png");
        assert_eq!(request.images[0].data, "QQ==");
        assert_eq!(request.images[1], EncodedFile::default());
        assert!(request.assets.is_empty() && request.fresh);
    }

    #[test]
    fn keys_ignore_case_and_the_last_one_wins() {
        assert_eq!(latex(r#"{"latex":"a","LaTeX":"b"}"#).unwrap(), "b");
        assert_eq!(latex(r#"{"latex":"a","latex":null}"#).unwrap(), "a");
        let folded = CompileRequest::parse(r#"{"imageſ":[{}],"fre\u017fh":true}"#.as_bytes());
        assert_eq!(folded.as_ref().unwrap().images.len(), 1);
        assert!(folded.unwrap().fresh);
    }

    // Go keeps `data` of the first list here because it reuses the memory.
    #[test]
    fn a_repeated_list_does_not_keep_data_of_the_first() {
        let request = CompileRequest::parse(
            br#"{"images":[{"filename":"a","data":"b"}],"images":[{"filename":"c"}]}"#,
        )
        .unwrap();
        assert_eq!(request.images[0].data, "");
    }

    #[test]
    fn rejects_other_shapes() {
        for body in [
            "[]",
            "5",
            "\"x\"",
            r#"{"latex":5}"#,
            r#"{"latex":{}}"#,
            r#"{"images":{}}"#,
            r#"{"images":[5]}"#,
            r#"{"images":[{"data":[]}]}"#,
            r#"{"fresh":1}"#,
            r#"{"latex":"a"}{"latex":"b"}"#,
            r#"{"latex":"a"}x"#,
        ] {
            assert_eq!(latex(body), Err(json::Error::Invalid), "{body}");
        }
        for body in ["{1:2}", r#"{"latex" 1}"#, r#"{"images":[1 2]}"#, "{,}"] {
            assert_eq!(latex(body), Err(json::Error::Invalid), "{body}");
        }
        assert_eq!(latex(r#"{"images":[],"assets":[]}"#).unwrap(), "");
        assert_eq!(latex("null").unwrap(), "");
        assert_eq!(parse_doi(br#"{"DOI":" 10.1/x "}"#).unwrap(), " 10.1/x ");
        assert_eq!(parse_doi(br#"{"doi":1}"#), Err(json::Error::Invalid));
        assert_eq!(parse_doi("{\"\u{212a}\":[1]}".as_bytes()).unwrap(), "");
    }
}
