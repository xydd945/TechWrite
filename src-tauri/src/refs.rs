//! Workspace-level reference library (SQLite).
//!
//! The library is intentionally independent of a single Markdown document:
//! items are stored once, while per-document style/locale and legacy citation
//! aliases live in `document_settings` / `document_aliases`.
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn db_path(workspace: &Path) -> PathBuf {
    workspace.join(".digwriter").join("library.db")
}

fn open(workspace: &Path) -> Result<Connection, String> {
    let dir = workspace.join(".digwriter");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建文献库目录: {e}"))?;
    let path = db_path(workspace);
    let conn = Connection::open(&path).map_err(|e| format!("无法打开文献库: {e}"))?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA foreign_keys=ON;
         PRAGMA busy_timeout=5000;",
    )
    .map_err(|e| format!("文献库初始化失败: {e}"))?;
    init_schema(&conn)?;
    Ok(conn)
}

fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS libraries (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT,
            position INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS items (
            id TEXT PRIMARY KEY,
            library_id TEXT NOT NULL DEFAULT 'default',
            type TEXT NOT NULL DEFAULT 'document',
            citation_key TEXT NOT NULL COLLATE NOCASE UNIQUE,
            data_json TEXT NOT NULL,
            title TEXT,
            author_text TEXT,
            year INTEGER,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_items_title ON items(title);
        CREATE INDEX IF NOT EXISTS idx_items_year ON items(year);
        INSERT OR IGNORE INTO libraries(id, name, description, position, created_at)
            VALUES('default', '默认文献库', '工作区默认文献库', 0, CAST(strftime('%s','now') AS INTEGER) * 1000);
        CREATE TABLE IF NOT EXISTS collections (
            id TEXT PRIMARY KEY,
            parent_id TEXT,
            name TEXT NOT NULL,
            position INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS item_collections (
            item_id TEXT NOT NULL,
            collection_id TEXT NOT NULL,
            PRIMARY KEY (item_id, collection_id)
        );
        CREATE TABLE IF NOT EXISTS tags (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL UNIQUE
        );
        CREATE TABLE IF NOT EXISTS item_tags (
            item_id TEXT NOT NULL,
            tag_id TEXT NOT NULL,
            PRIMARY KEY (item_id, tag_id)
        );
        CREATE TABLE IF NOT EXISTS attachments (
            id TEXT PRIMARY KEY,
            item_id TEXT NOT NULL,
            path TEXT NOT NULL,
            title TEXT,
            kind TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_attachments_item ON attachments(item_id);
        CREATE TABLE IF NOT EXISTS document_settings (
            doc_path TEXT PRIMARY KEY,
            style TEXT NOT NULL DEFAULT 'gb-t-7714-2015-numeric',
            locale TEXT NOT NULL DEFAULT 'zh-CN'
        );
        CREATE TABLE IF NOT EXISTS document_aliases (
            doc_path TEXT NOT NULL,
            old_key TEXT NOT NULL,
            item_id TEXT NOT NULL,
            PRIMARY KEY (doc_path, old_key)
        );
        INSERT OR IGNORE INTO meta(key, value) VALUES('schema_version', '1');",
    )
    .map_err(|e| format!("文献库建表失败: {e}"))?;
    // v1 -> v2: items.library_id (SQLite has no ADD COLUMN IF NOT EXISTS).
    let has_library = conn
        .prepare("PRAGMA table_info(items)")
        .map_err(|e| e.to_string())?
        .query_map([], |r| r.get::<_, String>(1))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?
        .iter()
        .any(|name| name == "library_id");
    if !has_library {
        conn.execute_batch(
            "ALTER TABLE items ADD COLUMN library_id TEXT NOT NULL DEFAULT 'default';
             CREATE INDEX IF NOT EXISTS idx_items_library ON items(library_id);",
        )
        .map_err(|e| format!("升级文献库失败: {e}"))?;
    }
    conn.execute_batch("CREATE INDEX IF NOT EXISTS idx_items_library ON items(library_id);")
        .map_err(|e| format!("创建文献库索引失败: {e}"))?;
    Ok(())
}

fn clean_key(value: &str) -> String {
    let key: String = value
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | ':' | '.'))
        .take(64)
        .collect();
    key
}

