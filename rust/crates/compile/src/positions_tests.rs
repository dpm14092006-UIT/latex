use std::io::Write as _;

use flate2::Compression;
use flate2::write::GzEncoder;

use super::*;

const SAMPLE: &str = r"SyncTeX Version:1
Input:1:C:\work\document.tex
Input:2:/usr/share/article.cls
Output:xdv
Magnification:1000
Unit:1
X Offset:4736286
Y Offset:4736286
Content:
!100
{1
[1,40:0,6578176:0,0,0
(1,12:0,6578176:0,0,0
x1,10:0,6578176
g1,10:0,=
x2,99:0,100
x1,11:0,7364608
)
]
}1
{2
x1,20:0,0
x1,10:0,0
}2
";
/// One PDF point in scaled points, rounded.
const POINT: i64 = 65_782;

fn read(text: &str) -> Vec<(u32, i64, f64)> {
    parse(text.as_bytes(), "document.tex")
        .into_iter()
        .map(|position| (position.line, position.page, position.y))
        .collect()
}

/// One page with a glue record for each line and height in points.
fn page(records: &[(u32, i64)]) -> String {
    let mut text = "Input:1:document.tex\n{1\n".to_string();
    for (line, y) in records {
        text += &format!("g1,{line}:0,{}\n", y * POINT);
    }
    text + "}1\n"
}

fn compress(text: &[u8]) -> Vec<u8> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::fast());
    encoder.write_all(text).unwrap();
    encoder.finish().unwrap()
}

#[test]
fn keeps_the_first_place_of_each_line() {
    let want = [
        (10, 1, 172.0),
        (11, 1, 184.0),
        (12, 1, 172.0),
        (20, 2, 72.0),
        (40, 1, 172.0),
    ];
    assert_eq!(read(SAMPLE), want);
    assert_eq!(read(&SAMPLE.replace('\n', "\r\n")), want);
    // Without the last newline the page still counts, cut off it does not.
    assert_eq!(read(SAMPLE.trim_end()), want);
    assert_eq!(read(&SAMPLE[..SAMPLE.len() - 4]).len(), 4);
}

#[test]
fn the_highest_place_on_the_first_page_wins_and_glue_beats_boxes() {
    let first = "Input:1:document.tex\n{1\n(1,5:0,10\nx1,5:0,300\nx1,5:0,200\n}\n";
    let place = |text: &str| parse(text.as_bytes(), "document.tex")[0];
    let same = place(&format!("{first}{{2\nx1,5:0,100\n}}\n"));
    assert_eq!((same.page, same.y), (1, place(first).y));
    // A box on the first page gives way to text on a later one.
    let later = place("Input:1:document.tex\n{1\n[1,5:0,0\n}\n{2\n$1,5:0,0\n}\n");
    assert_eq!(later.page, 2);
}

#[test]
fn running_heads_and_page_numbers_are_not_text() {
    let text = page(&[(9, 0), (5, 50), (6, 66), (9, 82), (8, 130)])
        + &format!(
            "{{2\ng1,8:0,{}\ng1,8:0,{}\ng1,8:0,{}\n}}2\n",
            50 * POINT,
            66 * POINT,
            82 * POINT
        );
    assert_eq!(
        read(&text),
        [(5, 1, 122.0), (6, 1, 138.0), (8, 2, 122.0), (9, 1, 154.0)]
    );
}

#[test]
fn furniture_needs_a_gap_and_three_lines() {
    // Line 9 is at the top and in the text; the top only counts when nothing
    // marks it as a running head.
    let top_of_nine = |records: &[(u32, i64)]| {
        let places = read(&page(records));
        places.iter().find(|place| place.0 == 9).unwrap().2
    };
    assert_eq!(top_of_nine(&[(9, 0), (9, 50), (8, 60)]), 122.0);
    assert_eq!(top_of_nine(&[(9, 0), (9, 20), (8, 90)]), 72.0);
    assert_eq!(top_of_nine(&[(9, 0), (9, 50)]), 72.0);
    assert_eq!(top_of_nine(&[(9, 0), (9, 50), (8, 50)]), 72.0);
    assert_eq!(read(&page(&[(9, 0)])), [(9, 1, 72.0)]);
    // The gap itself, in units of its own.
    let at = |gap: i64, unit: &str| {
        let text = format!(
            "Input:1:document.tex\nUnit:{unit}\n{{1\nx1,9:0,0\nx1,9:0,{gap}\nx1,8:0,{}\n}}\n",
            gap + 1
        );
        read(&text).iter().find(|place| place.0 == 9).unwrap().2 > 72.0
    };
    assert!(at(1_578_763, "1") && !at(1_578_762, "1"));
    assert!(at(789_382, "2") && !at(789_381, "2"));
}

