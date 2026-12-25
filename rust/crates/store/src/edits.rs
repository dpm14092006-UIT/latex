//! Changes to the body of a document since it was last written whole. The page
//! sends the blocks that differ, and the store only cuts and joins the list: it
//! does not know what a block means.

use rusqlite::{Connection, OptionalExtension};

use crate::error::{Result, StoreError};
use crate::json::{self, Fields, Writer, compress, decompress};
use crate::store::sql;

/// More than this and reading a document would get slower than writing it.
const MAX_EDITS: i64 = 200;
const MAX_BYTES: i64 = 128 * 1024;

/// `size` is the number of blocks afterwards, so a wrong edit is refused when it
/// arrives and not when the document is read.
struct Edit<'a> {
    from: usize,
    remove: usize,
    size: usize,
    insert: Vec<&'a str>,
}

impl<'a> Edit<'a> {
    fn parse(raw: &'a str) -> Option<Self> {
        let fields = json::object(raw)?;
        let number = |name| fields.get(name)?.parse().ok();
        Some(Self {
            from: number("from")?,
            remove: number("remove")?,
            size: number("size")?,
            insert: json::array(fields.get("insert")?)?
                .into_iter()
                .map(|block| block.get())
                .collect(),
        })
    }

    fn fits(&self, blocks: usize) -> bool {
        self.from
            .checked_add(self.remove)
            .is_some_and(|end| end <= blocks)
            && self.size == blocks - self.remove + self.insert.len()
    }
}

/// Adds one edit on top of revision `base`.
pub fn add(db: &Connection, document: &str, revision: i64, raw: &str) -> Result<()> {
    let refused = || StoreError::Incomplete(format!("bản trước của tài liệu {document}"));
    let base: Option<i64> = json::object(raw).and_then(|fields| fields.get("base")?.parse().ok());
    let edit = Edit::parse(raw).ok_or_else(refused)?;
    let last = db
        .prepare_cached(
            "SELECT patch FROM edit WHERE document_id = ?1 ORDER BY revision DESC LIMIT 1",
        )?
        .query_row([document], |row| Ok(decompress(row.get_ref(0)?.as_blob()?)))
        .optional()?
        .transpose()?;
    let blocks = match &last {
        Some(last) => Edit::parse(last).map(|edit| edit.size),
        None => body(db, document)?.and_then(|body| {
            let fields = json::object(&body)?;
            Some(json::array(fields.get("content")?)?.len())
        }),
    };
    if base != Some(revision - 1) || !blocks.is_some_and(|blocks| edit.fits(blocks)) {
        return Err(refused());
    }
    db.prepare_cached("INSERT INTO edit (document_id, revision, patch) VALUES (?1, ?2, ?3)")?
        .execute((document, revision, compress(raw)?))?;
    db.prepare_cached("UPDATE document SET edits = edits + 1 WHERE id = ?1")?
        .execute([document])?;
    let (count, bytes): (i64, i64) = db
        .prepare_cached("SELECT count(*), sum(length(patch)) FROM edit WHERE document_id = ?1")?
        .query_row([document], |row| Ok((row.get(0)?, row.get(1)?)))?;
    if count >= MAX_EDITS || bytes >= MAX_BYTES {
        merge(db, document)?;
    }
    Ok(())
}

/// Forgets the edits, because the whole body was just written.
pub fn clear(db: &Connection, document: &str) -> Result<()> {
    db.prepare_cached("DELETE FROM edit WHERE document_id = ?1")?
        .execute([document])?;
    db.prepare_cached("UPDATE document SET edits = 0 WHERE id = ?1 AND edits > 0")?
        .execute([document])?;
    Ok(())
}