fn new_id() -> String {
    let seq = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    format!("itm_{:x}{:x}", now_ms(), seq)
}

fn stable_id(doc_path: &str, old_key: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(doc_path.as_bytes());
    hasher.update([0]);
    hasher.update(old_key.as_bytes());
    let digest = hasher.finalize();
    let hex: String = digest
        .iter()
        .take(10)
        .map(|b| format!("{:02x}", b))
        .collect();
    format!("itm_legacy_{}", hex)
}

fn str_field(data: &Value, names: &[&str]) -> String {
    for name in names {
        if let Some(s) = data.get(*name).and_then(|v| v.as_str()) {
            if !s.trim().is_empty() {
                return s.trim().to_string();
            }
        }
    }
    String::new()
}

fn author_text(data: &Value) -> String {
    let Some(list) = data.get("author").and_then(|v| v.as_array()) else {
        return String::new();
    };
    list.iter()
        .filter_map(|a| {
            if let Some(literal) = a.get("literal").and_then(|v| v.as_str()) {
                return Some(literal.to_string());
            }
            let family = a.get("family").and_then(|v| v.as_str()).unwrap_or("");
            let given = a.get("given").and_then(|v| v.as_str()).unwrap_or("");
            let out = match (family.is_empty(), given.is_empty()) {
                (false, false) => format!("{family}, {given}"),
                (false, true) => family.to_string(),
                (true, false) => given.to_string(),
                _ => String::new(),
            };
            if out.is_empty() { None } else { Some(out) }
        })
        .collect::<Vec<_>>()
        .join("; ")
}

fn issued_year(data: &Value) -> Option<i64> {
    data.get("issued")
        .and_then(|v| v.get("date-parts"))
        .and_then(|v| v.get(0))
        .and_then(|v| v.get(0))
        .and_then(|v| v.as_i64())
        .or_else(|| data.get("year").and_then(|v| v.as_i64()))
}

fn normalize_item(mut item: Value) -> Result<(String, String, String, Value), String> {
    let obj = item.as_object_mut().ok_or("文献条目必须是 JSON 对象")?;
    let id = obj
        .get("id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(new_id);
    let mut citation_key = obj
        .get("citationKey")
        .and_then(|v| v.as_str())
        .map(clean_key)
        .unwrap_or_default();
    if citation_key.is_empty() {
        citation_key = format!("ref{}", now_ms());
    }
    if obj.get("type").and_then(|v| v.as_str()).unwrap_or("").is_empty() {
        obj.insert("type".to_string(), json!("document"));
    }
    obj.insert("id".to_string(), json!(id));
    obj.insert("citationKey".to_string(), json!(citation_key));
    let data_json = serde_json::to_string(&item).map_err(|e| e.to_string())?;
    Ok((id, citation_key, data_json, item))
}

fn indexed_columns(item: &Value) -> (String, String, Option<i64>) {
    (str_field(item, &["title", "name"]), author_text(item), issued_year(item))
}

fn library_id_of(item: &Value) -> String {
    item.get("libraryId")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("default")
        .to_string()
}

fn insert_or_update_item(
    conn: &Connection,
    id: &str,
    citation_key: &str,
    item: &Value,
    created_at: Option<u64>,
) -> Result<(), String> {
    let (title, authors, year) = indexed_columns(item);
    let library_id = library_id_of(item);
    let mut stored = item.clone();
    if let Some(obj) = stored.as_object_mut() {
        obj.insert("libraryId".to_string(), json!(library_id));
    }
    let data_json = serde_json::to_string(&stored).map_err(|e| e.to_string())?;
    let now = now_ms();
    conn.execute(
        "INSERT INTO items(id, library_id, type, citation_key, data_json, title, author_text, year, created_at, updated_at)
         VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(id) DO UPDATE SET
            library_id=excluded.library_id,
            type=excluded.type,
            citation_key=excluded.citation_key,
            data_json=excluded.data_json,
            title=excluded.title,
            author_text=excluded.author_text,
            year=excluded.year,
            updated_at=excluded.updated_at",
        params![
            id,
            library_id,
            item.get("type").and_then(|v| v.as_str()).unwrap_or("document"),
            citation_key,
            data_json,
            title,
            authors,
            year,
            created_at.unwrap_or(now),
            now
        ],
    )
    .map_err(|e| {
        if e.to_string().to_lowercase().contains("unique") {
            format!("citation key 已存在: {citation_key}")
        } else {
            format!("保存文献失败: {e}")
        }
    })?;
    Ok(())
}

pub fn bootstrap(workspace: &Path) -> Result<Value, String> {
    let mut conn = open(workspace)?;
    let migration = if migrated(&conn)? {
        json!({ "ran": false, "items": 0, "errors": [] })
    } else {
        migrate_legacy(&mut conn, workspace)?
    };
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM items", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    Ok(json!({
        "path": db_path(workspace).to_string_lossy(),
        "items": count,
        "migration": migration
    }))
}

