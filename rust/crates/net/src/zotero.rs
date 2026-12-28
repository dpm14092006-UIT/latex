//! Searches the Zotero program on this computer. The address is fixed, no
//! redirect is followed, and nothing about the document is sent.

use std::sync::{LazyLock, Mutex, PoisonError};
use std::time::Duration;

use regex::Regex;
use reqwest::{Client, StatusCode, Url, redirect::Policy};
use serde_json::{Map, Value, json};
use tokio::time::Instant;

use crate::Result;
use crate::script::{is_space, is_truthy, length, start as start_of, text, trim};

const ADDRESS: &str = "http://127.0.0.1:23119";
const PAGE: usize = 15;
const SCAN_PAGE: usize = 100;
const MAX_SCAN_ITEMS: usize = 10_000;
const MAX_RESPONSE: usize = 2 << 20;
const MAX_START: usize = 1_000_000;
const MAX_TEXT: usize = 200;
const KEPT_SEARCHES: usize = 20;
const KEEP: Duration = Duration::from_secs(2 * 60);
const TIME_LIMIT: Duration = Duration::from_secs(8);
/// What the app uses of an item. The rest, such as private notes, stays out.
const FIELDS: [&str; 13] = [
    "title",
    "type",
    "author",
    "editor",
    "issued",
    "DOI",
    "ISBN",
    "URL",
    "publisher",
    "issue",
    "volume",
    "page",
    "container-title",
];

static DOI_ADDRESS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^https?://(?:dx\.)?doi\.org/").unwrap());
static DOI_LABEL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^doi[\s\x{feff}--\x{85}]*:[\s\x{feff}--\x{85}]*").unwrap());

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Field {
    #[default]
    TitleCreator,
    Doi,
    Isbn,
}

#[derive(Clone, Debug, Default)]
pub struct Search {
    pub query: String,
    pub start: usize,
    pub collection: String,
    pub tag: String,
    pub field: Field,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Found {
    pub items: Vec<Value>,
    pub previous: Option<usize>,
    pub next: Option<usize>,
    /// `key`, `name` and `parentCollection` of each collection.
    pub collections: Vec<Value>,
    /// In Zotero's order. The page sorts them, as it knows Vietnamese order.
    pub tags: Vec<String>,
}

type Facets = (Vec<Value>, Vec<String>);
type SearchKey = (Field, String, String, String);

pub struct Zotero {
    client: Client,
    address: String,
    facets: Mutex<Option<(Instant, Facets)>>,
    /// Oldest first.
    searches: Mutex<Vec<(SearchKey, Instant, Vec<Value>)>>,
}

impl Default for Zotero {
    fn default() -> Self {
        Self::at(ADDRESS)
    }
}

impl Zotero {
    /// Zotero at another address, for tests.
    pub fn at(address: &str) -> Self {
        let client = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .timeout(TIME_LIMIT)
            .build()
            // Fails only where the system has no TLS at all.
            .unwrap_or_default();
        Self {
            client,
            address: address.into(),
            facets: Mutex::default(),
            searches: Mutex::default(),
        }
    }

    pub async fn search(&self, search: &Search) -> Result<Found> {
        let key_is_valid = search.collection.is_empty() || is_key(&search.collection);
        if length(&search.query) > MAX_TEXT
            || length(&search.tag) > MAX_TEXT
            || search.start > MAX_START
            || !key_is_valid
        {
            return Err("Thông tin tìm kiếm Zotero không hợp lệ.".into());
        }
        let query = trim(&search.query);
        match search.field {
            Field::TitleCreator => {}
            _ if query.is_empty() => return Err("Nhập DOI hoặc ISBN cần tìm.".into()),
            Field::Doi if normalize_doi(query).is_empty() => {
                return Err("Nhập DOI hợp lệ cần tìm.".into());
            }
            Field::Isbn if normalize_isbn(query).is_empty() => {
                return Err("Nhập ISBN hợp lệ cần tìm.".into());
            }
            _ => {}
        }

        let (collections, tags) = self.facets().await?;
        let start = search.start;
        let (items, more) = if search.field == Field::TitleCreator {
            self.page(search, query).await?
        } else {
            let matches = self.by_identifier(search, query).await?;
            let more = start + PAGE < matches.len();
            let items = matches.into_iter().skip(start).take(PAGE).collect();
            (items, more)
        };
        Ok(Found {
            items,
            previous: (start > 0).then(|| start.saturating_sub(PAGE)),
            next: more.then_some(start + PAGE),
            collections,
            tags,
        })
    }

