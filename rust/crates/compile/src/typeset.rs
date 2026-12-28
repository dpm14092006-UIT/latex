//! Runs TeX over a work directory until the document is settled.

use std::io::ErrorKind;
use std::ops::Deref;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use hyper::StatusCode;
use regex::Regex;
use regex::bytes::Regex as BytesRegex;
use sha2::{Digest, Sha256};
use tokio::runtime::Handle;
use tokio_util::sync::CancellationToken;
use vietlatex_platform::directory;
use vietlatex_platform::process::Running;

use crate::diagnosis::{read_pdf, unresolved_citations};
use crate::error::ServiceError;
use crate::files::missing_files;
use crate::pdf_cache::Compiled;
use crate::seeds::{
    self, AuxiliaryFiles, Data, FileAsset, Seed, Seeds, extension, hash_field, read_auxiliary, walk,
};
use crate::tex::Tex;
use crate::warm::Warm;
use crate::{layout, positions};

/// Some packages never settle.
const MAX_PASSES: u32 = 4;
pub const PREFIX: &str = "viet-latex-";

/// Commands that need a second pass: references, citations, lists, and tables
/// that read their column widths back. This only spares a look at the first
/// pass, which finds the same commands inside packages and included files.
static NEEDS_MORE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\\(?:(?:ref|[a-zA-Z]*[a-gi-zA-Z]ref|[a-zA-Z]*cite[a-zA-Z]*|tableofcontents|listof[a-zA-Z]+|bibliography)(?-u:\b)|begin\s*\{\s*longtable\s*\})").unwrap()
});
/// "Rerun to get cross-references right" is left out: every `\label` causes
/// it, and a `\ref` that needs the pass is also reported as undefined.
static RERUN: LazyLock<BytesRegex> = LazyLock::new(|| {
    BytesRegex::new(r"(?-u)There were undefined references|Rerun LaTeX|Rerun to get (?:[^c]|c[^r])")
        .unwrap()
});

pub struct Outcome {
    pub compiled: Compiled,
    /// Where the lines are, if TeX recorded it.
    pub positions: Option<Vec<u8>>,
}

/// A folder of its own for one document, removed again whatever happens.
pub struct WorkDirectory(PathBuf);

impl WorkDirectory {
    pub fn new() -> std::io::Result<Self> {
        let mut builder = tempfile::Builder::new();
        builder.prefix(PREFIX);
        #[cfg(unix)]
        builder.permissions(std::os::unix::fs::PermissionsExt::from_mode(0o700));
        Ok(Self(builder.tempdir()?.keep()))
    }
}

impl Deref for WorkDirectory {
    type Target = Path;

    fn deref(&self) -> &Path {
        &self.0
    }
}

impl Drop for WorkDirectory {
    fn drop(&mut self) {
        let _ = directory::remove(&self.0);
    }
}

struct Run<'a> {
    tex: &'a Tex,
    cancel: &'a CancellationToken,
    runtime: Handle,
    warm: bool,
    /// An XeLaTeX that waits in the directory. It has to go first: Windows
    /// keeps the folder of a running process.
    ready: Option<Running>,
    directory: WorkDirectory,
    /// Of this attempt.
    passes: u32,
    /// Of all attempts.
    total: u32,
    /// Fingerprint of what the `.bbl` in the directory was made from.
    bibliography: String,
}

/// Blocks until the PDF is made, so it needs a thread that may. Returns the
/// number of passes too, also of a failure.
pub fn compile(
    tex: &Tex,
    warm: &Warm,
    cancel: &CancellationToken,
    seeds: &Seeds,
    latex: &str,
    files: &[FileAsset],
    fresh: bool,
) -> (u32, Result<Outcome, ServiceError>) {
    let (ready, directory) = match warm.take() {
        Some(idle) => (Some(idle.process), Ok(idle.directory)),
        None => (None, WorkDirectory::new()),
    };
    let Ok(directory) = directory else {
        return (0, Err(internal("Không tạo được thư mục biên dịch tạm.")));
    };
    let mut run = Run {
        tex,
        cancel,
        runtime: Handle::current(),
        warm: !warm.is_off(),
        ready,
        directory,
        passes: 0,
        total: 0,
        bibliography: String::new(),
    };
    let result = run.compile(seeds, latex, files, fresh);
    (run.total, result)
}