fn migrated(conn: &Connection) -> Result<bool, String> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM meta WHERE key='legacy_migrated_at')",
        [],
        |r| r.get(0),
    )
    .map_err(|e| e.to_string())
}

fn migrate_legacy(conn: &mut Connection, workspace: &Path) -> Result<Value, String> {
    let sidecars = collect_sources(workspace, Source::Sidecar);
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    // Another open may have finished the migration during our directory scan.
    if migrated(&tx)? {
        return Ok(json!({ "ran": false, "items": 0, "errors": [] }));
    }
    let mut imported = 0usize;
    let mut errors: Vec<String> = Vec::new();
    for sidecar in sidecars {
        let raw = match fs::read_to_string(&sidecar) {
            Ok(v) => v,
            Err(e) => {
                errors.push(format!("{}: {e}", sidecar.to_string_lossy()));
                continue;
            }
        };
        let value: Value = match serde_json::from_str(&raw) {
            Ok(v) => v,
            Err(e) => {
                errors.push(format!("{}: {e}", sidecar.to_string_lossy()));
                continue;
            }
        };
        let entries = value
            .get("entries")
            .and_then(|v| v.as_array())
            .cloned()
            .or_else(|| value.as_array().cloned())
            .unwrap_or_default();
        let doc_path = sidecar
            .to_string_lossy()
            .trim_end_matches(".refs.json")
            .to_string()
            + ".md";
        for entry in entries {
            let old_key = entry
                .get("key")
                .and_then(|v| v.as_str())
                .map(clean_key)
                .unwrap_or_default();
            if old_key.is_empty() {
                continue;
            }
            let text = entry.get("text").and_then(|v| v.as_str()).unwrap_or("").trim();
            if text.is_empty() {
                continue;
            }
            let existing: Option<String> = tx
                .query_row(
                    "SELECT item_id FROM document_aliases WHERE doc_path=?1 AND old_key=?2",
                    params![doc_path, old_key],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?;
            if existing.is_some() {
                continue;
            }
            let id = stable_id(&doc_path, &old_key);
            let mut key = old_key.clone();
            let mut suffix = 2;
            loop {
                let taken: Option<String> = tx
                    .query_row(
                        "SELECT id FROM items WHERE citation_key=?1 AND id<>?2",
                        params![key, id],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(|e| e.to_string())?;
                if taken.is_none() {
                    break;
                }
                key = format!("{}-{}", old_key, suffix);
                suffix += 1;
            }
            let item = json!({
                "id": id,
                "type": "document",
                "citationKey": key,
                "title": text,
                "note": "migrated from .refs.json"
            });
            insert_or_update_item(&tx, &id, &key, &item, Some(now_ms()))?;
            tx.execute(
                "INSERT OR IGNORE INTO document_aliases(doc_path, old_key, item_id) VALUES(?1, ?2, ?3)",
                params![doc_path, old_key, id],
            )
            .map_err(|e| e.to_string())?;
            imported += 1;
        }
        tx.execute(
            "INSERT OR IGNORE INTO document_settings(doc_path, style, locale) VALUES(?1, 'gb-t-7714-2015-numeric', 'zh-CN')",
            params![doc_path],
        )
        .ok();
    }
    tx.execute(
        "INSERT INTO meta(key, value) VALUES('legacy_migrated_at', ?1)",
        params![now_ms().to_string()],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(json!({ "ran": true, "items": imported, "errors": errors }))
}

#[derive(Clone, Copy)]
enum Source {
    Sidecar,
    Markdown,
}

// read_dir already gives us a file type on Windows. Calling path.is_dir()
// on every cache entry instead used to open hundreds of thousands of handles.
fn collect_sources(root: &Path, source: Source) -> Vec<PathBuf> {
    let mut pending = vec![root.to_owned()];
    let mut files = Vec::new();
    while let Some(dir) = pending.pop() {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_symlink() {
                continue;
            }
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if kind.is_dir() {
                // Preserve legacy user folders such as .notes. Skip generated
                // caches, VCS metadata and junctions (including cycles).
                let lower = name.to_ascii_lowercase();
                if matches!(
                    lower.as_str(),
                    ".git"
                        | ".svn"
                        | ".hg"
                        | ".digwriter"
                        | ".tmp"
                        | ".cache"
                        | "node_modules"
                        | "target"
                        | "dist"
                        | "__pycache__"
                ) || lower.starts_with(".tmp-")
                    || (matches!(source, Source::Markdown) && lower == "build")
                {
                    continue;
                }
                if entry
                    .metadata()
                    .is_ok_and(|m| !crate::workspace_index::linked(&m))
                {
                    pending.push(entry.path());
                }
            } else if kind.is_file()
                && match source {
                    Source::Sidecar => name.ends_with(".refs.json"),
                    Source::Markdown => name
                        .rsplit_once('.')
                        .is_some_and(|(_, ext)| ext.eq_ignore_ascii_case("md")),
                }
            {
                files.push(entry.path());
            }
        }
    }
    files.sort_unstable();
    files
}

pub fn list(
    workspace: &Path,
    query: &str,
    collection_id: &str,
    library_id: &str,
) -> Result<Value, String> {
    let conn = open(workspace)?;
    let query = query.trim();
    let collection_id = collection_id.trim();
    let library_id = library_id.trim();
    let mut sql = String::from(
        "SELECT i.data_json FROM items i
         WHERE (?1 = '' OR i.citation_key LIKE ?2 OR i.title LIKE ?2 OR i.author_text LIKE ?2)",
    );
    if !collection_id.is_empty() {
        sql.push_str(" AND EXISTS(SELECT 1 FROM item_collections ic WHERE ic.item_id=i.id AND ic.collection_id=?3)");
    }
    if !library_id.is_empty() {
        sql.push_str(" AND i.library_id=?4");
    }
    sql.push_str(" ORDER BY COALESCE(i.year, 0) DESC, i.citation_key COLLATE NOCASE ASC LIMIT 5000");
    let like = format!("%{query}%");
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let map_row = |row: &rusqlite::Row<'_>| -> rusqlite::Result<String> { row.get(0) };
    let rows: Vec<String> = match (collection_id.is_empty(), library_id.is_empty()) {
        (true, true) => stmt
            .query_map(params![query, like], map_row)
            .map_err(|e| e.to_string())?
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?,
        (false, true) => stmt
            .query_map(params![query, like, collection_id], map_row)
            .map_err(|e| e.to_string())?
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?,
        (true, false) => stmt
            .query_map(params![query, like, "", library_id], map_row)
            .map_err(|e| e.to_string())?
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?,
        (false, false) => stmt
            .query_map(params![query, like, collection_id, library_id], map_row)
            .map_err(|e| e.to_string())?
            .collect::<Result<_, _>>()
            .map_err(|e| e.to_string())?,
    };
    let items: Vec<Value> = rows
        .iter()
        .filter_map(|s| serde_json::from_str(s).ok())
        .collect();
    Ok(json!({ "items": items }))
}

pub fn upsert(workspace: &Path, item: Value) -> Result<Value, String> {
    let (id, key, _, normalized) = normalize_item(item)?;
    let conn = open(workspace)?;
    insert_or_update_item(&conn, &id, &key, &normalized, None)?;
    Ok(json!({ "item": normalized }))
}

pub fn delete(workspace: &Path, id: &str) -> Result<(), String> {
    let conn = open(workspace)?;
    conn.execute("DELETE FROM items WHERE id=?1", params![id])
        .map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM document_aliases WHERE item_id=?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn collections(workspace: &Path) -> Result<Value, String> {
    let conn = open(workspace)?;
    let mut stmt = conn
        .prepare("SELECT id, parent_id, name, position FROM collections ORDER BY position, name")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "parentId": r.get::<_, Option<String>>(1)?,
                "name": r.get::<_, String>(2)?,
                "position": r.get::<_, i64>(3)?
            }))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(json!({ "collections": rows }))
}