    async fn page(&self, search: &Search, query: &str) -> Result<(Vec<Value>, bool)> {
        let start = search.start;
        // One more than a page tells whether there is a next one.
        let mut url = self.items(&search.collection, start, PAGE + 1)?;
        {
            let mut pairs = url.query_pairs_mut();
            pairs.append_pair("qmode", "titleCreatorYear");
            for (name, value) in [("q", query), ("tag", &search.tag)] {
                if !value.is_empty() {
                    pairs.append_pair(name, value);
                }
            }
        }
        let (data, total) = self.get(url).await?;
        let rows = rows(&data)?;
        let more =
            rows.len() > PAGE || total.is_some_and(|total| ((start + rows.len()) as f64) < total);
        Ok((items(&rows[..rows.len().min(PAGE)]).collect(), more))
    }

    /// Zotero cannot search for these, so this reads the whole library.
    async fn by_identifier(&self, search: &Search, query: &str) -> Result<Vec<Value>> {
        let key = (
            search.field,
            search.collection.clone(),
            search.tag.to_lowercase(),
            query.to_lowercase(),
        );
        let lock = || self.searches.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some((_, since, items)) = lock().iter().find(|kept| kept.0 == key)
            && since.elapsed() < KEEP
        {
            return Ok(items.clone());
        }
        let mut matches = Vec::new();
        let mut start = 0;
        let mut total = f64::INFINITY;
        while (start as f64) < total {
            let mut url = self.items(&search.collection, start, SCAN_PAGE)?;
            if !search.tag.is_empty() {
                url.query_pairs_mut().append_pair("tag", &search.tag);
            }
            let (data, stated) = self.get(url).await?;
            total = stated.unwrap_or(total);
            // Zotero counts raw rows, also those without a title.
            let rows = rows(&data)?;
            let end = start + rows.len();
            if end > MAX_SCAN_ITEMS || (end == MAX_SCAN_ITEMS && (end as f64) < total) {
                return Err("Thư viện Zotero quá lớn để dò DOI/ISBN một lần. Hãy chọn một bộ sưu tập hoặc nhãn hẹp hơn.".into());
            }
            matches.extend(items(rows).filter(|item| is_match(item, search.field, query)));
            if rows.len() < SCAN_PAGE {
                break;
            }
            start = end;
        }
        let mut searches = lock();
        searches.retain(|kept| kept.0 != key);
        if searches.len() >= KEPT_SEARCHES {
            searches.remove(0);
        }
        searches.push((key, Instant::now(), matches.clone()));
        Ok(matches)
    }

    async fn facets(&self) -> Result<Facets> {
        let lock = || self.facets.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some((since, facets)) = &*lock()
            && since.elapsed() < KEEP
        {
            return Ok(facets.clone());
        }
        let list = |name| async move {
            let mut url = self.url(name)?;
            url.set_query(Some("format=json&limit=1000"));
            self.get(url).await
        };
        let ((collections, _), (tags, _)) = tokio::try_join!(list("collections"), list("tags"))?;
        let collections = rows(&collections)?.iter().filter_map(collection).collect();
        let mut names: Vec<String> = Vec::new();
        for tag in rows(&tags)?.iter().filter_map(tag) {
            if !names.iter().any(|name| name == tag) {
                names.push(tag.into());
            }
        }
        let facets = (collections, names);
        *lock() = Some((Instant::now(), facets.clone()));
        Ok(facets)
    }

    fn url(&self, path: &str) -> Result<Url> {
        Url::parse(&format!("{}/api/users/0/{path}", self.address)).map_err(|_| unreachable())
    }

    fn items(&self, collection: &str, start: usize, limit: usize) -> Result<Url> {
        let mut url = if collection.is_empty() {
            self.url("items/top")?
        } else {
            self.url(&format!("collections/{collection}/items/top"))?
        };
        url.query_pairs_mut()
            .append_pair("format", "csljson")
            .append_pair("limit", &limit.to_string())
            .append_pair("start", &start.to_string())
            .append_pair("itemType", "-attachment || note || annotation");
        Ok(url)
    }

