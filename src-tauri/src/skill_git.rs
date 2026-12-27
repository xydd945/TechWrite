//! Read skill instructions from a snapshot. Never check out or execute repository content.
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    process::Stdio,
};
use tokio::{
    process::Command,
    time::{timeout, Duration},
};
use uuid::Uuid;

#[derive(Serialize)]
pub struct Candidate {
    name: String,
    description: String,
    body: String,
    path: String,
    revision: String,
}

struct Scratch(PathBuf);
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn valid_source(src: &str) -> bool {
    if src.is_empty() || src.starts_with('-') || src.chars().any(char::is_control) {
        return false;
    }
    if Path::new(src).is_absolute() {
        return Path::new(src).is_dir();
    }
    if let Some(rest) = src.strip_prefix("https://") {
        return !rest.split('/').next().unwrap_or("").contains('@') && !rest.contains(['?', '#']);
    }
    if src.starts_with("ssh://") {
        return !src
            .split('@')
            .next()
            .unwrap()
            .trim_start_matches("ssh://")
            .contains(':')
            || !src.contains('@');
    }
    src.split_once(':').is_some_and(|(host, path)| {
        host.contains('@')
            && !path.starts_with(':')
            && host
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"@._-".contains(&b))
    })
}
async fn git(dir: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let mut cmd = Command::new("git");
    cmd.current_dir(dir)
        .args([
            "-c",
            "core.hooksPath=",
            "-c",
            "protocol.ext.allow=never",
            "-c",
            "protocol.allow=never",
            "-c",
            "protocol.https.allow=always",
            "-c",
            "protocol.ssh.allow=always",
            "-c",
            "protocol.file.allow=always",
            "-c",
            "credential.interactive=false",
        ])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_LFS_SKIP_SMUDGE", "1")
        .env(
            "GIT_SSH_COMMAND",
            "ssh -o BatchMode=yes -o StrictHostKeyChecking=yes",
        )
        .stdin(Stdio::null())
        .kill_on_drop(true);
    for key in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_INDEX_FILE",
        "GIT_OBJECT_DIRECTORY",
    ] {
        cmd.env_remove(key);
    }
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let out = timeout(Duration::from_secs(120), cmd.output())
        .await
        .map_err(|_| "Git 超时，请检查网络和凭据")?
        .map_err(|e| format!("无法运行 Git，请检查安装和 PATH。{e}"))?;
    if !out.status.success() {
        return Err("Git 读取失败，请检查仓库地址、分支、访问权限及 SSH 主机信任设置".into());
    }
    Ok(out.stdout)
}
fn candidate(path: &str, text: &str, revision: &str) -> Option<Candidate> {
    let (declared, mut description, body) =
        crate::agent::parse_skill(text.trim_start_matches('\u{feff}'));
    let file = path.rsplit('/').next()?;
    let manifest = file.eq_ignore_ascii_case("skill.md");
    if (!manifest && (declared.is_empty() || description.is_empty()))
        || body.trim().is_empty()
        || body.contains('\0')
    {
        return None;
    }
    let fallback = path.rsplit('/').nth(1).unwrap_or("imported-skill");
    let name = if declared.is_empty() {
        fallback
    } else {
        &declared
    }
    .to_ascii_lowercase();
    let slug = name
        .split(|c: char| !c.is_ascii_lowercase() && !c.is_ascii_digit())
        .filter(|x| !x.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    if description.is_empty() || ["|", ">", "|-", ">-"].contains(&description.as_str()) {
        description = body
            .lines()
            .find(|l| !l.trim().is_empty())
            .unwrap_or(path)
            .trim_start_matches('#')
            .trim()
            .chars()
            .take(180)
            .collect();
    }
    Some(Candidate {
        name: if slug.is_empty() {
            "imported-skill".into()
        } else {
            slug
        },
        description,
        body,
        path: path.into(),
        revision: revision.into(),
    })
}
#[tauri::command]
pub async fn skill_git_scan(
    source: String,
    reference: Option<String>,
) -> Result<Vec<Candidate>, String> {
    let source = source.trim();
    let branch = reference.as_deref().unwrap_or("").trim();
    if !valid_source(source)
        || branch.starts_with('-')
        || branch.contains("..")
        || branch.chars().any(char::is_control)
    {
        return Err(
            "请输入本地 Git 目录、HTTPS 或 SSH 仓库地址。请通过 Git 凭据管理器授权，不要粘贴令牌。"
                .into(),
        );
    }
    let folder = std::env::temp_dir().join(format!("dw-skill-{}", Uuid::new_v4()));
    std::fs::create_dir(&folder).map_err(|e| e.to_string())?;
    let scratch = Scratch(folder);
    let mut args = vec![
        "clone",
        "--bare",
        "--no-local",
        "--single-branch",
        "--depth=1",
        "--no-tags",
        "--template=",
    ];
    if !branch.is_empty() {
        args.extend(["--branch", branch]);
    }
    args.extend(["--", source, "snapshot"]);
    git(&scratch.0, &args).await?;
    let repo = scratch.0.join("snapshot");
    let head = git(&repo, &["rev-parse", "HEAD"]).await?;
    let revision = String::from_utf8_lossy(&head);
    let listing = git(&repo, &["ls-tree", "-rzl", "HEAD"]).await?;
    let mut found = vec![];
    let mut bytes = 0;
    for row in listing.split(|&v| v == 0) {
        let Ok(entry) = std::str::from_utf8(row) else {
            continue;
        };
        let Some((attrs, path)) = entry.split_once('\t') else {
            continue;
        };
        let fields = attrs.split_whitespace().collect::<Vec<_>>();
        if fields.len() != 4 || !matches!(fields[0], "100644" | "100755") || fields[1] != "blob" {
            continue;
        }
        let lower = path.to_ascii_lowercase();
        if !lower.ends_with(".md")
            || !(lower.rsplit('/').next() == Some("skill.md")
                || lower.split('/').any(|s| s == "skills"))
        {
            continue;
        }
        bytes += fields[3].parse::<u64>().map_err(|e| e.to_string())?;
        if bytes > 32 * 1024 * 1024 {
            return Err("技能文本超过 32 MiB，请选择更小的分支".into());
        }
        let data = git(&repo, &["cat-file", "blob", fields[2]]).await?;
        if let Ok(text) = std::str::from_utf8(&data) {
            if let Some(skill) = candidate(path, text, revision.trim()) {
                found.push(skill);
            }
        }
    }
    Ok(found)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn safe_sources() {
        assert!(!valid_source("ext::bad"));
        assert!(!valid_source("-u"));
        assert!(!valid_source("https://token@example.org/a.git"));
        assert!(valid_source("git@gitlab.example:team/sub/repo.git"));
    }
    #[tokio::test]
    async fn nested_skills_from_git() {
        let p = std::env::temp_dir().join(format!("dw-test-{}", Uuid::new_v4()));
        std::fs::create_dir(&p).unwrap();
        let scratch = Scratch(p);
        let dir = &scratch.0;
        git(dir, &["init", "-q"]).await.unwrap();
        std::fs::create_dir_all(dir.join("team/sub")).unwrap();
        std::fs::write(
            dir.join("team/sub/SKILL.md"),
            "---\nname: My_skill\ndescription: Test\n---\nhello",
        )
        .unwrap();
        git(dir, &["add", "."]).await.unwrap();
        git(
            dir,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-qm",
                "test",
            ],
        )
        .await
        .unwrap();
        let all = skill_git_scan(dir.to_str().unwrap().into(), None)
            .await
            .unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].name, "my-skill");
        assert_eq!(all[0].body, "hello");
    }
}
