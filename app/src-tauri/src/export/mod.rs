//! Small native file writer used after the platform save dialog returns a destination.
//! The UI owns save/share dialogs; this module never chooses or exposes a destination itself.
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;

#[derive(Debug)]
pub enum ExportWriteError {
    InvalidDestination,
    Io(std::io::Error),
}

impl std::fmt::Display for ExportWriteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidDestination => write!(f, "Choose a file destination first."),
            Self::Io(error) => write!(f, "Could not save the export: {error}"),
        }
    }
}

impl std::error::Error for ExportWriteError {}

/// Writes bytes to a destination already selected by the native save dialog.
/// A sibling temporary file and rename keep interrupted saves from leaving partial documents.
pub fn write_export(destination: &Path, bytes: &[u8]) -> Result<(), ExportWriteError> {
    if destination.file_name().is_none() {
        return Err(ExportWriteError::InvalidDestination);
    }
    let parent = destination.parent().ok_or(ExportWriteError::InvalidDestination)?;
    let name = destination.file_name().ok_or(ExportWriteError::InvalidDestination)?;
    let mut temporary_name = name.to_os_string();
    temporary_name.push(".writing");
    let temporary = parent.join(temporary_name);
    let result = (|| {
        let mut file = OpenOptions::new().write(true).create_new(true).open(&temporary)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        fs::rename(&temporary, destination)
    })();
    if result.is_err() { let _ = fs::remove_file(&temporary); }
    result.map_err(ExportWriteError::Io)
}
