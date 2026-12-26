//! Authenticated display for an explicitly requested Remote-SSH terminal.
//! Xauthority is scoped to this process. No user's profile is read or modified.
use std::{
    fs, io,
    path::{Path, PathBuf},
};

pub struct Session {
    dir: PathBuf,
    file: PathBuf,
}

fn number(display: &str) -> io::Result<u16> {
    display
        .strip_prefix("localhost:")
        .and_then(|s| s.strip_suffix(".0"))
        .and_then(|s| s.parse::<u16>().ok())
        .filter(|n| *n <= u16::MAX - 6000)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "Invalid session display"))
}

impl Session {
    pub fn receive(display: &str, input: &mut impl io::Read, base: &Path) -> io::Result<Self> {
        let screen = number(display)?;
        let mut token = [0u8; 16];
        input.read_exact(&mut token)?;
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(io::Error::other)?
            .as_nanos();
        let dir = base.join(format!("dw-x11-{}-{stamp}", std::process::id()));
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            fs::DirBuilder::new().mode(0o700).create(&dir)?;
        }
        #[cfg(not(unix))]
        fs::create_dir(&dir)?;
        let session = Self {
            file: dir.join("Xauthority"),
            dir,
        };
        let mut out = fs::OpenOptions::new();
        out.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            out.mode(0o600);
        }
        let mut handle = out.open(&session.file)?;
        let result = remote_proto::write_xauthority(&mut handle, screen, &token);
        token.fill(0);
        result?;
        Ok(session)
    }
    pub fn path(&self) -> &Path {
        &self.file
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.file);
        let _ = fs::remove_dir(&self.dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn session_authority_is_private_and_not_part_of_normal_rpc() {
        let root = std::env::temp_dir();
        let bytes = [33u8; 16];
        let mut input = bytes.to_vec();
        input.extend_from_slice(b"hello");
        let mut source = input.as_slice();
        let session = Session::receive("localhost:5.0", &mut source, &root).unwrap();
        let path = session.path().to_path_buf();
        assert_eq!(source, b"hello");
        let data = fs::read(&path).unwrap();
        assert_eq!(&data[..7], &[255, 255, 0, 0, 0, 1, b'5']);
        assert_eq!(&data[9..27], remote_proto::X11_AUTH_NAME);
        assert_eq!(&data[29..], bytes);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o077, 0);
            assert_eq!(
                fs::metadata(&session.dir).unwrap().permissions().mode() & 0o077,
                0
            );
        }
        drop(session);
        assert!(!path.exists() && !path.parent().unwrap().exists());
        assert!(Session::receive("external:10", &mut &bytes[..], &root).is_err());
        assert!(Session::receive("localhost:1.0", &mut &bytes[..3], &root).is_err());
        assert!(number("localhost:65535.0").is_err());
    }
}
