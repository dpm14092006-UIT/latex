use super::*;
use crate::test_server::{Server, answer, ok, stuck};

fn library(items: Vec<Value>) -> impl Fn(&str) -> Vec<u8> + Send + Sync {
    move |path| {
        let url = Url::parse(&format!("http://x{path}")).unwrap();
        if path.contains("/collections?") {
            return ok(json!([
                {"key": "COLLECT1", "data": {"key": "COLLECT1", "name": "Luận văn", "parentCollection": false}},
                {"key": "COLLECT2", "name": "Con", "parentCollection": "COLLECT1"},
                {"key": "bad", "name": "x"}, {"key": "COLLECT3"}, null, 5,
            ]));
        }
        if path.contains("/tags?") {
            let long = "x".repeat(MAX_TEXT + 1);
            return ok(
                json!([{"tag": "b"}, {"data": {"tag": "a"}}, {"tag": "b"}, {"tag": " "}, {"tag": long}, {}]),
            );
        }
        let number = |name: &str| -> usize {
            let value = url.query_pairs().find(|pair| pair.0 == name);
            value.unwrap().1.parse().unwrap()
        };
        let from = number("start").min(items.len());
        let to = (from + number("limit")).min(items.len());
        let total = format!("Total-Results: {}\r\n", items.len());
        let body = json!(items[from..to]).to_string();
        answer("200 OK", &total, body.as_bytes())
    }
}

fn numbered(count: usize) -> Vec<Value> {
    (0..count)
        .map(|index| json!({"title": format!("Item {index}"), "DOI": format!("10.7/item.{index}"), "note": "private"}))
        .collect()
}

fn by(field: Field, query: &str) -> Search {
    Search {
        query: query.into(),
        field,
        ..Search::default()
    }
}

#[tokio::test]
async fn searches_by_title_and_gives_facets() {
    let server = Server::start(library(numbered(40))).await;
    let zotero = Zotero::at(&server.address);
    let mut search = by(Field::TitleCreator, " Turing & q=x#é ");
    search.tag = "Đọc sau".into();
    search.collection = "ABCD1234".into();
    let found = zotero.search(&search).await.unwrap();
    assert_eq!(found.items.len(), PAGE);
    assert_eq!(
        found.items[0],
        json!({"title": "Item 0", "DOI": "10.7/item.0"})
    );
    assert_eq!((found.previous, found.next), (None, Some(15)));
    assert_eq!(found.tags, ["b", "a"]);
    assert_eq!(
        found.collections,
        [
            json!({"key": "COLLECT1", "name": "Luận văn", "parentCollection": ""}),
            json!({"key": "COLLECT2", "name": "Con", "parentCollection": "COLLECT1"}),
        ]
    );
    let path = server.paths().pop().unwrap();
    assert!(path.starts_with("/api/users/0/collections/ABCD1234/items/top?"));
    let url = Url::parse(&format!("http://x{path}")).unwrap();
    let pairs: Vec<_> = url.query_pairs().collect();
    for (name, value) in [
        ("q", "Turing & q=x#é"),
        ("tag", "Đọc sau"),
        ("qmode", "titleCreatorYear"),
        ("limit", "16"),
    ] {
        assert!(pairs.contains(&(name.into(), value.into())), "{name}");
    }
    let head = &server.requests.lock().unwrap()[0].0.to_lowercase();
    assert!(head.contains("zotero-api-version: 3"));

    for (start, count, previous, next) in [
        (10, 15, Some(0), Some(25)),
        (25, 15, Some(10), None),
        (30, 10, Some(15), None),
        (90, 0, Some(75), None),
    ] {
        let search = Search {
            start,
            ..Search::default()
        };
        let found = zotero.search(&search).await.unwrap();
        assert_eq!(
            (found.items.len(), found.previous, found.next),
            (count, previous, next),
            "{start}"
        );
    }
    // The facets were asked for once.
    assert_eq!(server.paths().len(), 2 + 5);
}

#[tokio::test]
async fn finds_identifiers_in_the_whole_library() {
    let mut items = numbered(250);
    items[40]["title"] = json!(" ");
    items[249]["ISBN"] = json!(["1", "978-1-2345-6789-x"]);
    let server = Server::start(library(items)).await;
    let zotero = Zotero::at(&server.address);
    let titles = |found: Found| -> Vec<String> {
        found
            .items
            .iter()
            .map(|item| item["title"].as_str().unwrap().into())
            .collect()
    };
    for query in [
        "https://doi.org/10.7/ITEM.180",
        "http://dx.doi.org/10.7/item.180 .",
        "DOI : 10.7/item.180;",
    ] {
        let found = zotero.search(&by(Field::Doi, query)).await.unwrap();
        assert_eq!(titles(found), ["Item 180"], "{query}");
    }
    let found = zotero
        .search(&by(Field::Isbn, "ISBN: 9781 23456789X"))
        .await
        .unwrap();
    assert_eq!(titles(found), ["Item 249"]);

    let before = server.paths().len();
    let mut search = by(Field::Doi, "10.7/item.1");
    let first = zotero.search(&search).await.unwrap();
    assert_eq!((first.items.len(), first.next), (15, Some(15)));
    search.start = 105;
    let last = zotero.search(&search).await.unwrap();
    assert_eq!(
        (last.items.len(), last.previous, last.next),
        (6, Some(90), None)
    );
    // Three pages of the library, read once for both.
    assert_eq!(server.paths().len(), before + 3);
}

