use std::sync::{Arc, Mutex};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::time::{Instant, sleep};

use super::*;

const ONLINE: &str = "@article{Doe_2020, title={T}, year={2020}}";
const RECORD: &str =
    r#"{"message":{"type":"journal-article","published-print":{"date-parts":[[2021,3]]}}}"#;

/// Answers on this computer in place of doi.org (`/doi/…`) and Crossref
/// (`/works/…`). An empty answer means silence.
struct Server {
    address: String,
    requests: Arc<Mutex<Vec<String>>>,
}

fn answer(status: &str, headers: &str, body: &str) -> String {
    let length = body.len();
    format!(
        "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Length: {length}\r\n{headers}\r\n{body}"
    )
}

fn ok(body: &str) -> String {
    answer("200 OK", "", body)
}

fn redirect(to: &str) -> String {
    answer("302 Found", &format!("Location: {to}\r\n"), "")
}

impl Server {
    async fn start(reply: impl Fn(&str) -> String + Send + Sync + 'static) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let requests: Arc<Mutex<Vec<String>>> = Arc::default();
        let (seen, reply) = (requests.clone(), Arc::new(reply));
        tokio::spawn(async move {
            loop {
                let (mut stream, _) = listener.accept().await.unwrap();
                let (seen, reply) = (seen.clone(), reply.clone());
                tokio::spawn(async move {
                    let mut head = Vec::new();
                    while !head.ends_with(b"\r\n\r\n") {
                        head.push(stream.read_u8().await.unwrap());
                    }
                    let head = String::from_utf8(head).unwrap();
                    let path = head.split(' ').nth(1).unwrap().to_owned();
                    seen.lock().unwrap().push(head);
                    let reply = reply(&path);
                    if reply.is_empty() {
                        // Until the client gives up.
                        let _ = stream.read_u8().await;
                    }
                    let _ = stream.write_all(reply.as_bytes()).await;
                });
            }
        });
        Self { address, requests }
    }

    fn doi(&self) -> Doi {
        let here = |url: &Url| url.host_str() == Some("127.0.0.1");
        let (resolver, crossref) = (
            format!("{}/doi/", self.address),
            format!("{}/works/", self.address),
        );
        Doi::new(&resolver, &crossref, here)
    }

    fn requests(&self) -> Vec<String> {
        self.requests.lock().unwrap().clone()
    }
}

/// What a lookup gives when Crossref answers `record`.
async fn with_record(record: &str) -> String {
    let record = record.to_owned();
    let server = Server::start(move |path| {
        if path.starts_with("/works/") {
            ok(&record)
        } else {
            ok(ONLINE)
        }
    })
    .await;
    server.doi().look_up("10.1000/x").await.unwrap()
}

/// How a lookup fails when the resolver answers like this.
async fn refused(reply: String) -> (u16, String) {
    let server = Server::start(move |path| {
        if path.starts_with("/works/") {
            ok("{}")
        } else {
            reply.clone()
        }
    })
    .await;
    let error = server.doi().look_up("10.1000/x").await.unwrap_err();
    (error.status.as_u16(), error.message)
}

#[test]
fn accepts_dois_as_people_type_them() {
    for (typed, doi) in [
        (" https://doi.org/10.1109/5.771073 ", "10.1109/5.771073"),
        ("DOI: 10.1000/xyz", "10.1000/xyz"),
        ("HTTP://dx.DOI.org/10.1000/abc", "10.1000/abc"),
        (
            "https://dx.doi.org/10.123456789/ế(1);2",
            "10.123456789/ế(1);2",
        ),
    ] {
        assert_eq!(normalize(typed).unwrap(), doi);
    }
    assert!(normalize(&format!("10.1000/{}", "ế".repeat(300))).is_ok());
    let long = format!("10.1000/{}", "x".repeat(301));
    for typed in [
        "",
        "ế",
        "doi:",
        "not-a-doi",
        "10.1/short",
        "10.1234567890/x",
        "10.1000/",
        "10.1000/a b",
        "10.1000/a\nb",
        "10.1000/{a}",
        "https://evil.example/10.1000/x",
        "doi:doi:10.1000/x",
        &long,
    ] {
        assert_eq!(
            normalize(typed).unwrap_err().status.as_u16(),
            400,
            "{typed}"
        );
    }
}