impl Run<'_> {
    fn compile(
        &mut self,
        seeds: &Seeds,
        latex: &str,
        files: &[FileAsset],
        fresh: bool,
    ) -> Result<Outcome, ServiceError> {
        write_inputs(&self.directory, latex, files)?;
        let key = seeds::key(latex, files);
        let seed = if fresh { None } else { seeds.get(&key) };
        let mut result = self.document(latex, seed.as_deref());
        // Files of an earlier version can break a valid document, for example
        // after another citation style. Only a clean run may report an error.
        if seed.is_some()
            && let Err(error) = &result
            && error.status == StatusCode::UNPROCESSABLE_ENTITY
        {
            seeds.forget(&key);
            self.reset()
                .map_err(|_| internal("Không dọn được thư mục biên dịch tạm."))?;
            write_inputs(&self.directory, latex, files)?;
            result = self.document(latex, None);
        }
        let log = result?;
        let pdf = read_pdf(&self.directory.join("document.pdf"))?;
        // A document that settles in one pass gains nothing from a seed.
        if (seed.is_some() || self.passes > 1)
            && let Ok(files) = read_auxiliary(&self.directory)
        {
            let bibliography = std::mem::take(&mut self.bibliography);
            seeds.put(
                key,
                Seed {
                    files,
                    bibliography,
                },
            );
        }
        Ok(Outcome {
            positions: positions::recorded(&self.directory),
            compiled: Compiled {
                pdf,
                layout: layout::warnings(&log, latex),
            },
        })
    }

    /// Empties the work directory.
    fn reset(&mut self) -> std::io::Result<()> {
        self.stop_ready();
        self.passes = 0;
        self.bibliography.clear();
        for entry in std::fs::read_dir(&*self.directory)? {
            directory::remove(&entry?.path())?;
        }
        Ok(())
    }

    /// Makes the PDF and returns the log of the last pass.
    fn document(&mut self, latex: &str, seed: Option<&Seed>) -> Result<Vec<u8>, ServiceError> {
        self.typeset(latex, seed)?;
        let log = std::fs::read(self.directory.join("document.log")).unwrap_or_default();
        unresolved_citations(&log).map_or(Ok(log), Err)
    }

    fn typeset(&mut self, latex: &str, seed: Option<&Seed>) -> Result<(), ServiceError> {
        let mut before = AuxiliaryFiles::new();
        if let Some(seed) = seed {
            seed.write(&self.directory)
                .map_err(|_| internal("Không ghi được tệp phụ trợ LaTeX tạm."))?;
            before.clone_from(&seed.files);
            self.bibliography.clone_from(&seed.bibliography);
        }
        // A seeded document is usually settled at once.
        let expects_more = seed.is_none() && NEEDS_MORE.is_match(latex);
        self.pass(expects_more)?;
        while self.passes < MAX_PASSES {
            self.make_bibliography()?;
            let after = read_auxiliary(&self.directory)
                .map_err(|_| internal("Không đọc được tệp phụ trợ LaTeX."))?;
            let first = seed.is_none() && self.passes == 1;
            if after == before || (first && !expects_more && !self.needs_another_pass(&after)) {
                break;
            }
            before = after;
            self.pass(self.passes + 1 < MAX_PASSES)?;
        }
        self.stop_ready();
        self.runtime
            .block_on(self.tex.convert(self.cancel, &self.directory))
    }

    /// `another` starts the process of the next pass along with this one.
    fn pass(&mut self, another: bool) -> Result<(), ServiceError> {
        self.passes += 1;
        self.total += 1;
        self.runtime.block_on(self.tex.typeset(
            self.cancel,
            &self.directory,
            &mut self.ready,
            another && self.warm,
        ))
    }

    fn stop_ready(&mut self) {
        if let Some(process) = self.ready.take() {
            self.runtime.block_on(process.stop());
        }
    }

    /// Whether a first pass left something only the next one can show: a table
    /// of contents, bookmarks, a bibliography, positions for TikZ or
    /// references.
    fn needs_another_pass(&self, files: &AuxiliaryFiles) -> bool {
        let shows_more = |(name, data): (&String, &Vec<u8>)| {
            if extension(name).eq_ignore_ascii_case("aux") {
                memchr::memmem::find(data, br"\pgfsyspdfmark").is_some()
            } else {
                !data.is_empty()
            }
        };
        files.iter().any(shows_more)
            || std::fs::read(self.directory.join("document.log"))
                .is_ok_and(|log| RERUN.is_match(&log))
    }

    /// Runs BibTeX or Biber if the pass asked for another bibliography than
    /// the one in the directory.
    fn make_bibliography(&mut self) -> Result<(), ServiceError> {
        let fingerprint = bibliography_fingerprint(&self.directory)
            .map_err(|_| internal("Không đọc được dữ liệu tài liệu tham khảo tạm."))?;
        let Some(fingerprint) = fingerprint.filter(|new| *new != self.bibliography) else {
            return Ok(());
        };
        self.runtime
            .block_on(self.tex.bibliography(self.cancel, &self.directory))?;
        self.bibliography = fingerprint;
        Ok(())
    }
}

