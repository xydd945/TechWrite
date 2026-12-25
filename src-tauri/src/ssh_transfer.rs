//! One file transport for both SSH modes. The agent protocol remains available
//! for binary RPC, but the text editor doesn't need a second base64 copy or
//! have to fit its document into one JSON-RPC line.
use super::{meta_mtime, RemoteDoc, RemoteWriteResult};
use russh_sftp::{
    client::{error::Error, SftpSession},
    protocol::{FileAttributes as Meta, OpenFlags, StatusCode},
};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};

#[derive(Debug, Default)]
pub(super) struct Base {
    pub mtime: Option<u64>,
    pub size: Option<u64>,
    pub revision: Option<String>,
}
impl Base {
    fn matches(&self, meta: Option<&Meta>) -> bool {
        let Some(meta) = meta else {
            return self.mtime.is_none() && self.size.is_none() && self.revision.is_none();
        };
        self.mtime.is_none_or(|v| v == meta_mtime(meta))
            && self.size.is_none_or(|v| Some(v) == meta.size)
    }
}

pub(super) async fn read(sftp: &SftpSession, path: &str) -> Result<RemoteDoc, String> {
    let before = sftp
        .metadata(path)
        .await
        .map_err(|e| format!("读取远端属性失败：{e}"))?;
    if before.is_dir() {
        return Err("目标是一个目录".into());
    }
    // A remote length is only a hint. Never reserve an unbounded server-supplied size.
    let mut bytes = Vec::with_capacity(before.len().min(1024 * 1024) as usize);
    let mut file = sftp
        .open(path)
        .await
        .map_err(|e| format!("打开远端文件失败：{e}"))?;
    file.read_to_end(&mut bytes)
        .await
        .map_err(|e| format!("读取远端文件失败：{e}"))?;
    file.close()
        .await
        .map_err(|e| format!("关闭远端文件失败：{e}"))?;
    let after = sftp
        .metadata(path)
        .await
        .map_err(|e| format!("读取远端属性失败：{e}"))?;
    let size = bytes.len() as u64;
    if before.mtime != after.mtime
        || before.size != after.size
        || after.size.is_some_and(|v| v != size)
    {
        return Err("读取期间远端文件发生变化，请重新打开".into());
    }
    let revision = hash(&bytes);
    let content =
        String::from_utf8(bytes).map_err(|_| "不是 UTF-8 文本文件，请下载后在本地打开")?;
    Ok(RemoteDoc {
        content,
        mtime: meta_mtime(&after),
        size,
        revision,
    })
}

pub(super) fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(super) async fn revision(sftp: &SftpSession, path: &str) -> Result<String, String> {
    let mut source = sftp
        .open(path)
        .await
        .map_err(|e| format!("无法校验原文件：{e}"))?;
    let mut digest = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = source
            .read(&mut buf)
            .await
            .map_err(|e| format!("校验原文件失败：{e}"))?;
        if n == 0 {
            break;
        }
        digest.update(&buf[..n]);
    }
    source
        .close()
        .await
        .map_err(|e| format!("关闭原文件失败：{e}"))?;
    Ok(format!("{:x}", digest.finalize()))
}

async fn inspect(sftp: &SftpSession, path: &str) -> Result<Option<Meta>, String> {
    match sftp.symlink_metadata(path).await {
        Ok(m) if m.is_symlink() => Err("为避免替换符号链接，请打开实际目标文件后保存".into()),
        Ok(m) if m.is_dir() => Err("目标是目录，无法替换".into()),
        Ok(m) => Ok(Some(m)),
        Err(Error::Status(s)) if s.status_code == StatusCode::NoSuchFile => Ok(None),
        Err(e) => Err(format!("无法检查远端目标：{e}")),
    }
}

fn conflict(meta: Option<&Meta>) -> RemoteWriteResult {
    RemoteWriteResult {
        conflict: true,
        mtime: meta.map_or(0, meta_mtime),
        size: meta.map_or(0, Meta::len),
        revision: None,
    }
}

fn sibling(path: &str, extension: &str) -> String {
    let dir = path.rfind('/').map_or("", |i| &path[..=i]);
    format!(
        "{dir}.digwriter-{}.{extension}",
        uuid::Uuid::new_v4().simple()
    )
}

