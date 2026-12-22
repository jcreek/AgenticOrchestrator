use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use orchestrator_core::files::{self, DirEntry, FileContent, ImageContent};
use orchestrator_core::search::{self, FileList, TextQuery, TextResults};
use tauri::AppHandle;

use crate::error::AppResult;
use crate::state::{CtxExt, blocking, lock};

#[tauri::command]
#[specta::specta]
pub async fn list_dir(app: AppHandle, workspace_id: String, rel_path: String) -> AppResult<Vec<DirEntry>> {
    let root = app.state_ctx().root(&workspace_id)?;
    blocking(move || Ok(files::list_dir(&root, &rel_path)?)).await
}

#[tauri::command]
#[specta::specta]
pub async fn read_file(app: AppHandle, workspace_id: String, rel_path: String) -> AppResult<FileContent> {
    let root = app.state_ctx().root(&workspace_id)?;
    blocking(move || Ok(files::read_file(&root, &rel_path)?)).await
}

#[tauri::command]
#[specta::specta]
pub async fn read_image(app: AppHandle, workspace_id: String, rel_path: String) -> AppResult<ImageContent> {
    let root = app.state_ctx().root(&workspace_id)?;
    blocking(move || Ok(files::read_image(&root, &rel_path)?)).await
}

/// Saves atomically and returns the new version. Pass the version from `readFile` to save an
/// existing file, or `null` to create a new one; either fails with `conflict` rather than
/// overwriting a file that changed or already exists.
#[tauri::command]
#[specta::specta]
pub async fn write_file(
    app: AppHandle,
    workspace_id: String,
    rel_path: String,
    text: String,
    expected_version: Option<String>,
) -> AppResult<String> {
    let root = app.state_ctx().root(&workspace_id)?;
    blocking(move || Ok(files::write_file(&root, &rel_path, &text, expected_version.as_deref())?)).await
}

/// `None` when the file does not exist.
#[tauri::command]
#[specta::specta]
pub async fn file_version(app: AppHandle, workspace_id: String, rel_path: String) -> AppResult<Option<String>> {
    let root = app.state_ctx().root(&workspace_id)?;
    blocking(move || Ok(files::file_version(&root, &rel_path)?)).await
}

/// The number of the latest text search in each workspace; a search stops when a newer one starts.
#[derive(Default)]
pub struct Searches(Mutex<HashMap<String, Arc<AtomicU64>>>);

impl Searches {
    fn latest(&self, workspace_id: &str) -> Arc<AtomicU64> {
        Arc::clone(lock(&self.0).entry(workspace_id.to_owned()).or_default())
    }
}

/// Every file in the workspace that git does not ignore.
#[tauri::command]
#[specta::specta]
pub async fn list_files(app: AppHandle, workspace_id: String) -> AppResult<FileList> {
    let root = app.state_ctx().root(&workspace_id)?;
    blocking(move || Ok(search::list_files(&root))).await
}

/// Lines matching the query. Fails with `conflict` when a newer search in the workspace replaces it.
#[tauri::command]
#[specta::specta]
pub async fn search_text(app: AppHandle, workspace_id: String, query: TextQuery) -> AppResult<TextResults> {
    let root = app.state_ctx().root(&workspace_id)?;
    let latest = app.state_ctx().searches.latest(&workspace_id);
    let number = latest.fetch_add(1, Ordering::Relaxed) + 1;
    blocking(move || Ok(search::search_text(&root, &query, || latest.load(Ordering::Relaxed) != number)?)).await
}