#[test]
fn corrects_year_and_key() {
    let corrected = |entry: &str| use_print_year(entry, 2021);
    for (entry, expected) in [
        (
            "@article{Doe_2020, year={2020}}",
            "@article{Doe_2021, year={2021}}",
        ),
        (
            "@article{Doe-2020, year = \"2020\"}",
            "@article{Doe-2021, year = \"2021\"}",
        ),
        (
            "@Article( Đỗ_2020 , YEAR= 2020, a=1)",
            "@Article( Đỗ_2021 , YEAR= 2021, a=1)",
        ),
        (
            "@article{Doe2020, year={2020}}",
            "@article{Doe2020, year={2021}}",
        ),
        (
            "@article{Doe_2019, year={2020}}",
            "@article{Doe_2019, year={2021}}",
        ),
        (
            "@article{_2020, year={2020}}",
            "@article{_2020, year={2021}}",
        ),
        (
            "@book{Doe_2020, year={2020}}",
            "@book{Doe_2020, year={2021}}",
        ),
        // Not a year, or already right.
        (
            "@article{Doe_2021, year={2021}}",
            "@article{Doe_2021, year={2021}}",
        ),
        (
            "@article{Doe_2020, year={in press}}",
            "@article{Doe_2020, year={in press}}",
        ),
        (
            "@article{Doe_2020, year={20201}}",
            "@article{Doe_2020, year={20201}}",
        ),
        (
            "@article{Doe_2020, title={The year 2020}}",
            "@article{Doe_2020, title={The year 2020}}",
        ),
        (
            "@article{Doe_2020, leapyear={2020}}",
            "@article{Doe_2020, leapyear={2020}}",
        ),
        ("", ""),
    ] {
        assert_eq!(corrected(entry), expected);
    }
}

#[tokio::test]
async fn asks_both_services_and_corrects_the_year() {
    let server = Server::start(|path| {
        if path.starts_with("/works/") {
            ok(RECORD)
        } else {
            ok(&format!("\n {ONLINE} \n"))
        }
    })
    .await;
    let entry = server.doi().look_up("10.1000/a(b)ế?#").await.unwrap();
    assert_eq!(entry, "@article{Doe_2021, title={T}, year={2021}}");
    let mut requests = server.requests();
    requests.sort();
    assert!(requests[0].starts_with("GET /doi/10.1000/a%28b%29%E1%BA%BF%3F%23 HTTP/1.1\r\n"));
    assert!(requests[1].starts_with("GET /works/10.1000/a%28b%29%E1%BA%BF%3F%23 HTTP/1.1\r\n"));
    assert!(requests[0].contains("accept: application/x-bibtex; charset=utf-8\r\n"));
    assert!(
        requests
            .iter()
            .all(|request| request.contains(&format!("user-agent: {USER_AGENT}\r\n")))
    );
}

#[tokio::test]
async fn an_odd_crossref_answer_changes_nothing() {
    let long = "x".repeat(1 << 20);
    let record = RECORD.replace("\"type\"", &format!("\"reference\":\"{long}\",\"type\""));
    assert!(with_record(&record).await.contains("2021"));
    let journal = r#"{"message":{"type":"journal-article","published-print":{"date-parts":[]},"journal-issue":{"published-print":{"date-parts":[[2022]]}}}}"#;
    assert!(with_record(journal).await.contains("2022"));
    let too_long = record.replace(&long, &"x".repeat(MAX_RECORD));
    for record in [
        &too_long,
        "",
        "{",
        "[]",
        r#"{"message":null}"#,
        &RECORD.replace("journal-article", "book"),
        &RECORD.replace("[[2021,3]]", "[[null]]"),
        &RECORD.replace("[[2021,3]]", "[[]]"),
        &RECORD.replace("[[2021,3]]", "[[\"2021\"]]"),
        &RECORD.replace("2021", "999"),
        &RECORD.replace("2021", "10000"),
    ] {
        assert_eq!(with_record(record).await, ONLINE);
    }
    let failing = Server::start(|path| {
        if path.starts_with("/works/") {
            answer("500 Error", "", RECORD)
        } else {
            ok(ONLINE)
        }
    })
    .await;
    assert_eq!(failing.doi().look_up("10.1000/x").await.unwrap(), ONLINE);
}

