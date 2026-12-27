//! Ephemeral X11 authorization. The desktop owns the display credential. A
//! separate, short-lived value is sent to each approved SSH connection.
use remote_proto::{write_xauthority, X11_AUTH_NAME};
use std::{
    fs::{self, OpenOptions},
    io,
    path::{Path, PathBuf},
    sync::{Arc, Weak},
};
use subtle::ConstantTimeEq;
use tokio::io::{AsyncRead, AsyncReadExt};
use zeroize::Zeroizing;

type Token = Zeroizing<[u8; 16]>;

fn fresh() -> io::Result<Token> {
    let mut token = Zeroizing::new([0u8; 16]);
    getrandom::fill(&mut token[..]).map_err(|_| io::Error::other("X11 随机数不可用"))?;
    Ok(token)
}

pub struct Local {
    path: PathBuf,
    token: Token,
}
impl Local {
    pub fn create(dir: &Path, display: u16) -> io::Result<Arc<Self>> {
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        // Xauthority is binary. Some Windows loaders open it in CRT text
        // mode. Keep a 16-byte OS-generated value, retrying whole values
        // which cannot round-trip through a translated stream.
        let token = loop {
            let key = fresh()?;
            if !cfg!(windows) || (!key.contains(&0x1a) && !key.windows(2).any(|p| p == b"\r\n")) {
                break key;
            }
        };
        let path = dir.join(format!(
            "dwx-{}.auth",
            &uuid::Uuid::new_v4().simple().to_string()[..12]
        ));
        let file = opts.open(&path)?;
        let authority = Arc::new(Self { path, token });
        let mut file = file;
        write_xauthority(&mut file, display, &authority.token)?;
        file.sync_all()?;
        Ok(authority)
    }
    pub fn path(&self) -> &Path {
        &self.path
    }
    pub fn probe(&self) -> TokenPacket {
        setup(b'l', Some(&self.token))
    }
}
impl Drop for Local {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

// RFC 4254 section 6.3.1. A session cannot outlive its own display or gain
// access to a subsequent display which happens to reuse the same TCP port.
pub struct Grant {
    local: Option<Weak<Local>>,
    session: Token,
}

pub type TokenPacket = Zeroizing<Vec<u8>>;

fn setup(order: u8, token: Option<&Token>) -> TokenPacket {
    let word = |x: u16| {
        if order == b'l' {
            x.to_le_bytes()
        } else {
            x.to_be_bytes()
        }
    };
    let mut data = Zeroizing::new(Vec::with_capacity(48));
    data.extend([order, 0]);
    for value in [
        11u16,
        0,
        if token.is_some() { 18 } else { 0 },
        if token.is_some() { 16 } else { 0 },
        0,
    ] {
        data.extend(word(value));
    }
    if let Some(key) = token {
        data.extend_from_slice(X11_AUTH_NAME);
        data.extend([0, 0]);
        data.extend_from_slice(&key[..]);
    }
    data
}

impl Grant {
    pub fn new(local: Option<&Arc<Local>>) -> io::Result<Arc<Self>> {
        Ok(Arc::new(Self {
            local: local.map(Arc::downgrade),
            session: fresh()?,
        }))
    }

    /// A second PTY can reuse this connection's proxy cookie only while it
    /// still points at the same live display, even if a TCP port is recycled.
    pub fn same_display(&self, other: &Self) -> bool {
        match (&self.local, &other.local) {
            (Some(a), Some(b)) => a.ptr_eq(b) && a.strong_count() != 0,
            (None, None) => true,
            _ => false,
        }
    }

    pub fn hex(&self) -> Zeroizing<String> {
        use std::fmt::Write;
        let mut hex = Zeroizing::new(String::with_capacity(32));
        for b in self.session.iter() {
            write!(hex, "{b:02x}").unwrap();
        }
        hex
    }
    pub fn session_key(&self) -> &[u8; 16] {
        &self.session
    }

    pub async fn accept(&self, reader: &mut (impl AsyncRead + Unpin)) -> io::Result<TokenPacket> {
        // The only supported setup is fixed size. Reject bad lengths before
        // reading further or opening a connection to the local display.
        let denied = || io::Error::new(io::ErrorKind::PermissionDenied, "X11 会话授权无效或已过期");
        let mut header = [0u8; 12];
        reader.read_exact(&mut header).await?;
        let order = header[0];
        let word = |offset| {
            let x = [header[offset], header[offset + 1]];
            if order == b'l' {
                u16::from_le_bytes(x)
            } else {
                u16::from_be_bytes(x)
            }
        };
        if !matches!(order, b'l' | b'B')
            || word(2) != 11
            || word(4) != 0
            || word(6) != 18
            || word(8) != 16
        {
            return Err(denied());
        }
        let mut auth = Zeroizing::new([0u8; 36]);
        reader.read_exact(&mut auth[..]).await?;
        if &auth[..18] != X11_AUTH_NAME || !bool::from(auth[20..].ct_eq(&self.session[..])) {
            return Err(denied());
        }
        match &self.local {
            Some(reference) => {
                let display = reference.upgrade().ok_or_else(denied)?;
                Ok(setup(order, Some(&display.token)))
            }
            // A manually selected external backend authenticates its local
            // connections itself. Its credential is never read by the app.
            None => Ok(setup(order, None)),
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn display_authorizations_are_independent_and_disposable() {
        let base = std::env::temp_dir();
        let local = Local::create(&base, 10).unwrap();
        let file = local.path().to_owned();
        let first = Grant::new(Some(&local)).unwrap();
        let second = Grant::new(Some(&local)).unwrap();
        assert!(file.is_file());
        assert_eq!(first.hex().len(), 32);
        assert!(first.session_key() != second.session_key());
        assert!(first.session_key() != &local.token[..]);
        for byte in [b'B', b'l'] {
            let mut message = setup(byte, Some(&first.session));
            message.extend_from_slice(b"data");
            let mut cursor = message.as_slice();
            let packet = first.accept(&mut cursor).await.unwrap();
            assert_eq!(cursor, b"data");
            assert!(packet[..] == setup(byte, Some(&local.token))[..]);
            assert!(second.accept(&mut &message[..]).await.is_err());
            assert!(first.accept(&mut &message[..20]).await.is_err());
            message[8] = 0xff;
            assert!(first.accept(&mut &message[..]).await.is_err());
            assert!(first.accept(&mut &setup(byte, None)[..]).await.is_err());
        }
        drop(local);
        assert!(!file.exists());
        assert!(first
            .accept(&mut &setup(b'l', Some(&first.session))[..])
            .await
            .is_err());
    }
}