fn internal(message: &str) -> ServiceError {
    ServiceError::new(StatusCode::INTERNAL_SERVER_ERROR, message)
}

fn write_inputs(directory: &Path, latex: &str, files: &[FileAsset]) -> Result<(), ServiceError> {
    std::fs::write(directory.join("document.tex"), latex)
        .map_err(|_| internal("Không ghi được tài liệu LaTeX tạm."))?;
    for file in files {
        let target = directory.join(&file.filename);
        if let Some(folder) = target.parent() {
            std::fs::create_dir_all(folder)
                .map_err(|_| internal("Không tạo được thư mục tài nguyên tạm."))?;
        }
        file.data.write(&target).map_err(|error| match &file.data {
            // A cleaner of temporary files was here since it was found.
            Data::Stored(file) if error.kind() == ErrorKind::NotFound => {
                missing_files(vec![file.hash.clone()])
            }
            _ => internal("Không ghi được tài nguyên tạm."),
        })?;
    }
    Ok(())
}

/// Covers all that BibTeX or Biber reads: Biber's control file or the citation
/// lines of the `.aux` files, and every `.bib` and `.bst` file. A document
/// without a bibliography has none.
pub fn bibliography_fingerprint(directory: &Path) -> std::io::Result<Option<String>> {
    let mut hash = Sha256::new();
    let mut requested = false;
    walk(directory, &mut |name, path| {
        let kind = extension(&name).to_ascii_lowercase();
        if !matches!(kind.as_str(), "bcf" | "bib" | "bst" | "aux") {
            return Ok(());
        }
        let data = std::fs::read(path)?;
        if kind != "aux" {
            requested |= kind == "bcf";
            hash_field(&mut hash, name.as_bytes());
            hash_field(&mut hash, &data);
            return Ok(());
        }
        for line in data.split_inclusive(|byte| *byte == b'\n') {
            let bibliography = line.starts_with(br"\bibdata{");
            requested |= bibliography;
            let read = [&br"\citation{"[..], br"\bibstyle{", br"\@input{"];
            if bibliography || read.iter().any(|start| line.starts_with(start)) {
                hash_field(&mut hash, line);
            }
        }
        Ok(())
    })?;
    let digest = hash.finalize();
    Ok(requested.then(|| digest.iter().map(|byte| format!("{byte:02x}")).collect()))
}