#[test]
fn reads_only_records_of_the_source() {
    for text in [
        "",
        "{1\nx1,1:0,5\n}\n",
        "Input:3:other.tex\n{1\nx3,1:0,5\n}\n",
        "Input:3:document.tex.bak\n{1\nx3,1:0,5\n}\n",
        "Input:x:document.tex\n{1\nx3,1:0,5\n}\n",
        "Input::document.tex\n{1\nx,1:0,5\n}\n",
        "Input:3:document.tex\nx3,1:0,5\n}\n",
        "Input:3:document.tex\n{x\nx3,1:0,5\n}\n",
        "Input:3:document.tex\n{1\nx3,1:0,5\n",
    ] {
        assert!(read(text).is_empty(), "{text:?}");
    }
    // The first of two inputs counts, whatever its separators.
    let text = "Input:3:/tmp\\a/document.tex\nInput:4:document.tex\n{1\nx3,1:0,0\nx4,2:0,0\n}\n";
    assert_eq!(read(text), [(1, 1, 72.0)]);
}

#[test]
fn damaged_records_are_skipped() {
    for record in [
        "x",
        "x1",
        "x1,",
        "x1,7",
        "x1,7:",
        "x1,7:0",
        "x1,7:0,",
        "x1,7:0,-",
        "x1,7:-,5",
        "x1,7,:0,5",
        "x1,-7:0,5",
        "x1,0:0,5",
        "x1,99999999999999999999:0,5",
        "x1,7:0,99999999999999999999",
        "y1,7:0,5",
        " x1,7:0,5",
        "\u{fffd}1,7:0,5",
    ] {
        let text = format!("Input:1:document.tex\n{{1\n{record}\nx1,8:0,0\n}}\n");
        assert_eq!(read(&text), [(8, 1, 72.0)], "{record:?}");
    }
    for record in [
        "x1,7:0,0",
        "x1,7,3:0,0:1,2",
        "k1,7,-1:-5,0 ",
        "v1,7:0,=x",
        "$1,007:0,-0",
    ] {
        let text = format!("Input:1:document.tex\n{{1\n{record}\n}}\n");
        assert_eq!(read(&text), [(7, 1, 72.0)], "{record:?}");
    }
}

#[test]
fn units_and_offsets_that_make_no_sense_are_ignored() {
    for (settings, y) in [
        ("Unit:0\nUnit:-1\nUnit:x\nUnit:\nUnit:NaN\nUnit:inf", 172.0),
        ("Unit:0.5", 122.0),
        ("Y Offset:0", 100.0),
        ("Y Offset:-4736286\nY Offset:x\nY Offset:1e999", 28.0),
    ] {
        let text = format!("Input:1:document.tex\n{settings}\n{{1\nx1,7:0,6578176\nx1,7:0,=\n}}\n");
        assert_eq!(read(&text), [(7, 1, y)], "{settings}");
    }
    // A place that is no number is left out, and the others stay.
    let text = "Input:1:document.tex\nUnit:1e300\n{1\nx1,7:0,9000000000000000000\nx1,8:0,0\n}\n";
    assert_eq!(read(text), [(8, 1, 72.0)]);
}

#[test]
fn stops_at_its_limits() {
    let mut text = "Input:1:document.tex\n{1\n".to_string();
    for line in 1..=MAX_POSITIONS + 5 {
        text += &format!("x1,{line}:0,5\n");
    }
    // Known lines still move up once no new ones fit.
    let places = read(&(text + "x1,1:0,-65536\n}\n"));
    assert_eq!(places.len(), MAX_POSITIONS);
    assert_eq!((places[0].0, places[0].2), (1, 71.0));
    assert_eq!(places.last().unwrap().0 as usize, MAX_POSITIONS);

    let mut text = "Input:1:document.tex\n{1\n".to_string();
    text += &"x1,1:0,0\n".repeat(MAX_RECORDS_PER_PAGE);
    assert_eq!(read(&(text + "x1,2:0,0\n}\n")), [(1, 1, 72.0)]);

    // The longest line that is read, and one byte more.
    for (length, lines) in [(MAX_LINE_BYTES as usize - 1, 2), (1 << 20, 0)] {
        let long = "z".repeat(length);
        let text = format!("Input:1:document.tex\n{{1\nx1,1:0,0\n{long}\nx1,2:0,0\n}}\n");
        assert_eq!(read(&text).len(), lines, "{length}");
    }
}

/// Repeats one piece of text, and counts the bytes taken.
struct Endless(u64);

impl Read for Endless {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        const PIECE: &[u8] = b"!123456\n";
        for (index, byte) in buffer.iter_mut().enumerate() {
            *byte = PIECE[(self.0 as usize + index) % PIECE.len()];
        }
        self.0 += buffer.len() as u64;
        Ok(buffer.len())
    }
}