pub fn libraries(workspace: &Path) -> Result<Value, String> {
    let conn = open(workspace)?;
    let mut stmt = conn
        .prepare(
            "SELECT l.id, l.name, l.description, l.position,
                    (SELECT COUNT(*) FROM items i WHERE i.library_id=l.id)
             FROM libraries l ORDER BY l.position, l.name",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "name": r.get::<_, String>(1)?,
                "description": r.get::<_, Option<String>>(2)?,
                "position": r.get::<_, i64>(3)?,
                "count": r.get::<_, i64>(4)?
            }))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(json!({ "libraries": rows }))
}

pub fn library_create(workspace: &Path, name: &str) -> Result<Value, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("文献库名称不能为空".into());
    }
    let conn = open(workspace)?;
    let id = format!("lib_{:x}", now_ms());
    let pos: i64 = conn
        .query_row("SELECT COALESCE(MAX(position), -1) + 1 FROM libraries", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO libraries(id, name, description, position, created_at) VALUES(?1, ?2, NULL, ?3, ?4)",
        params![id, name, pos, now_ms()],
    )
    .map_err(|e| e.to_string())?;
    Ok(json!({ "library": { "id": id, "name": name, "position": pos, "count": 0 } }))
}

pub fn library_rename(workspace: &Path, id: &str, name: &str) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("文献库名称不能为空".into());
    }
    let conn = open(workspace)?;
    conn.execute("UPDATE libraries SET name=?2 WHERE id=?1", params![id, name])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn library_delete(workspace: &Path, id: &str) -> Result<(), String> {
    if id == "default" {
        return Err("默认文献库不能删除".into());
    }
    let conn = open(workspace)?;
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM items WHERE library_id=?1", params![id], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if count > 0 {
        return Err("文献库非空，请先删除或移动其中的文献".into());
    }
    conn.execute("DELETE FROM libraries WHERE id=?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn citation_key_in_part(part: &str, key: &str) -> bool {
    let target = key.trim().to_lowercase();
    let chars: Vec<char> = part.chars().collect();
    for i in 0..chars.len() {
        if chars[i] != '@' {
            continue;
        }
        let mut start = i + 1;
        if start < chars.len() && chars[start] == '-' {
            start += 1;
        }
        let mut end = start;
        while end < chars.len() {
            let c = chars[end];
            let cp = c as u32;
            if c.is_alphanumeric() || matches!(c, '_' | ':' | '.' | '-') || (0x4e00..=0x9fff).contains(&cp) {
                end += 1;
            } else {
                break;
            }
        }
        let found: String = chars[start..end].iter().collect();
        if found.to_lowercase() == target {
            return true;
        }
    }
    false
}

