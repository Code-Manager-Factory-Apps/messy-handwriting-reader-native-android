mod capture;
mod export;
mod peers;
mod storage;

use serde_json::Value;
use std::path::PathBuf;
use tauri::{Manager, State};

#[tauri::command]
fn storage_list(store: State<'_, storage::PrivateStorage>) -> Result<Vec<storage::StoredRecord>, String> {
    store.list()
}

#[tauri::command]
fn storage_get(id: String, store: State<'_, storage::PrivateStorage>) -> Result<Option<storage::StoredRecord>, String> {
    store.get(&id)
}

#[tauri::command]
fn storage_upsert(id: String, data: Value, blob_ids: Vec<String>, store: State<'_, storage::PrivateStorage>) -> Result<storage::StoredRecord, String> {
    store.upsert(&id, data, blob_ids)
}

#[tauri::command]
fn storage_remove(id: String, store: State<'_, storage::PrivateStorage>) -> Result<bool, String> {
    store.remove(&id)
}

#[tauri::command]
fn storage_export_bundle(store: State<'_, storage::PrivateStorage>) -> Result<storage::PortableBundle, String> {
    store.export_bundle()
}

#[tauri::command]
fn storage_import_bundle(bundle: storage::PortableBundle, mode: String, store: State<'_, storage::PrivateStorage>) -> Result<usize, String> {
    match mode.as_str() {
        "merge" => store.import_bundle(bundle, false),
        "replace" => store.import_bundle(bundle, true),
        _ => Err("Unsupported bundle import mode".into()),
    }
}

#[tauri::command]
fn storage_put_blob(id: String, bytes: Vec<u8>, mime_type: String, store: State<'_, storage::PrivateStorage>) -> Result<(), String> {
    store.put_blob(&id, &bytes, &mime_type)
}

#[tauri::command]
fn storage_get_blob(id: String, store: State<'_, storage::PrivateStorage>) -> Result<Option<BlobReply>, String> {
    Ok(store.get_blob(&id)?.map(|(bytes, mime_type)| BlobReply { bytes, mime_type }))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct BlobReply { bytes: Vec<u8>, mime_type: String }

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let path: PathBuf = app.path().app_data_dir()?;
            let store = storage::PrivateStorage::open(&path).map_err(std::io::Error::other)?;
            app.manage(store);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            storage_list, storage_get, storage_upsert, storage_remove,
            storage_export_bundle, storage_import_bundle, storage_put_blob, storage_get_blob
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Messy Handwriting Reader");
}