// No timeout around the whole transaction. Each SFTP request has its own
// deadline, so a long transfer cannot be killed halfway through the rename pair.
async fn commit(
    sftp: &SftpSession,
    stage: &str,
    target: &str,
    existed: bool,
) -> Result<(), String> {
    if !existed {
        return sftp
            .rename(stage, target)
            .await
            .map_err(|e| format!("发布远端文件失败：{e}"));
    }
    if sftp
        .posix_rename(stage, target)
        .await
        .map_err(|e| format!("原子替换失败：{e}"))?
    {
        return Ok(());
    }
    // Plain SFTP v3 doesn't allow overwriting the destination. Keep the backup
    // until the server confirms the replacement, even across a disconnect.
    let backup = sibling(target, "bak");
    sftp.rename(target, &*backup)
        .await
        .map_err(|e| format!("移动原件失败：{e}，若已断线请检查 {backup}"))?;
    match sftp.rename(stage, target).await {
        Ok(()) => {
            // If cleanup fails the old version is retained, the new file is saved.
            let _ = sftp.remove_file(&*backup).await;
            Ok(())
        }
        Err(e) => match sftp.rename(&*backup, target).await {
            Ok(()) => Err(format!("替换失败，已恢复原件：{e}")),
            Err(rollback) => Err(format!(
                "替换失败：{e}。请检查原件 {backup}，恢复失败：{rollback}"
            )),
        },
    }
}

pub(super) async fn replace<R: AsyncRead + Unpin>(
    sftp: &SftpSession,
    target: &str,
    mut source: R,
    expected_len: u64,
    base: Base,
) -> Result<RemoteWriteResult, String> {
    let original = inspect(sftp, target).await?;
    if !base.matches(original.as_ref()) {
        return Ok(conflict(original.as_ref()));
    }
    let stage = sibling(target, "tmp");
    let flags = OpenFlags::WRITE | OpenFlags::CREATE | OpenFlags::EXCLUDE;
    let mut attrs = Meta::empty();
    attrs.permissions = Some(0o600);
    let mut tmp = sftp
        .open_with_flags_and_attributes(&*stage, flags, attrs)
        .await
        .map_err(|e| format!("创建远端临时文件失败：{e}"))?;
    let result = async {
        let copied = tokio::io::copy(&mut source, &mut tmp)
            .await
            .map_err(|e| format!("传输失败：{e}"))?;
        if copied != expected_len {
            return Err("上传期间源文件大小发生变化".into());
        }
        tmp.flush().await.map_err(|e| format!("刷写失败：{e}"))?;
        tmp.sync_all().await.map_err(|e| format!("同步失败：{e}"))?;
        tmp.close()
            .await
            .map_err(|e| format!("关闭临时文件失败：{e}"))?;
        let staged = sftp
            .metadata(&*stage)
            .await
            .map_err(|e| format!("检查远端临时文件失败：{e}"))?;
        if staged.size != Some(copied) {
            return Err("远端临时文件长度不符，已取消保存".into());
        }
        let now = inspect(sftp, target).await?;
        if !base.matches(now.as_ref()) || original.is_some() != now.is_some() {
            return Ok(conflict(now.as_ref()));
        }
        if let Some(mode) = now.as_ref().and_then(|m| m.permissions).map(|m| m & 0o777) {
            if staged.permissions.map(|m| m & 0o777) != Some(mode) {
                let mut attrs = Meta::empty();
                attrs.permissions = Some(mode);
                sftp.set_metadata(&*stage, attrs)
                    .await
                    .map_err(|e| format!("保留远端权限失败：{e}"))?;
            }
        }
        if let Some(expected) = base.revision {
            if revision(sftp, target).await? != expected {
                return Ok(conflict(now.as_ref()));
            }
        }
        commit(sftp, &stage, target, now.is_some()).await?;
        Ok(RemoteWriteResult {
            conflict: false,
            mtime: meta_mtime(&staged),
            size: copied,
            revision: None,
        })
    }
    .await;
    if !matches!(&result,Ok(r) if !r.conflict) {
        let _ = sftp.remove_file(&*stage).await;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn transfer_stays_in_same_directory_and_deleted_targets_conflict() {
        let sibling = sibling("D:/design test/文档.md", "tmp");
        assert!(sibling.starts_with("D:/design test/.digwriter-"));
        assert!(Base::default().matches(None));
        assert!(!Base {
            size: Some(0),
            ..Default::default()
        }
        .matches(None));
        assert!(!Base {
            revision: Some(hash(b"")),
            ..Default::default()
        }
        .matches(None));
        assert_ne!(hash(b"abc"), hash(b"abd"));
    }
}
