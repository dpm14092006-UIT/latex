//! Looks up the BibTeX entry of a DOI. This is the only part of the backend
//! that uses the network, and only to reach the DOI resolvers.

use std::sync::LazyLock;
use std::time::Duration;

use hyper::StatusCode;
use regex::Regex;
use reqwest::header::ACCEPT;
use reqwest::redirect::Policy;
use reqwest::{Client, Url};
use serde_json::Value;
use tokio::time::timeout;
use tokio_util::task::AbortOnDropHandle;

use crate::error::ServiceError;
use crate::json::{Reader, read_single};

const TIME_LIMIT: Duration = Duration::from_secs(15);
/// How long a finished lookup waits for the optional print year.
const EXTRA_WAIT: Duration = Duration::from_secs(4);
const MAX_ENTRY: usize = 256 << 10;
/// A Crossref record lists every reference of the article.
const MAX_RECORD: usize = 4 << 20;
const MAX_REDIRECTS: usize = 5;
const USER_AGENT: &str = "VietLaTeXStudio (citation lookup)";
/// The only hosts a lookup may be redirected to.
const RESOLVERS: [&str; 10] = [
    "doi.org",
    "dx.doi.org",
    "api.crossref.org",
    "data.crossref.org",
    // DataCite, for arXiv and Zenodo among others.
    "data.crosscite.org",
    "data.datacite.org",
    "api.datacite.org",
    "data.jalc.org",
    "api.japanlinkcenter.org",
    "doi.crossref.org",
];

// Spelled out: `\s` would also match spaces that are not ASCII.
static DOI: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"^10\.[0-9]{4,9}/[^\t\n\x0c\r "<>{}\\]{1,300}$"#).unwrap());
static YEAR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?is)(?-u:\b)year[\t\n\x0c\r ]*=[\t\n\x0c\r ]*(\{[^}]*\}|"[^"]*"|[^,\r\n]+)"#)
        .unwrap()
});
static ARTICLE_KEY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?is)@[\t\n\x0c\r ]*article[\t\n\x0c\r ]*[{(][\t\n\x0c\r ]*([^,\t\n\x0c\r ]+)[\t\n\x0c\r ]*,",
    )
    .unwrap()
});

type Result<T> = std::result::Result<T, ServiceError>;

#[derive(Clone)]
pub struct Doi {
    client: Client,
    resolver: String,
    crossref: String,
    extra_wait: Duration,
}

impl Default for Doi {
    fn default() -> Self {
        let resolver = |url: &Url| {
            let host = url.host_str().unwrap_or_default();
            url.scheme() == "https" && RESOLVERS.contains(&host)
        };
        Self::new(
            "https://doi.org/",
            "https://api.crossref.org/works/",
            resolver,
        )
    }
}

impl Doi {
    /// `allowed` says where a server may redirect to.
    fn new(resolver: &str, crossref: &str, allowed: fn(&Url) -> bool) -> Self {
        let redirects = Policy::custom(move |attempt| {
            if attempt.previous().len() >= MAX_REDIRECTS || !allowed(attempt.url()) {
                return attempt.error("not a DOI resolver, or too many redirects");
            }
            attempt.follow()
        });
        let client = Client::builder()
            .user_agent(USER_AGENT)
            .redirect(redirects)
            .timeout(TIME_LIMIT)
            .build()
            // Fails only where the system has no TLS at all.
            .unwrap_or_default();
        Self {
            client,
            resolver: resolver.into(),
            crossref: crossref.into(),
            extra_wait: EXTRA_WAIT,
        }
    }

    /// The BibTeX entry of a DOI that `normalize` accepted.
    pub async fn look_up(&self, doi: &str) -> Result<String> {
        timeout(TIME_LIMIT, self.fetch(doi))
            .await
            .unwrap_or_else(|_| Err(unreachable()))
    }

    async fn fetch(&self, doi: &str) -> Result<String> {
        let print_year = self.clone().print_year(doi.to_owned());
        let print_year = AbortOnDropHandle::new(tokio::spawn(print_year));
        let request = self
            .client
            .get(format!("{}{}", self.resolver, escape(doi)))
            .header(ACCEPT, "application/x-bibtex; charset=utf-8");
        let response = request.send().await.map_err(|_| unreachable())?;
        match response.status() {
            StatusCode::OK => {}
            StatusCode::NOT_FOUND => {
                let message = format!("Không tìm thấy DOI {doi}.");
                return Err(ServiceError::new(StatusCode::NOT_FOUND, message));
            }
            _ => return Err(gateway(format!("doi.org trả về lỗi khi tra {doi}."))),
        }
        let body = read(response, MAX_ENTRY)
            .await
            .ok_or_else(|| gateway("Dữ liệu DOI không hợp lệ."))?;
        let entry = String::from_utf8_lossy(&body);
        let entry = entry.trim();
        if !entry.starts_with('@') {
            return Err(gateway(format!("DOI {doi} không có dữ liệu BibTeX.")));
        }
        Ok(match timeout(self.extra_wait, print_year).await {
            Ok(Ok(Some(year))) => use_print_year(entry, year),
            _ => entry.to_owned(),
        })
    }

