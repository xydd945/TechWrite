//! One-shot handoff between the interactive installer and the main app.
//! Only a UUID is written. Neither setup nor its elevated worker reads the
//! WebView profile or removes application data.
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::windows::fs::MetadataExt,
    path::Path,
};
use uuid::Uuid;

pub const DESKTOP: &str = "com.digwriter.desk";
pub const WAVE: &str = "com.digwriter.wavepreview";
pub const ENGINEERING: &str = "com.digwriter.engineeringpreview";
const MARKER: &str = "setup-reset-preferences-v1";
const REPARSE_POINT: u32 = 0x400;

fn validate(path: &Path, directory: bool) -> io::Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if meta.file_attributes() & REPARSE_POINT != 0
        || if directory {
            !meta.is_dir()
        } else {
            !meta.is_file() || meta.len() != 36
        }
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "unexpected setup request location",
        ));
    }
    Ok(())
}

pub fn pending(data: &Path) -> io::Result<Option<Uuid>> {
    let path = data.join(MARKER);
    match validate(data, true).and_then(|_| validate(&path, false)) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        r => r?,
    }
    let mut text = String::new();
    File::open(path)?.take(37).read_to_string(&mut text)?;
    let token = Uuid::parse_str(&text)
        .ok()
        .filter(|id| id.get_version_num() == 4 && id.to_string() == text)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "invalid setup request"))?;
    Ok(Some(token))
}

pub fn schedule(local: &Path, product: &str) -> io::Result<Uuid> {
    if !matches!(product, DESKTOP | WAVE | ENGINEERING) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "unknown product",
        ));
    }
    let data = local.join(product);
    fs::create_dir_all(&data)?;
    // Multiple repairs before the first launch only need one reset.
    if let Some(id) = pending(&data)? {
        return Ok(id);
    }
    let id = Uuid::new_v4();
    let path = data.join(MARKER);
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)?;
    if let Err(error) = file
        .write_all(id.to_string().as_bytes())
        .and_then(|_| file.sync_all())
    {
        drop(file);
        let _ = fs::remove_file(path);
        return Err(error);
    }
    Ok(id)
}

pub fn acknowledge(data: &Path, token: Uuid) -> io::Result<()> {
    if pending(data)? == Some(token) {
        fs::remove_file(data.join(MARKER))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn setup_request_is_private_idempotent_and_separate_from_other_products() {
        let local = std::env::current_dir()
            .unwrap()
            .join(format!("digwriter-reset-test-{}", Uuid::new_v4()));
        fs::create_dir(&local).unwrap();
        let trial = local.join(WAVE);
        assert!(schedule(&local, "..").is_err());
        assert_eq!(pending(&trial).unwrap(), None);
        let id = schedule(&local, WAVE).unwrap();
        assert_eq!(schedule(&local, WAVE).unwrap(), id);
        assert_eq!(pending(&local.join(DESKTOP)).unwrap(), None);
        acknowledge(&trial, Uuid::new_v4()).unwrap();
        assert_eq!(pending(&trial).unwrap(), Some(id));
        acknowledge(&trial, id).unwrap();
        assert_eq!(pending(&trial).unwrap(), None);
        let file = trial.join(MARKER);
        fs::write(&file, b"foreign file").unwrap();
        assert!(schedule(&local, WAVE).is_err());
        assert!(acknowledge(&trial, id).is_err());
        assert_eq!(fs::read(&file).unwrap(), b"foreign file");
        fs::remove_file(file).unwrap();
        fs::remove_dir(trial).unwrap();
        fs::remove_dir(local).unwrap();
    }
}
