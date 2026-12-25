//! Finds Pandoc, which converts Word and Markdown documents.

use std::path::{Path, PathBuf};

use serde_json::{Value, json};
use vietlatex_platform::find;
use vietlatex_platform::process::{self, OUTPUT_LIMIT};

use crate::tex::{TIME_LIMIT, Variables, first_line};

const SETUP: &str = if cfg!(windows) {
    "npm run setup:pandoc:win"
} else {
    "npm run setup:pandoc"
};

pub struct Pandoc {
    variables: Variables,
}

impl Pandoc {
    pub fn new(variables: Variables) -> Self {
        Self { variables }
    }

    pub fn find(&self) -> Option<PathBuf> {
        let folder = |name| (self.variables)(name).filter(|value| !value.is_empty());
        let bundled = |root: &Path| root.join("pandoc").join(find::executable_name("pandoc"));
        let named = [
            folder("PANDOC_PATH").map(PathBuf::from),
            folder("VIETLATEX_RESOURCES_PATH").map(|root| bundled(Path::new(&root))),
            folder("VIETLATEX_APP_PATH").map(|root| bundled(&Path::new(&root).join("tools"))),
            Some(bundled(Path::new("tools"))),
        ];
        named
            .into_iter()
            .flatten()
            .chain(find::pandoc_candidates(&*self.variables))
            .find(|path| find::is_executable(path))
            // Pandoc runs in another folder than this one.
            .and_then(|path| std::path::absolute(path).ok())
            .or_else(|| find::look_up(&*self.variables, "pandoc".as_ref()))
    }

    pub async fn report(&self) -> Value {
        let Some(pandoc) = self.find() else {
            let error = format!(
                "Chưa có Pandoc. Chạy {SETUP} trên máy phát triển, hoặc cài Pandoc rồi mở lại app."
            );
            return json!({"available": false, "error": error});
        };
        let version = process::run(
            std::future::pending(),
            pandoc.as_os_str(),
            &["--version".into()],
            None,
            &[],
            TIME_LIMIT,
            OUTPUT_LIMIT,
        )
        .await;
        match version {
            Ok(output) => json!({"available": true, "version": first_line(&output)}),
            Err(error) => {
                let error: String = error.to_string().chars().take(2000).collect();
                json!({"available": false, "error": format!("Pandoc: {error}")})
            }
        }
    }
}