#[tokio::test]
async fn keeps_a_few_searches_for_a_while() {
    let server = Server::start(library(numbered(1))).await;
    let zotero = Zotero::at(&server.address);
    let look = async |number: usize| {
        let before = server.paths().len();
        let query = format!("10.7/{number}");
        zotero.search(&by(Field::Doi, &query)).await.unwrap();
        server.paths().len() - before
    };
    assert_eq!(look(0).await, 3);
    for number in 1..KEPT_SEARCHES {
        assert_eq!(look(number).await, 1);
    }
    assert_eq!(look(0).await, 0);
    assert_eq!(look(KEPT_SEARCHES).await, 1);
    assert_eq!(look(1).await, 0);
    assert_eq!(look(0).await, 1);
    let past = Instant::now().checked_sub(KEEP).unwrap();
    zotero
        .searches
        .lock()
        .unwrap()
        .iter_mut()
        .for_each(|kept| kept.1 = past);
    zotero.facets.lock().unwrap().as_mut().unwrap().0 = past;
    assert_eq!(look(0).await, 3);
    assert_eq!(zotero.searches.lock().unwrap().len(), KEPT_SEARCHES);
}

#[tokio::test]
async fn refuses_a_library_that_is_too_large() {
    for (count, is_ok) in [(MAX_SCAN_ITEMS, true), (MAX_SCAN_ITEMS + 1, false)] {
        let server = Server::start(library(vec![json!({"title": "a"}); count])).await;
        let found = Zotero::at(&server.address)
            .search(&by(Field::Doi, "10.7/x"))
            .await;
        assert_eq!(found.is_ok(), is_ok, "{count}");
    }
}

#[tokio::test]
async fn checks_the_search_first() {
    let zotero = Zotero::at("http://127.0.0.1:1");
    let long = "é".repeat(MAX_TEXT + 1);
    let base = Search::default;
    for search in [
        Search {
            query: long.clone(),
            ..base()
        },
        Search {
            tag: long,
            ..base()
        },
        Search {
            start: MAX_START + 1,
            ..base()
        },
        Search {
            collection: "../items".into(),
            ..base()
        },
        Search {
            collection: "abcd1234".into(),
            ..base()
        },
    ] {
        let error = zotero.search(&search).await.unwrap_err();
        assert_eq!(error, "Thông tin tìm kiếm Zotero không hợp lệ.");
    }
    for (field, query, message) in [
        (Field::Doi, " ", "Nhập DOI hoặc ISBN cần tìm."),
        (Field::Doi, "doi:", "Nhập DOI hợp lệ cần tìm."),
        (Field::Isbn, "ISBN", "Nhập ISBN hợp lệ cần tìm."),
    ] {
        assert_eq!(zotero.search(&by(field, query)).await.unwrap_err(), message);
    }
    assert_eq!(zotero.search(&base()).await, Err(unreachable()));
}

#[tokio::test]
async fn explains_failures() {
    let other = Server::start(|_| ok("[]")).await;
    let redirect = answer(
        "302 Found",
        &format!("Location: {}\r\n", other.address),
        b"",
    );
    let cut = b"HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\n[".to_vec();
    for (reply, message) in [
        (answer("403 Forbidden", "", b""), "Advanced và cho phép"),
        (answer("500 Error", "", b""), "lỗi HTTP 500"),
        (redirect, "Không kết nối được Zotero"),
        (cut, "Không kết nối được Zotero"),
        (b"nonsense\r\n\r\n".to_vec(), "Không kết nối được Zotero"),
        (ok("{"), "không trả về JSON"),
        (ok("{}"), "Không đọc được kết quả"),
        (ok(" ".repeat(MAX_RESPONSE + 1)), "quá lớn"),
    ] {
        let server = Server::start(move |_| reply.clone()).await;
        let error = Zotero::at(&server.address).search(&Search::default()).await;
        let error = error.unwrap_err();
        assert!(error.contains(message), "{error}");
    }
    assert!(other.paths().is_empty());
}

#[tokio::test]
async fn gives_up_when_zotero_is_silent() {
    let server = Server::start(|_| stuck("HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\n")).await;
    let mut zotero = Zotero::at(&server.address);
    zotero.client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_millis(200))
        .build()
        .unwrap();
    let error = zotero.search(&Search::default()).await.unwrap_err();
    assert_eq!(error, "Zotero không phản hồi kịp. Vui lòng thử lại.");
}