#[tokio::test]
async fn does_not_wait_long_for_crossref() {
    let server = Server::start(|path| {
        if path.starts_with("/works/") {
            String::new()
        } else {
            ok(ONLINE)
        }
    })
    .await;
    let mut doi = server.doi();
    doi.extra_wait = Duration::from_millis(50);
    let started = Instant::now();
    assert_eq!(doi.look_up("10.1000/x").await.unwrap(), ONLINE);
    assert!(started.elapsed() < Duration::from_secs(3));
}

#[tokio::test]
async fn explains_what_went_wrong() {
    let nothing = (404, "Không tìm thấy DOI 10.1000/x.".into());
    assert_eq!(refused(answer("404 Not Found", "", "")).await, nothing);
    let failed = (502, "doi.org trả về lỗi khi tra 10.1000/x.".to_owned());
    for status in ["429 Too Many Requests", "500 Error", "204 No Content"] {
        assert_eq!(refused(answer(status, "", "")).await, failed);
    }
    let empty = (502, "DOI 10.1000/x không có dữ liệu BibTeX.".to_owned());
    for body in ["", "<html>", "x@article{a}"] {
        assert_eq!(refused(ok(body)).await, empty);
    }
    let invalid = (502, "Dữ liệu DOI không hợp lệ.".to_owned());
    let largest = format!("@{}", "x".repeat(MAX_ENTRY - 1));
    assert_eq!(refused(ok(&format!("{largest}x"))).await, invalid);
    let cut_off = ok(ONLINE).replace("Length: 42", "Length: 99");
    assert_eq!(refused(cut_off).await, invalid);
    let server = Server::start(move |_| ok(&largest)).await;
    assert_eq!(
        server.doi().look_up("10.1000/x").await.unwrap().len(),
        MAX_ENTRY
    );

    let offline = Doi::new("http://127.0.0.1:1/", "http://127.0.0.1:1/", |_| false);
    let error = offline.look_up("10.1000/x").await.unwrap_err();
    assert_eq!(error, unreachable());
}

#[tokio::test]
async fn follows_redirects_only_to_resolvers() {
    let allowed = Server::start(|path| match path {
        "/doi/10.1000/x" => redirect("/1"),
        "/1" => redirect("/2"),
        "/2" => redirect("/3"),
        "/3" => redirect("/4"),
        _ => ok(ONLINE),
    })
    .await;
    assert_eq!(allowed.doi().look_up("10.1000/x").await.unwrap(), ONLINE);
    let endless = Server::start(|_| redirect("/again")).await;
    assert_eq!(
        endless.doi().look_up("10.1000/x").await.unwrap_err(),
        unreachable()
    );
    let asked = endless.requests();
    let asked = asked.iter().filter(|head| !head.contains("json")).count();
    assert_eq!(asked, MAX_REDIRECTS);

    let elsewhere = Server::start(|_| ok(ONLINE)).await;
    let port = elsewhere.address.rsplit_once(':').unwrap().1.to_owned();
    let answer = refused(redirect(&format!("http://localhost:{port}/"))).await;
    assert_eq!(answer.0, 502);
    assert!(elsewhere.requests().is_empty());
}

#[tokio::test]
async fn the_real_client_knows_the_resolvers() {
    // Checked through a redirect, without reaching any of them.
    let server = Server::start(|_| redirect("https://doi.org.evil.example/")).await;
    let mut doi = Doi {
        resolver: format!("{}/", server.address),
        crossref: format!("{}/", server.address),
        ..Doi::default()
    };
    assert_eq!(doi.look_up("10.1000/x").await.unwrap_err(), unreachable());
    let server = Server::start(|_| redirect("http://doi.org/x")).await;
    doi.resolver = format!("{}/", server.address);
    assert_eq!(doi.look_up("10.1000/x").await.unwrap_err(), unreachable());
}

#[tokio::test]
async fn a_dropped_lookup_ends_its_requests() {
    let server = Server::start(|_| String::new()).await;
    let doi = server.doi();
    let lookup = tokio::spawn(async move { doi.look_up("10.1000/x").await });
    while server.requests().len() < 2 {
        sleep(Duration::from_millis(5)).await;
    }
    let metrics = tokio::runtime::Handle::current();
    lookup.abort();
    assert!(lookup.await.unwrap_err().is_cancelled());
    // Only the server itself is left.
    timeout(Duration::from_secs(5), async {
        while metrics.metrics().num_alive_tasks() > 1 {
            sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
}