fn strip_key_from_cluster(content: &str, key: &str) -> Option<String> {
    let parts: Vec<&str> = content.split(';').collect();
    let mut kept = Vec::new();
    let mut removed = false;
    for part in parts {
        if citation_key_in_part(part, key) {
            removed = true;
        } else {
            kept.push(part);
        }
    }
    if !removed {
        return None;
    }
    if kept.iter().all(|p| p.trim().is_empty()) {
        Some(String::new())
    } else {
        Some(format!("[{}]", kept.join(";")))
    }
}

fn remove_citation_key_in_text(text: &str, key: &str) -> (String, usize) {
    let mut out = String::new();
    let mut removed = 0usize;
    let mut in_fence = false;
    for line in text.split_inclusive('\n') {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            out.push_str(line);
            continue;
        }
        if in_fence {
            out.push_str(line);
            continue;
        }
        let chars: Vec<char> = line.chars().collect();
        let mut i = 0usize;
        let mut last = 0usize;
        while i < chars.len() {
            if chars[i] == '[' && (i == 0 || chars[i - 1] != '!') {
                let mut end = i + 1;
                while end < chars.len() && chars[end] != ']' && chars[end] != '\n' {
                    end += 1;
                }
                if end < chars.len() && chars[end] == ']' {
                    let content: String = chars[i + 1..end].iter().collect();
                    if content.contains('@') {
                        if let Some(repl) = strip_key_from_cluster(&content, key) {
                            out.extend(chars[last..i].iter());
                            out.push_str(&repl);
                            removed += 1;
                            i = end + 1;
                            last = i;
                            continue;
                        }
                    }
                }
            }
            i += 1;
        }
        out.extend(chars[last..].iter());
    }
    (out, removed)
}

