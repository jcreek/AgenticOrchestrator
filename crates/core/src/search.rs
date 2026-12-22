//! Finds files and text inside a workspace folder, leaving out what git ignores.

use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Mutex, PoisonError};

use ignore::{DirEntry, WalkBuilder, WalkState};
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};

use crate::files::{GIT_DIR_NAME, MAX_FILE_BYTES};

const FILE_LIMIT: usize = 50_000;
const MATCH_LIMIT: usize = 1000;
/// Characters of a long line shown around a match.
const PREVIEW_CHARS: usize = 200;
const PREVIEW_LEAD: usize = 40;
const REGEX_SIZE_LIMIT: usize = 1 << 20;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TextQuery {
    pub text: String,
    pub match_case: bool,
    pub regex: bool,
}

/// One line that matches. Only its first match is marked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TextMatch {
    pub path: String,
    pub line: u32,
    pub before: String,
    pub matched: String,
    pub after: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TextResults {
    pub matches: Vec<TextMatch>,
    /// More lines match than are listed.
    pub truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FileList {
    pub paths: Vec<String>,
    /// The folder has more files than are listed.
    pub truncated: bool,
}

#[derive(Debug, thiserror::Error)]
pub enum SearchError {
    #[error("{0}")]
    InvalidPattern(String),
    #[error("the search was replaced by a newer one")]
    Cancelled,
}

fn walker(root: &Path) -> WalkBuilder {
    let mut builder = WalkBuilder::new(root);
    builder.hidden(false).require_git(false).filter_entry(|entry| entry.file_name() != GIT_DIR_NAME);
    builder
}

/// The entry's path below `root` with forward slashes, if it is a file. Links are not files here,
/// because they can lead out of the workspace.
fn file_path(root: &Path, entry: &DirEntry) -> Option<String> {
    if !entry.file_type()?.is_file() {
        return None;
    }
    let parts: Option<Vec<&str>> = entry.path().strip_prefix(root).ok()?.iter().map(|part| part.to_str()).collect();
    Some(parts?.join("/"))
}

/// Every file in the folder that git does not ignore, sorted.
pub fn list_files(root: &Path) -> FileList {
    let mut paths: Vec<String> =
        walker(root).build().flatten().filter_map(|entry| file_path(root, &entry)).take(FILE_LIMIT + 1).collect();
    let truncated = paths.len() > FILE_LIMIT;
    paths.truncate(FILE_LIMIT);
    paths.sort_unstable();
    FileList { paths, truncated }
}

/// The lines that match `query`, by path and line. Stops early once `cancelled` returns true.
pub fn search_text(root: &Path, query: &TextQuery, cancelled: impl Fn() -> bool + Sync) -> Result<TextResults, SearchError> {
    if query.text.is_empty() {
        return Ok(TextResults::default());
    }
    let pattern = compile(query)?;
    let found = Mutex::new(Vec::new());
    let count = AtomicUsize::new(0);
    let truncated = AtomicBool::new(false);
    walker(root).build_parallel().run(|| {
        Box::new(|entry| {
            if cancelled() || count.load(Ordering::Relaxed) >= MATCH_LIMIT {
                return WalkState::Quit;
            }
            let Some((entry, path)) = entry.ok().and_then(|entry| file_path(root, &entry).map(|path| (entry, path))) else {
                return WalkState::Continue;
            };
            let Some(text) = read_text(entry.path()) else {
                return WalkState::Continue;
            };
            let mut matches = Vec::new();
            for (index, line) in text.lines().enumerate() {
                // A long file must notice a newer search too.
                if index % 4096 == 4095 && cancelled() {
                    return WalkState::Quit;
                }
                let Some(hit) = pattern.find(line) else {
                    continue;
                };
                if count.fetch_add(1, Ordering::Relaxed) >= MATCH_LIMIT {
                    truncated.store(true, Ordering::Relaxed);
                    break;
                }
                matches.push(preview(&path, index, line, hit.range()));
            }
            if !matches.is_empty() {
                found.lock().unwrap_or_else(PoisonError::into_inner).append(&mut matches);
            }
            WalkState::Continue
        })
    });
    if cancelled() {
        return Err(SearchError::Cancelled);
    }
    let mut matches: Vec<TextMatch> = found.into_inner().unwrap_or_else(PoisonError::into_inner);
    matches.sort_unstable_by(|a, b| (&a.path, a.line).cmp(&(&b.path, b.line)));
    // Reaching the limit exactly also stops the walk, so there may be more.
    let truncated = truncated.into_inner() || matches.len() >= MATCH_LIMIT;
    Ok(TextResults { matches, truncated })
}

fn compile(query: &TextQuery) -> Result<Regex, SearchError> {
    let pattern = if query.regex { query.text.clone() } else { regex::escape(&query.text) };
    RegexBuilder::new(&pattern)
        .case_insensitive(!query.match_case)
        .size_limit(REGEX_SIZE_LIMIT)
        .build()
        .map_err(|error| match error {
            regex::Error::CompiledTooBig(_) => SearchError::InvalidPattern("the pattern is too large".into()),
            // The full message draws the pattern over several lines; the last one says what is wrong.
            error => {
                let message = error.to_string();
                let reason = message.lines().last().unwrap_or_default().trim_start_matches("error: ");
                SearchError::InvalidPattern(format!("invalid pattern: {reason}"))
            }
        })
}

/// The file's text, or `None` for one the editor would not open: too large, binary or not UTF-8.
fn read_text(path: &Path) -> Option<String> {
    let file = std::fs::File::open(path).ok()?;
    if file.metadata().ok()?.len() > MAX_FILE_BYTES {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(MAX_FILE_BYTES + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > MAX_FILE_BYTES || bytes.contains(&0) {
        return None;
    }
    String::from_utf8(bytes).ok()
}

fn preview(path: &str, index: usize, line: &str, hit: std::ops::Range<usize>) -> TextMatch {
    let lead = &line[..hit.start];
    let skipped = lead.chars().count().saturating_sub(PREVIEW_LEAD);
    let before = if skipped == 0 {
        lead.trim_start().to_owned()
    } else {
        format!("…{}", lead.chars().skip(skipped).collect::<String>())
    };
    let matched = clip(&line[hit.clone()], PREVIEW_CHARS);
    let after = clip(&line[hit.end..], PREVIEW_CHARS.saturating_sub(matched.chars().count()));
    TextMatch { path: path.to_owned(), line: u32::try_from(index + 1).unwrap_or(u32::MAX), before, matched, after }
}

fn clip(text: &str, limit: usize) -> String {
    match text.char_indices().nth(limit) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn folder(files: &[(&str, &[u8])]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (path, content) in files {
            let path = dir.path().join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, content).unwrap();
        }
        dir
    }

    fn query(text: &str) -> TextQuery {
        TextQuery { text: text.into(), match_case: false, regex: false }
    }

    fn found(dir: &tempfile::TempDir, query: &TextQuery) -> Vec<String> {
        let results = search_text(dir.path(), query, || false).unwrap();
        results.matches.iter().map(|m| format!("{}:{}:{}[{}]{}", m.path, m.line, m.before, m.matched, m.after)).collect()
    }

    #[test]
    fn lists_files_git_would_track_and_nothing_else() {
        let dir = folder(&[
            (".gitignore", b"out/\n"),
            (".github/ci.yml", b""),
            (".git/config", b""),
            ("out/a.js", b""),
            ("src/b.rs", b""),
            ("a.txt", b""),
        ]);
        let list = list_files(dir.path());
        assert_eq!(list.paths, [".github/ci.yml", ".gitignore", "a.txt", "src/b.rs"]);
        assert!(!list.truncated);
    }

    #[test]
    fn finds_lines_in_order_and_ignores_case_unless_asked() {
        let dir = folder(&[("b.txt", b"none\n  Needle one\r\nneedle two"), ("a/c.txt", b"a needle\n")]);
        assert_eq!(found(&dir, &query("needle")), ["a/c.txt:1:a [needle]", "b.txt:2:[Needle] one", "b.txt:3:[needle] two"]);
        let exact = TextQuery { match_case: true, ..query("Needle") };
        assert_eq!(found(&dir, &exact), ["b.txt:2:[Needle] one"]);
    }

    #[test]
    fn a_plain_query_is_not_a_pattern() {
        let dir = folder(&[("a.txt", b"f(x)\nfx\n")]);
        assert_eq!(found(&dir, &query("f(x)")), ["a.txt:1:[f(x)]"]);
        let regex = TextQuery { regex: true, ..query("^f.$") };
        assert_eq!(found(&dir, &regex), ["a.txt:2:[fx]"]);
    }

    #[test]
    fn a_broken_pattern_says_why_on_one_line() {
        let broken = TextQuery { regex: true, ..query("f(") };
        let error = search_text(Path::new("."), &broken, || false).unwrap_err().to_string();
        assert_eq!(error, "invalid pattern: unclosed group");
        let huge = TextQuery { regex: true, ..query("(a{1000}){1000}") };
        assert!(search_text(Path::new("."), &huge, || false).unwrap_err().to_string().contains("too large"));
    }

    #[test]
    fn skips_what_the_editor_would_not_open() {
        let large = vec![b'x'; usize::try_from(MAX_FILE_BYTES).unwrap() + 1];
        let dir = folder(&[("binary", b"needle\0"), ("latin1.txt", b"needle \xe9"), ("large.txt", &large), (".git/x", b"needle")]);
        assert_eq!(found(&dir, &query("needle")), Vec::<String>::new());
        assert_eq!(found(&dir, &query("xx")), Vec::<String>::new());
    }

    #[cfg(unix)]
    #[test]
    fn links_are_not_followed_out_of_the_folder() {
        let outside = folder(&[("secret.txt", b"needle")]);
        let dir = folder(&[("a.txt", b"")]);
        std::os::unix::fs::symlink(outside.path(), dir.path().join("linked")).unwrap();
        std::os::unix::fs::symlink(outside.path().join("secret.txt"), dir.path().join("secret.txt")).unwrap();
        assert_eq!(found(&dir, &query("needle")), Vec::<String>::new());
        assert_eq!(list_files(dir.path()).paths, ["a.txt"]);
    }

    #[test]
    fn long_lines_are_cut_around_the_match() {
        let line = format!("{}needle{}", "é".repeat(300), "z".repeat(300));
        let dir = folder(&[("a.txt", line.as_bytes())]);
        let results = search_text(dir.path(), &query("needle"), || false).unwrap();
        let hit = &results.matches[0];
        assert_eq!(hit.before, format!("…{}", "é".repeat(PREVIEW_LEAD)));
        assert_eq!(hit.after, format!("{}…", "z".repeat(PREVIEW_CHARS - "needle".len())));
    }

    #[test]
    fn results_are_limited_and_say_so() {
        let dir = folder(&[("a.txt", "x\n".repeat(MATCH_LIMIT + 5).as_bytes())]);
        let results = search_text(dir.path(), &query("x"), || false).unwrap();
        assert_eq!(results.matches.len(), MATCH_LIMIT);
        assert!(results.truncated);
    }

    #[test]
    fn an_empty_query_finds_nothing_and_a_replaced_one_stops() {
        let dir = folder(&[("a.txt", b"x")]);
        assert_eq!(search_text(dir.path(), &query(""), || false).unwrap(), TextResults::default());
        assert!(matches!(search_text(dir.path(), &query("x"), || true), Err(SearchError::Cancelled)));
    }
}