    /// The year of the printed issue of a journal article. The resolver often
    /// gives the year it was first online. Without an answer from Crossref the
    /// lookup still succeeds.
    async fn print_year(self, doi: String) -> Option<i64> {
        let request = self
            .client
            .get(format!("{}{}", self.crossref, escape(&doi)))
            .header(ACCEPT, "application/json");
        let response = request.send().await.ok()?;
        if response.status() != StatusCode::OK {
            return None;
        }
        printed(&read(response, MAX_RECORD).await?)
    }
}

/// The DOI in what the user typed, without the address of the resolver.
pub fn normalize(typed: &str) -> Result<&str> {
    let typed = typed.trim();
    let prefixes = [
        "https://doi.org/",
        "http://doi.org/",
        "https://dx.doi.org/",
        "http://dx.doi.org/",
        "doi:",
    ];
    let doi = prefixes
        .iter()
        .find_map(|prefix| {
            let start = typed.get(..prefix.len())?;
            start
                .eq_ignore_ascii_case(prefix)
                .then(|| typed[prefix.len()..].trim())
        })
        .unwrap_or(typed);
    if DOI.is_match(doi) {
        return Ok(doi);
    }
    Err(ServiceError::new(
        StatusCode::BAD_REQUEST,
        "DOI không hợp lệ.",
    ))
}

/// Percent-encodes what may not stand in the path of an address, as Go does.
pub fn escape(doi: &str) -> String {
    let mut path = String::with_capacity(doi.len());
    for byte in doi.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.~$&+,/:;=@".contains(&byte) {
            path.push(byte.into());
        } else {
            path.push_str(&format!("%{byte:02X}"));
        }
    }
    path
}

async fn read(mut response: reqwest::Response, limit: usize) -> Option<Vec<u8>> {
    let mut body = Vec::new();
    while let Some(piece) = response.chunk().await.ok()? {
        if body.len() + piece.len() > limit {
            return None;
        }
        body.extend_from_slice(&piece);
    }
    Some(body)
}

fn printed(record: &[u8]) -> Option<i64> {
    let record = read_single(record, Reader::value).ok()?;
    let article = &record["message"];
    if article["type"] != "journal-article" {
        return None;
    }
    let date = |place: &Value| {
        let parts = place["published-print"]["date-parts"].as_array()?;
        (!parts.is_empty()).then(|| parts[0][0].as_i64())
    };
    date(article)
        .or_else(|| date(&article["journal-issue"]))
        .flatten()
        .filter(|year| (1000..=9999).contains(year))
}

/// Corrects the year, and also the key when it has the `Author_YYYY` form the
/// resolver gives. Other keys stay as they are.
pub fn use_print_year(entry: &str, year: i64) -> String {
    let Some(field) = YEAR.captures(entry).and_then(|found| found.get(1)) else {
        return entry.to_owned();
    };
    let value = field.as_str().trim();
    let (open, inner, close) = match value.as_bytes() {
        [b'{', .., b'}'] => ("{", value[1..value.len() - 1].trim(), "}"),
        [b'"', .., b'"'] => ("\"", value[1..value.len() - 1].trim(), "\""),
        _ => ("", value, ""),
    };
    let old = match inner.parse::<i64>() {
        Ok(old) if inner.len() == 4 && old != year => old,
        _ => return entry.to_owned(),
    };
    let mut result = entry.to_owned();
    result.replace_range(field.range(), &format!("{open}{year}{close}"));

    let key = ARTICLE_KEY
        .captures(&result)
        .and_then(|found| found.get(1))
        .map(|key| key.range());
    if let Some(key) = key
        && let Some(author) = result[key.clone()].strip_suffix(&old.to_string())
        && (author.ends_with('_') || author.ends_with('-'))
        && author.chars().count() > 1
        && (1900..2100).contains(&old)
    {
        let year_at = key.start + author.len()..key.end;
        result.replace_range(year_at, &year.to_string());
    }
    result
}

fn unreachable() -> ServiceError {
    gateway("Không kết nối được doi.org. Kiểm tra mạng rồi thử lại.")
}

fn gateway(message: impl Into<String>) -> ServiceError {
    ServiceError::new(StatusCode::BAD_GATEWAY, message)
}

#[cfg(test)]
#[path = "doi_tests.rs"]
mod tests;
