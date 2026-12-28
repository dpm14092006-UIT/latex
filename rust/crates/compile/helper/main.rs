//! Stands in for XeLaTeX, BibTeX, Biber, xdvipdfmx and Docker, depending on
//! the name it is started by. Lines `%fake <name> <value>` in `document.tex`
//! say how to behave.

use std::fs;
use std::io::Write;
use std::path::Path;
use std::process::exit;
use std::time::Duration;

fn main() {
    let arguments: Vec<String> = std::env::args().collect();
    let program = Path::new(&arguments[0]).file_stem().unwrap();
    let program = program.to_str().unwrap().to_owned();
    if arguments[1..] == ["--version"] {
        print!("\n  FakeTeX 1.0\r\nsecond line\n");
        return;
    }
    if program == "pandoc" {
        return pandoc(&arguments[1..]);
    }
    if program == "docker" {
        return docker(&arguments[1..]);
    }
    // Without a file name XeLaTeX asks for one.
    let warm = program == "xelatex" && arguments.last().unwrap().starts_with('-');
    if warm {
        // Notes who waits where, for tests that made this folder.
        let notes = std::env::current_exe().unwrap().with_file_name("warm");
        if notes.is_dir() {
            let folder = std::env::current_dir().unwrap();
            let note = notes.join(std::process::id().to_string());
            fs::write(note, folder.to_str().unwrap()).unwrap();
        }
        if notes.join("die").exists() {
            return;
        }
        let mut name = String::new();
        std::io::stdin().read_line(&mut name).unwrap();
        if name != "document.tex\n" {
            exit(1);
        }
    }
    let source = fs::read_to_string("document.tex").unwrap();
    let say = |name: &str| {
        let start = format!("%fake {name} ");
        source.lines().find_map(|line| line.strip_prefix(&start))
    };
    if let Some(path) = say("runs") {
        let mut file = fs::File::options()
            .create(true)
            .append(true)
            .open(path)
            .unwrap();
        let folder = std::env::current_dir().unwrap();
        let output = std::env::var("openout_any").unwrap_or_default();
        let line = format!(
            "{program}{}|{}|{output}|{}\n",
            if warm { "*" } else { "" },
            folder.display(),
            arguments[1..].join(" ")
        );
        file.write_all(line.as_bytes()).unwrap();
    }
    if let Some(path) = say(&format!("wait-{program}")) {
        fs::write(format!("{path}.started"), "").unwrap();
        while !Path::new(path).exists() {
            std::thread::sleep(Duration::from_millis(5));
        }
    }
    if let Some(text) = say(&format!("fail-{program}")) {
        print!("{}", text.replace("\\n", "\n"));
        exit(1);
    }
    match program.as_str() {
        "xelatex" => xelatex(&source, say),
        "bibtex" | "biber" => fs::write("document.bbl", &program).unwrap(),
        "xdvipdfmx" => {
            let pages = fs::read_to_string("document.xdv").unwrap();
            let pdf = say("pdf").map_or(format!("%PDF-{pages}"), ToOwned::to_owned);
            fs::write("document.pdf", pdf).unwrap();
        }
        _ => exit(9),
    }
}

/// The pass number is all that is typeset; it is read back from the `.aux`.
fn xelatex<'a>(source: &str, say: impl Fn(&str) -> Option<&'a str>) {
    let earlier = fs::read_to_string("document.aux").unwrap_or_default();
    let earlier = earlier.lines().next().unwrap_or_default();
    if say("refuse").is_some_and(|number| number == earlier) {
        print!("! Stale {earlier}");
        exit(1);
    }
    let settled = say("settle").map_or(1, |number| number.parse().unwrap());
    let number = earlier.parse().unwrap_or(0) + 1;
    let number: u32 = if settled == 0 {
        number
    } else {
        number.min(settled)
    };
    let cited = say("cite").map_or(String::new(), |key| {
        format!("\\citation{{{key}}}\n\\bibdata{{a}}\n")
    });
    fs::write("document.aux", format!("{number}\n{cited}")).unwrap();
    if let Some(control) = say("bcf") {
        fs::write("document.bcf", control).unwrap();
    }
    fs::write("document.log", say("log").unwrap_or("done")).unwrap();
    fs::write("document.xdv", format!("{number} {}", source.len())).unwrap();
    if say("positions").is_some() {
        fs::write("document.synctex.gz", "x").unwrap();
    }
}

/// Runs the program as the container would, in the mounted folder.
/// Answers with the files next to the program: `answer`, a folder `media` and
/// `document.docx`. Leaves its arguments and files there in `asked`.
fn pandoc(arguments: &[String]) {
    let home = std::env::current_exe().unwrap();
    let home = home.parent().unwrap();
    let asked = home.join("asked");
    let _ = fs::remove_dir_all(&asked);
    fs::create_dir(&asked).unwrap();
    for file in fs::read_dir(".").unwrap() {
        let file = file.unwrap();
        fs::copy(file.path(), asked.join(file.file_name())).unwrap();
    }
    fs::write(asked.join("arguments"), arguments.join("\n")).unwrap();
    while home.join("wait").exists() {
        std::thread::sleep(Duration::from_millis(5));
    }
    if let Ok(error) = fs::read_to_string(home.join("error")) {
        eprint!("{error}");
        exit(1);
    }
    if let Ok(files) = fs::read_dir(home.join("media")) {
        fs::create_dir("media").unwrap();
        for file in files {
            let file = file.unwrap();
            fs::copy(file.path(), Path::new("media").join(file.file_name())).unwrap();
        }
    }
    if arguments.last().is_some_and(|last| last == "output.docx") {
        let _ = fs::copy(home.join("document.docx"), "output.docx");
    }
    let answer = fs::read(home.join("answer")).unwrap_or_default();
    std::io::stdout().write_all(&answer).unwrap();
}

fn docker(arguments: &[String]) {
    let log = std::env::current_exe()
        .unwrap()
        .with_file_name("docker.log");
    let mut file = fs::File::options()
        .create(true)
        .append(true)
        .open(log)
        .unwrap();
    file.write_all(format!("{}\n", arguments.join(" ")).as_bytes())
        .unwrap();
    if arguments[0] != "run" {
        exit(i32::from(
            arguments.iter().any(|argument| argument == "missing:1"),
        ));
    }
    let mount = arguments
        .iter()
        .position(|argument| argument == "--mount")
        .unwrap();
    let folder = arguments[mount + 1]
        .strip_prefix("type=bind,source=")
        .unwrap();
    let folder = folder.strip_suffix(",target=/work").unwrap();
    // After the mount: --workdir /work <image> <program>
    let program = format!("{}{}", arguments[mount + 5], std::env::consts::EXE_SUFFIX);
    let program = std::env::current_exe().unwrap().with_file_name(program);
    let status = std::process::Command::new(program)
        .args(&arguments[mount + 6..])
        .current_dir(folder)
        .status()
        .unwrap();
    exit(status.code().unwrap());
}