pub fn remove_citations(workspace: &Path, key: &str) -> Result<Value, String> {
    let key = key.trim();
    if key.is_empty() {
        return Err("citation key 为空".into());
    }
    let files = collect_sources(workspace, Source::Markdown);
    let mut documents = 0usize;
    let mut removed = 0usize;
    for path in files {
        let Ok(text) = fs::read_to_string(&path) else { continue; };
        let (next, count) = remove_citation_key_in_text(&text, key);
        if count > 0 {
            crate::document_io::checked(&path, &next, &text, false)
                .map_err(|e| format!("写入 {} 失败: {e}", path.to_string_lossy()))?;
            documents += 1;
            removed += count;
        }
    }
    Ok(json!({ "documents": documents, "removed": removed }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignores_cache_and_links_but_migrates_real_documents_once() {
        let root = std::env::temp_dir().join(format!("digwriter-refs-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        let dir = root.join("workspace");
        let raw = r#"{"entries":[{"key":"ref42","text":"Hardware manual"}]}"#;
        for name in [
            "manual",
            ".git/objects",
            ".tmp-workbench/profiles/Cache",
            "node_modules/a",
            "target/debug",
        ] {
            let child = dir.join(name);
            fs::create_dir_all(&child).unwrap();
            fs::write(child.join("index.refs.json"), raw).unwrap();
            fs::write(child.join("index.md"), "see [@ref42]").unwrap();
        }
        let outside = root.join("external");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("private.refs.json"), raw).unwrap();
        fs::write(outside.join("private.md"), "see [@ref42]").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, dir.join("linked")).unwrap();
        #[cfg(windows)]
        {
            // Creating symlinks is optional for a non-elevated Windows account.
            let _ = std::os::windows::fs::symlink_dir(&outside, dir.join("linked"));
        }
        let first = bootstrap(&dir).unwrap();
        let second = bootstrap(&dir).unwrap();
        let edits = remove_citations(&dir, "ref42").unwrap();
        let clean = fs::read_to_string(dir.join("manual/index.md")).unwrap();
        let cached =
            fs::read_to_string(dir.join(".tmp-workbench/profiles/Cache/index.md")).unwrap();
        let untouched = fs::read_to_string(outside.join("private.md")).unwrap();
        fs::remove_dir_all(root).unwrap();
        assert_eq!(first["migration"]["items"], 1);
        assert_eq!(second["migration"]["ran"], false);
        assert_eq!(second["items"], 1);
        assert_eq!(edits["documents"], 1);
        assert!(!clean.contains("ref42"));
        assert_eq!(cached, "see [@ref42]");
        assert_eq!(untouched, "see [@ref42]");
    }

    #[test]
    fn bootstrap_list_upsert_delete() {
        let dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("refs-test-{}-{}", std::process::id(), now_ms()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("legacy.refs.json"),
            serde_json::to_string(&json!({
                "entries": [{ "key": "1", "text": "Author. Title. 2024." }]
            }))
            .unwrap(),
        )
        .unwrap();

        let boot = bootstrap(&dir).unwrap();
        assert_eq!(boot["items"], 1);
        assert_eq!(boot["migration"]["ran"], true);

        let listed = list(&dir, "", "", "").unwrap();
        assert_eq!(listed["items"].as_array().unwrap().len(), 1);

        let item = json!({
            "id": "new1",
            "type": "article-journal",
            "citationKey": "doe2024",
            "title": "A reference",
            "author": [{ "family": "Doe", "given": "Jane" }],
            "issued": { "date-parts": [[2024]] }
        });
        upsert(&dir, item).unwrap();
        assert_eq!(list(&dir, "Doe", "", "").unwrap()["items"].as_array().unwrap().len(), 1);
        assert_eq!(list(&dir, "", "", "").unwrap()["items"].as_array().unwrap().len(), 2);

        delete(&dir, "new1").unwrap();
        assert_eq!(list(&dir, "", "", "").unwrap()["items"].as_array().unwrap().len(), 1);
        let _ = fs::remove_dir_all(&dir);
    }
}