    /// The answer, and how many rows Zotero says there are in all.
    async fn get(&self, url: Url) -> Result<(Value, Option<f64>)> {
        let failed = |error: reqwest::Error| {
            if error.is_timeout() {
                "Zotero không phản hồi kịp. Vui lòng thử lại.".into()
            } else {
                unreachable()
            }
        };
        let request = self.client.get(url).header("Zotero-API-Version", "3");
        let mut response = request.send().await.map_err(failed)?;
        let status = response.status();
        if status.is_redirection() && response.headers().contains_key("location") {
            return Err(unreachable());
        }
        if status == StatusCode::FORBIDDEN {
            return Err("Trong Zotero, mở Settings → Advanced và cho phép ứng dụng trên máy kết nối với Zotero.".into());
        }
        if !status.is_success() {
            let status = status.as_u16();
            return Err(format!(
                "Zotero trả về lỗi HTTP {status}. Hãy kiểm tra phiên bản Zotero trên máy."
            ));
        }
        let total = response.headers().get("Total-Results").and_then(|total| {
            let total = total.to_str().ok()?.trim();
            let total = if total.is_empty() { "0" } else { total };
            total.parse().ok().filter(|total: &f64| total.is_finite())
        });
        let mut body = Vec::new();
        while let Some(piece) = response.chunk().await.map_err(failed)? {
            if body.len() + piece.len() > MAX_RESPONSE {
                return Err("Kết quả Zotero quá lớn. Hãy thu hẹp từ khóa.".into());
            }
            body.extend_from_slice(&piece);
        }
        let data = serde_json::from_str(&String::from_utf8_lossy(&body))
            .map_err(|_| "Zotero không trả về JSON hợp lệ.")?;
        Ok((data, total))
    }
}

fn unreachable() -> String {
    "Không kết nối được Zotero. Mở Zotero trên máy và bật Local API trong Settings → Advanced."
        .into()
}

fn is_key(key: &str) -> bool {
    key.len() == 8
        && key
            .bytes()
            .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit())
}

fn rows(data: &Value) -> Result<&[Value]> {
    let rows = data.as_array().or_else(|| data["items"].as_array());
    Ok(rows.ok_or("Không đọc được kết quả Zotero.")?)
}

fn items(rows: &[Value]) -> impl Iterator<Item = Value> {
    let titled = |row: &&Value| {
        row["title"]
            .as_str()
            .is_some_and(|title| !trim(title).is_empty())
    };
    rows.iter().filter(titled).map(|row| {
        let field = |name: &str| Some((name.to_owned(), row.get(name)?.clone()));
        Value::Object(FIELDS.into_iter().filter_map(field).collect::<Map<_, _>>())
    })
}

/// Zotero puts the fields in `data`; older versions do not.
fn fields(row: &Value) -> &Value {
    let data = &row["data"];
    if is_truthy(data) { data } else { row }
}

fn collection(row: &Value) -> Option<Value> {
    let data = fields(row);
    let key = data["key"].as_str().filter(|key| is_key(key))?;
    Some(json!({
        "key": key,
        "name": start_of(data["name"].as_str()?, MAX_TEXT),
        "parentCollection": data["parentCollection"].as_str().unwrap_or_default(),
    }))
}

fn tag(row: &Value) -> Option<&str> {
    let tag = fields(row)["tag"].as_str()?;
    (!trim(tag).is_empty() && length(tag) <= MAX_TEXT).then_some(tag)
}

fn normalize_doi(typed: &str) -> String {
    let doi = DOI_ADDRESS.replace(trim(typed), "");
    let doi = DOI_LABEL.replace(&doi, "");
    doi.trim_end_matches(|letter| is_space(letter) || ".,;".contains(letter))
        .to_lowercase()
}

fn normalize_isbn(typed: &str) -> String {
    typed
        .chars()
        .filter(|letter| letter.is_ascii_digit() || letter.eq_ignore_ascii_case(&'x'))
        .map(|letter| letter.to_ascii_uppercase())
        .collect()
}

fn is_match(item: &Value, field: Field, query: &str) -> bool {
    if field == Field::Doi {
        return normalize_doi(&text(&item["DOI"])).contains(&normalize_doi(query));
    }
    let wanted = normalize_isbn(query);
    let has = |isbn: &Value| normalize_isbn(&text(isbn)).contains(&wanted);
    match &item["ISBN"] {
        Value::Array(all) => all.iter().any(has),
        one => has(one),
    }
}

#[cfg(test)]
#[path = "zotero_tests.rs"]
mod tests;
