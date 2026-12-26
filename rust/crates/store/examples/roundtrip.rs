//! Puts a real data folder through the store and compares what comes back.
//! Only reads the folder; the database goes to a temporary one. Prints counts
//! and times, never content.
//!   cargo run --release --example roundtrip -- <data folder> [database to keep]

use std::io::{self, BufRead, BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Instant;
use std::{env, fs};

use vietlatex_store::{Store, StoreError};

/// Checks bytes against the original file as they come.
struct Compare {
    original: BufReader<fs::File>,
    equal: bool,
}

impl Write for Compare {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let mut expected = vec![0; bytes.len()];
        self.equal &= self.original.read_exact(&mut expected).is_ok() && expected == bytes;
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn main() -> Result<(), StoreError> {
    let folder = PathBuf::from(env::args().nth(1).expect("the data folder"));
    let temporary = tempfile::tempdir()?;
    let kept = env::args().nth(2).map(PathBuf::from);
    let path = kept.unwrap_or_else(|| temporary.path().join("studio.db"));
    let mut store = Store::open(&path)?;

    let main = folder.join("workspace-v1.json");
    let clock = Instant::now();
    let workspace = store.import_workspace(BufReader::new(fs::File::open(&main)?), 0)?;
    println!(
        "workspace {} bytes, {workspace:?}, {:.0?}",
        fs::metadata(&main)?.len(),
        clock.elapsed()
    );

    let mut names: Vec<String> = fs::read_dir(folder.join("backups"))?
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .filter(|name| {
            name.starts_with("snapshot-")
                && Path::new(name).extension().is_some_and(|it| it == "json")
        })
        .collect();
    names.sort();
    let (mut bytes, mut different) = (0, 0);
    let clock = Instant::now();
    for (index, name) in names.iter().enumerate() {
        let file = fs::File::open(folder.join("backups").join(name))?;
        bytes += file.metadata()?.len();
        store.import_snapshot(name, index as i64, false, "", BufReader::new(file))?;
    }
    println!(
        "{} backups, {bytes} bytes, {:.0?}",
        names.len(),
        clock.elapsed()
    );
    let clock = Instant::now();
    for name in &names {
        let original = BufReader::new(fs::File::open(folder.join("backups").join(name))?);
        let mut output = BufWriter::new(Compare {
            original,
            equal: true,
        });
        store.export_snapshot(name, &mut output)?;
        output.flush()?;
        let compare = output.get_mut();
        different += usize::from(!compare.equal || !compare.original.fill_buf()?.is_empty());
    }
    println!("{different} different, {:.0?}", clock.elapsed());
    store.check()?;
    let clock = Instant::now();
    let versions: usize = store
        .documents()?
        .iter()
        .map(|row| store.history(&row.id).map(|list| list.len()))
        .sum::<Result<_, _>>()?;
    println!(
        "{versions} versions of live documents, listed in {:.2?}",
        clock.elapsed()
    );
    store.close()?;
    println!("database {} bytes", fs::metadata(&path)?.len());
    Ok(())
}
