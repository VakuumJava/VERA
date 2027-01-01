//! Files a person dropped on the window.
//!
//! WebKitGTK does not hand dropped files to the page, so the shell reads them.
//! The page may read only what was dropped last, and each file once.
use std::collections::HashSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

// The import limit of the analysis service (MAX_UPLOAD).
const LIMIT: u64 = 128 * 1024 * 1024;

#[derive(Default)]
pub struct Dropped(Mutex<HashSet<PathBuf>>);

impl Dropped {
    pub fn replace(&self, paths: &[PathBuf]) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = paths.iter().cloned().collect();
    }
    fn take(&self, path: &Path) -> bool {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(path)
    }
}

fn read(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    // Checked first: opening a pipe would wait for a writer.
    let info = std::fs::metadata(path).map_err(|e| e.to_string())?;
    if !info.is_file() {
        return Err("Only files can be imported, not folders.".into());
    }
    let mut data = Vec::new();
    std::fs::File::open(path)
        .and_then(|file| file.take(limit + 1).read_to_end(&mut data))
        .map_err(|e| e.to_string())?;
    if data.len() as u64 > limit {
        return Err(format!("The import limit is {} MiB.", limit >> 20));
    }
    Ok(data)
}

#[tauri::command]
pub async fn read_dropped(
    path: PathBuf,
    dropped: tauri::State<'_, Dropped>,
) -> Result<tauri::ipc::Response, String> {
    if !dropped.take(&path) {
        return Err("This file was not dropped on VERA.".into());
    }
    tauri::async_runtime::spawn_blocking(move || read(&path, LIMIT))
        .await
        .map_err(|e| e.to_string())?
        .map(tauri::ipc::Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_dropped_file_can_be_read_once() {
        let dropped = Dropped::default();
        let path = PathBuf::from("/some/file");
        assert!(!dropped.take(&path));
        dropped.replace(&[path.clone()]);
        assert!(dropped.take(&path));
        assert!(!dropped.take(&path));
        dropped.replace(&[path.clone()]);
        dropped.replace(&[PathBuf::from("/other")]);
        assert!(!dropped.take(&path));
    }

    #[test]
    fn folders_and_large_files_are_refused() {
        let folder = std::env::temp_dir().join(format!("vera-dropped-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let file = folder.join("имя с пробелом.bin");
        std::fs::write(&file, [1, 2, 3, 4]).unwrap();
        assert_eq!(read(&file, 4).unwrap(), [1, 2, 3, 4]);
        assert!(read(&file, 3).is_err());
        assert!(read(&folder, 4).is_err());
        assert!(read(&folder.join("missing"), 4).is_err());
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
