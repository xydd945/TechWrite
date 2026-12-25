//! Desktop chat history. Raw attachments, absolute source paths, model keys
//! and prompt wrappers are not added to subsequent messages or session rows.
use super::{clean_session_title, AgentConfig, SessionInfo};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Serialize, Deserialize, Debug)]
pub(super) struct Turn {
    pub question: String,
    pub answer: String,
    pub truncated: bool,
}
impl Turn {
    pub fn cost(&self) -> usize {
        self.question
            .len()
            .saturating_add(self.answer.len())
            .saturating_add(32)
    }
}

fn db_error(e: rusqlite::Error) -> String {
    format!("本地对话记录不可用，{e}")
}
fn seal(raw: &str, id: &str) -> Result<String, String> {
    crate::secret_store::seal(raw, format!("DigWriter plain chat v1/{id}").as_bytes())
}
fn unseal(raw: &str, id: &str) -> Result<String, String> {
    crate::secret_store::unseal(raw, format!("DigWriter plain chat v1/{id}").as_bytes())
}
fn scope(workspace: &Path) -> String {
    let mut name = workspace.to_string_lossy().into_owned();
    if cfg!(windows) {
        name = name.replace('\\', "/").to_lowercase();
    }
    format!("{:x}", Sha256::digest(name.as_bytes()))
}
pub(super) fn destination(config: &AgentConfig) -> String {
    format!(
        "{}\n{}",
        config.base_url.trim().trim_end_matches('/'),
        config.model_id.trim()
    )
}
pub(super) struct History {
    db: Connection,
    scope: String,
    destination: String,
}