#[test]
fn an_endless_file_ends_at_128_mebibytes() {
    let mut endless = Endless(0);
    assert!(parse(&mut endless, "document.tex").is_empty());
    assert_eq!(endless.0, MAX_SYNCTEX_BYTES);
}

#[test]
fn compressed_data_becomes_json() {
    let json = |data: &[u8]| to_json(data).map(|json| String::from_utf8(json.to_vec()).unwrap());
    let whole = compress(SAMPLE.as_bytes());
    let want = r#"{"lines":[[10,1,172],[11,1,184],[12,1,172],[20,2,72],[40,1,172]]}"#;
    assert_eq!(json(&whole).unwrap(), want);
    let fraction = "Input:1:document.tex\n{1\nx1,7:0,40000\nx1,8:0,-9999999\n}\n";
    assert_eq!(
        json(&compress(fraction.as_bytes())).unwrap(),
        r#"{"lines":[[7,1,72.6],[8,1,-80]]}"#
    );
    // Two members in a row, and rubbish after the end.
    let (first, second) = SAMPLE.split_at(150);
    let joined = [compress(first.as_bytes()), compress(second.as_bytes())].concat();
    assert_eq!(json(&joined).unwrap(), want);
    assert_eq!(json(&[&whole[..], b"rubbish"].concat()).unwrap(), want);
    for data in [&b""[..], b"not gzip", &whole[..10], &compress(b"")] {
        assert_eq!(json(data), None);
    }
    // Damage anywhere may lose positions but must not end the backend.
    for index in 0..whole.len() {
        let mut damaged = whole.clone();
        damaged[index] ^= 0x55;
        let _ = json(&damaged);
        let _ = json(&whole[..index]);
    }
}

#[test]
fn a_line_that_breaks_off_is_not_believed() {
    // Half of "Unit:0.55", which would move every line of the page before it.
    let whole = compress(format!("{SAMPLE}Unit:0.5").as_bytes());
    // Without the checksum that ends it, the data counts as cut off.
    let cut = MultiGzDecoder::new(&whole[..whole.len() - 8]);
    let places = parse(cut, "document.tex");
    assert_eq!(places[0].y, read(SAMPLE)[0].2);
}

#[test]
fn finds_the_recorded_file() {
    let folder = tempfile::tempdir().unwrap();
    assert_eq!(recorded(folder.path()), None);
    let path = folder.path().join("document.synctex.gz");
    std::fs::create_dir(&path).unwrap();
    assert_eq!(recorded(folder.path()), None);
    std::fs::remove_dir(&path).unwrap();
    std::fs::write(&path, "data").unwrap();
    assert_eq!(recorded(folder.path()).unwrap(), b"data");
    let file = std::fs::File::create(&path).unwrap();
    file.set_len(MAX_BYTES as u64).unwrap();
    assert_eq!(recorded(folder.path()).unwrap().len(), MAX_BYTES);
    file.set_len(MAX_BYTES as u64 + 1).unwrap();
    assert_eq!(recorded(folder.path()), None);
}

#[test]
fn a_digest_is_the_usual_sha256() {
    assert_eq!(
        digest(b"abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
}

#[test]
fn keeps_32_pdfs_and_32_mebibytes() {
    let store = Positions::default();
    store.put("empty".into(), Vec::new());
    assert_eq!(store.stats(), (0, 0));
    for index in 0..=MAX_ENTRIES {
        store.put(index.to_string(), compress(SAMPLE.as_bytes()));
    }
    assert_eq!(store.stats().0, MAX_ENTRIES);
    assert_eq!(store.get("0"), None);
    assert!(store.get("1").is_some());
    store.put("large".into(), vec![0; MAX_BYTES]);
    assert_eq!(store.stats(), (1, MAX_BYTES));
    // Damaged data reads as no positions, each time.
    assert_eq!((store.get("large"), store.get("large")), (None, None));
}

#[test]
fn requests_at_once_read_the_file_once() {
    let store = Positions::default();
    let mut text = "Input:1:document.tex\n{1\n".to_string();
    for line in 1..=50_000 {
        text += &format!("x1,{line}:0,{line}\n");
    }
    store.put("pdf".into(), compress((text + "}\n").as_bytes()));
    let answers: Vec<_> = std::thread::scope(|scope| {
        let threads: Vec<_> = (0..8)
            .map(|index| {
                let store = &store;
                scope.spawn(move || {
                    let answer = store.get("pdf");
                    // Dropped from the store while others still read it.
                    store.put(format!("other {index}"), vec![0; MAX_BYTES]);
                    answer
                })
            })
            .collect();
        threads
            .into_iter()
            .filter_map(|thread| thread.join().unwrap())
            .collect()
    });
    let address = answers.first().map(|answer| answer.as_ptr());
    assert!(
        answers
            .iter()
            .all(|answer| Some(answer.as_ptr()) == address)
    );
    assert!(!answers.is_empty());
}