/// The body with every edit in it.
pub fn body(db: &Connection, document: &str) -> Result<Option<String>> {
    let whole = db
        .prepare_cached(sql::PART)?
        .query_row([document, "body"], |row| {
            Ok(decompress(row.get_ref(0)?.as_blob()?))
        })
        .optional()?;
    let Some(whole) = whole.transpose()? else {
        return Ok(None);
    };
    let edits = db
        .prepare_cached(sql::EDITS)?
        .query_map([document], |row| Ok(decompress(row.get_ref(0)?.as_blob()?)))?
        .collect::<std::result::Result<Result<Vec<String>>, _>>()??;
    let count: Option<i64> = db
        .prepare_cached("SELECT edits FROM document WHERE id = ?1")?
        .query_row([document], |row| row.get(0))
        .optional()?;
    if count != Some(edits.len() as i64) {
        return Err(StoreError::Damaged(format!(
            "thiếu bản vá của tài liệu {document}"
        )));
    }
    if edits.is_empty() {
        return Ok(Some(whole));
    }
    apply(&whole, &edits).map(Some)
}

fn merge(db: &Connection, document: &str) -> Result<()> {
    if let Some(body) = body(db, document)? {
        db.prepare_cached(
            "UPDATE part SET content = ?2, revision = (SELECT max(revision) FROM edit WHERE document_id = ?1)
             WHERE document_id = ?1 AND kind = 'body'",
        )?
        .execute((document, compress(&body)?))?;
    }
    clear(db, document)
}

/// Merges every document, for the moments when nobody waits.
pub fn merge_all(db: &mut Connection) -> Result<()> {
    let step = db.transaction()?;
    let documents = step
        .prepare_cached("SELECT DISTINCT document_id FROM edit")?
        .query_map([], |row| row.get(0))?
        .collect::<std::result::Result<Vec<String>, _>>()?;
    for document in &documents {
        merge(&step, document)?;
    }
    Ok(step.commit()?)
}

fn apply(whole: &str, edits: &[String]) -> Result<String> {
    let damaged = || StoreError::Damaged("bản vá không khớp với tài liệu".into());
    let fields = Fields::parse(whole.as_bytes())?;
    let mut blocks: Vec<&str> = fields
        .get("content")
        .and_then(json::array)
        .ok_or_else(damaged)?
        .into_iter()
        .map(|block| block.get())
        .collect();
    for raw in edits {
        let edit = Edit::parse(raw)
            .filter(|edit| edit.fits(blocks.len()))
            .ok_or_else(damaged)?;
        blocks.splice(edit.from..edit.from + edit.remove, edit.insert);
    }
    let mut result = Writer::new();
    for (name, value) in &fields.0 {
        if name == "content" {
            result.field(name, &json::list(&blocks));
        } else {
            result.field(name, value.get());
        }
    }
    Ok(result.finish())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 100,000 random edits, merged as often as the store does it.
    #[test]
    fn edits_give_the_same_text_as_the_page() {
        let mut state = 7_u64;
        let mut random = |limit: usize| {
            state = state
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1);
            (state >> 33) as usize % limit
        };
        let mut model: Vec<String> = (0..50).map(|index| format!("{{\"n\":{index}}}")).collect();
        let text =
            |blocks: &[String]| format!("{{\"type\":\"doc\",\"content\":{}}}", json::list(blocks));
        let mut stored = text(&model);
        let mut edits = Vec::new();
        for index in 0..100_000 {
            let from = random(model.len() + 1);
            let remove = random(4).min(model.len() - from);
            let most = if model.len() > 80 { 2 } else { 5 };
            let insert: Vec<String> = (0..random(most))
                .map(|part| format!("{{\"text\":\"[{index}, \\\"{part}\\\"] ễ\"}}"))
                .collect();
            model.splice(from..from + remove, insert.iter().cloned());
            edits.push(format!(
                "{{\"base\":0,\"from\":{from},\"remove\":{remove},\"size\":{},\"insert\":{}}}",
                model.len(),
                json::list(&insert)
            ));
            if edits.len() == MAX_EDITS as usize {
                stored = apply(&stored, &edits).unwrap();
                edits.clear();
                assert_eq!(stored, text(&model));
            }
        }
        assert!(apply(&stored, &[edit(model.len() + 1, 0, 0)]).is_err());
        assert!(apply(&stored, &[edit(0, model.len() + 1, 0)]).is_err());
        assert!(apply(&stored, &[edit(0, 0, 1)]).is_err());
    }

    fn edit(from: usize, remove: usize, size: usize) -> String {
        format!("{{\"from\":{from},\"remove\":{remove},\"size\":{size},\"insert\":[]}}")
    }
}