impl History {
    pub fn open(root: &Path, workspace: &Path, config: &AgentConfig) -> Result<Self, String> {
        let db = Connection::open(root.join("chat-history-v1.sqlite3")).map_err(db_error)?;
        db.busy_timeout(std::time::Duration::from_secs(3))
            .map_err(db_error)?;
        db.execute_batch(
            "PRAGMA journal_mode=WAL;
            PRAGMA foreign_keys=ON;
            CREATE TABLE IF NOT EXISTS conversations(
              id TEXT PRIMARY KEY, scope TEXT NOT NULL, provider TEXT NOT NULL,
              title TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
              turns INTEGER NOT NULL, size INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS recent_chat ON conversations(scope, updated DESC);
            CREATE TABLE IF NOT EXISTS turns(
              seq INTEGER PRIMARY KEY, session TEXT REFERENCES conversations(id) ON DELETE CASCADE,
              request TEXT UNIQUE NOT NULL, data TEXT NOT NULL, cost INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS chat_turns ON turns(session,seq);",
        )
        .map_err(db_error)?;
        Ok(Self {
            db,
            scope: scope(workspace),
            destination: format!("{:x}", Sha256::digest(destination(config).as_bytes())),
        })
    }
    fn check(&self, id: &str, matching_model: bool) -> Result<bool, String> {
        let row: Option<(String, String)> = self
            .db
            .query_row(
                "SELECT scope,provider FROM conversations WHERE id=?",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(db_error)?;
        if let Some((owner, provider)) = row {
            if owner != self.scope {
                return Err("此会话属于另一个工作区，请切回原工程或新建对话".into());
            }
            if matching_model && self.destination != provider {
                return Err("服务地址或模型已更改，请新建对话，不会转发原会话".into());
            }
            return Ok(true);
        }
        Ok(false)
    }

    pub fn append(&mut self, id: &str, request: &str, turn: &Turn) -> Result<(), String> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let data = seal(
            &serde_json::to_string(turn).map_err(|_| "无法编码问答记录")?,
            id,
        )?;
        let new = !self.check(id, true)?;
        let tx = self.db.transaction().map_err(db_error)?;
        if new {
            let title = seal(&clean_session_title(&turn.question), id)?;
            tx.execute(
                "INSERT INTO conversations VALUES (?1,?2,?3,?4,?5,?5,0,0)",
                params![id, self.scope, self.destination, title, now],
            )
            .map_err(db_error)?;
        }
        tx.execute(
            "INSERT INTO turns (session,request,data,cost) VALUES(?,?,?,?)",
            params![id, request, data, turn.cost()],
        )
        .map_err(db_error)?;
        if tx
            .execute(
                "UPDATE conversations SET updated=?,turns=turns+1,size=size+?
            WHERE id=? AND scope=? AND provider=?",
                params![now, turn.cost() - 32, id, self.scope, self.destination],
            )
            .map_err(db_error)?
            != 1
        {
            return Err("会话已切换，未修改记录".into());
        }
        tx.commit().map_err(db_error)
    }

    /// Select only complete, contiguous previous exchanges. A budget is based
    /// on UTF-8 bytes and message overhead, not a claim of tokenizer accuracy.
    pub fn context(&self, id: &str, budget: usize) -> Result<(Vec<Turn>, usize), String> {
        if !self.check(id, true)? {
            return Ok((vec![], 0));
        }
        let count: usize = self
            .db
            .query_row("SELECT turns FROM conversations WHERE id=?", [id], |r| {
                r.get(0)
            })
            .map_err(db_error)?;
        if budget == 0 {
            return Ok((vec![], count));
        }
        let mut stmt = self
            .db
            .prepare("SELECT cost,data FROM turns WHERE session=? ORDER BY seq DESC")
            .map_err(db_error)?;
        let mut rows = stmt.query([id]).map_err(db_error)?;
        let mut out = vec![];
        let mut left = budget;
        while let Some(row) = rows.next().map_err(db_error)? {
            let cost: usize = row.get(0).map_err(db_error)?;
            if cost > left {
                break;
            }
            let blob: String = row.get(1).map_err(db_error)?;
            let data: Turn =
                serde_json::from_str(&unseal(&blob, id)?).map_err(|_| "会话记录无法解码")?;
            if data.cost() > left {
                break;
            }
            left -= data.cost();
            out.push(data);
        }
        out.reverse();
        let omitted = count.saturating_sub(out.len());
        Ok((out, omitted))
    }

    pub fn page(
        &self,
        id: &str,
        before: Option<i64>,
        limit: usize,
    ) -> Result<serde_json::Value, String> {
        if !self.check(id, false)? {
            return Err("会话不存在".into());
        }
        let mut stmt = self
            .db
            .prepare(
                "SELECT seq,data FROM turns WHERE session=? AND seq<? ORDER BY seq DESC LIMIT ?",
            )
            .map_err(db_error)?;
        let mut rows = stmt
            .query(params![id, before.unwrap_or(i64::MAX), limit + 1])
            .map_err(db_error)?;
        let mut out = Vec::new();
        let mut cursor = None;
        while let Some(row) = rows.next().map_err(db_error)? {
            let seq: i64 = row.get(0).map_err(db_error)?;
            if out.len() == limit {
                cursor = Some(seq + 1);
                break;
            }
            let blob: String = row.get(1).map_err(db_error)?;
            let turn: Turn =
                serde_json::from_str(&unseal(&blob, id)?).map_err(|_| "会话记录无法解码")?;
            out.push(turn);
        }
        out.reverse();
        Ok(
            serde_json::json!({"items":out,"before":cursor,"canContinue":self.check(id,true).is_ok()}),
        )
    }

    pub fn list(&self, offset: usize, limit: usize) -> Result<Vec<SessionInfo>, String> {
        let mut stmt = self
            .db
            .prepare(
                "SELECT id,title,created,updated,turns,size FROM conversations
            WHERE scope=? ORDER BY updated DESC,id LIMIT ? OFFSET ?",
            )
            .map_err(db_error)?;
        let mut rows = stmt
            .query(params![self.scope, limit, offset])
            .map_err(db_error)?;
        let mut items = vec![];
        while let Some(row) = rows.next().map_err(db_error)? {
            let id: String = row.get(0).map_err(db_error)?;
            let title: String = row.get(1).map_err(db_error)?;
            let title = unseal(&title, &id).unwrap_or_else(|_| "无法读取此标题".into());
            items.push(SessionInfo {
                id,
                title,
                cwd: String::new(),
                created_at: row.get(2).map_err(db_error)?,
                updated_at: row.get(3).map_err(db_error)?,
                turns: row.get(4).map_err(db_error)?,
                size: row.get(5).map_err(db_error)?,
            });
        }
        Ok(items)
    }
    pub fn rename(&self, id: &str, title: &str) -> Result<String, String> {
        let name = clean_session_title(title);
        if name.is_empty() {
            return Err("请填写会话名称".into());
        }
        if self
            .db
            .execute(
                "UPDATE conversations SET title=? WHERE id=? AND scope=?",
                params![seal(&name, id)?, id, self.scope],
            )
            .map_err(db_error)?
            == 0
        {
            return Err("会话不存在".into());
        }
        Ok(name)
    }
    pub fn delete(&self, id: &str) -> Result<(), String> {
        if self
            .db
            .execute(
                "DELETE FROM conversations WHERE id=? AND scope=?",
                params![id, self.scope],
            )
            .map_err(db_error)?
            == 0
        {
            return Err("会话不存在".into());
        }
        Ok(())
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    fn history_is_transactional_paged_bound_and_does_not_replay_attachments() {
        let dir = std::env::temp_dir().join(format!("dw-chat-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let cfg = AgentConfig::default();
        let mut db = History::open(&dir, &dir, &cfg).unwrap();
        let turn = Turn {
            question: "原理图位号".into(),
            answer: "clock".into(),
            truncated: false,
        };
        for i in 0..5 {
            db.append("id", &i.to_string(), &turn).unwrap();
        }
        assert!(db.append("id", "4", &turn).is_err());
        assert_eq!(db.list(0, 8).unwrap()[0].turns, 5);
        assert_eq!(db.context("id", turn.cost() * 2).unwrap().1, 3);
        let page = db.page("id", None, 3).unwrap();
        let next = db.page("id", page["before"].as_i64(), 3).unwrap();
        assert_eq!(next["items"].as_array().unwrap().len(), 2);
        assert!(next["before"].is_null());
        let alt = History::open(
            &dir,
            &dir,
            &AgentConfig {
                model_id: "other".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(alt.context("id", 999).is_err());
        assert_eq!(alt.page("id", None, 4).unwrap()["canContinue"], false);
        let other = History::open(&dir, Path::new("different"), &cfg).unwrap();
        assert!(other.list(0, 8).unwrap().is_empty());
        assert!(other.page("id", None, 4).is_err());
        assert!(other.delete("id").is_err());
        let raw: String = db
            .db
            .query_row("SELECT data FROM turns LIMIT 1", [], |r| r.get(0))
            .unwrap();
        assert!(!raw.contains("clock"));
        db.rename("id", "Renamed").unwrap();
        db.delete("id").unwrap();
        let remain: u64 = db
            .db
            .query_row("SELECT COUNT(*) FROM turns", [], |r| r.get(0))
            .unwrap();
        assert_eq!(remain, 0);
        drop((db, alt, other));
        std::fs::remove_file(dir.join("chat-history-v1.sqlite3")).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}
