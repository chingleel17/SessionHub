//! OpenCode 儲存格式辨識與 2.x（V2）SQLite 的唯讀讀取層。
//!
//! V2 欄位的解讀集中在此模組；格式依 Windows OpenCode 2.3.2 實際產物驗證
//! （見 `tests/fixtures/opencode_v2/`），未驗證的結構一律回報錯誤而非猜測。

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::{Connection, OpenFlags};
use serde_json::Value;

use crate::types::{
    OpencodeMessage, OpencodeMessageTime, OpencodeTokens, OPENCODE_V2_SESSION_SEGMENT,
};

const OPENCODE_DB_FILE: &str = "opencode.db";
const OPENCODE_V2_SESSION_TABLE: &str = "session_v2";
const MESSAGE_TYPE_USER: &str = "user";
const MESSAGE_TYPE_ASSISTANT: &str = "assistant";
const CONTENT_TYPE_TEXT: &str = "text";
const CONTENT_TYPE_TOOL: &str = "tool";
const DB_BUSY_TIMEOUT: Duration = Duration::from_millis(500);

/// V2 讀取必要的資料表與欄位；缺少任一項即視為不完整結構。
const REQUIRED_V2_COLUMNS: &[(&str, &[&str])] = &[
    (
        OPENCODE_V2_SESSION_TABLE,
        &[
            "id",
            "project_id",
            "directory",
            "title",
            "time_created",
            "time_updated",
            "time_archived",
            "summary_additions",
            "summary_deletions",
            "summary_files",
        ],
    ),
    (
        "session_message",
        &[
            "id",
            "session_id",
            "type",
            "seq",
            "time_created",
            "time_updated",
            "data",
        ],
    ),
    ("project", &["id", "worktree"]),
];

/// 選定 OpenCode 根目錄的儲存格式
pub(crate) enum OpencodeStorage {
    /// 沒有 `opencode.db`，或 DB 不是可辨識的 SQLite 格式但存在舊 JSON storage
    LegacyJson,
    V1(Connection),
    V2(Connection),
}

pub(crate) fn opencode_db_path(opencode_root: &Path) -> PathBuf {
    opencode_root.join(OPENCODE_DB_FILE)
}

fn table_names(connection: &Connection) -> Result<HashSet<String>, String> {
    let mut statement = connection
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .map_err(|error| format!("failed to inspect OpenCode db tables: {error}"))?;
    let names = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|error| format!("failed to inspect OpenCode db tables: {error}"))?
        .collect::<Result<HashSet<_>, _>>()
        .map_err(|error| format!("failed to read OpenCode db tables: {error}"))?;
    Ok(names)
}

fn ensure_v2_columns(connection: &Connection) -> Result<(), String> {
    for (table, required) in REQUIRED_V2_COLUMNS {
        let mut statement = connection
            .prepare(&format!("PRAGMA table_info(\"{table}\")"))
            .map_err(|error| format!("failed to inspect OpenCode V2 table {table}: {error}"))?;
        let columns = statement
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|error| format!("failed to inspect OpenCode V2 table {table}: {error}"))?
            .collect::<Result<HashSet<_>, _>>()
            .map_err(|error| format!("failed to read OpenCode V2 table {table}: {error}"))?;
        if let Some(missing) = required.iter().find(|column| !columns.contains(**column)) {
            return Err(format!(
                "OpenCode V2 storage is incomplete: {table}.{missing} is missing"
            ));
        }
    }
    Ok(())
}

/// 以唯讀連線辨識 OpenCode 儲存格式；不使用 immutable 模式，以正常讀取 WAL。
pub(crate) fn open_opencode_storage(opencode_root: &Path) -> Result<OpencodeStorage, String> {
    let db_path = opencode_db_path(opencode_root);
    let exists = db_path
        .try_exists()
        .map_err(|error| format!("failed to inspect {}: {error}", db_path.display()))?;
    if !exists {
        return Ok(OpencodeStorage::LegacyJson);
    }

    let connection = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|error| format!("failed to open OpenCode db {}: {error}", db_path.display()))?;
    connection
        .busy_timeout(DB_BUSY_TIMEOUT)
        .map_err(|error| format!("failed to configure OpenCode db: {error}"))?;
    let tables = table_names(&connection)?;
    if tables.contains(OPENCODE_V2_SESSION_TABLE) {
        ensure_v2_columns(&connection)?;
        return Ok(OpencodeStorage::V2(connection));
    }
    if tables.contains("session") && tables.contains("project") {
        return Ok(OpencodeStorage::V1(connection));
    }
    if opencode_root.join("storage").join("session").is_dir() {
        return Ok(OpencodeStorage::LegacyJson);
    }
    Err(format!(
        "unsupported OpenCode db structure: {}",
        db_path.display()
    ))
}

/// 開啟並確認為 V2 來源；來源已切換為其他格式時回報錯誤。
pub(crate) fn open_opencode_v2(opencode_root: &Path) -> Result<Connection, String> {
    match open_opencode_storage(opencode_root)? {
        OpencodeStorage::V2(connection) => Ok(connection),
        _ => Err(format!(
            "OpenCode source is no longer V2: {}",
            opencode_root.display()
        )),
    }
}

pub(crate) fn v2_session_dir(opencode_root: &Path, session_id: &str) -> PathBuf {
    opencode_root
        .join("storage")
        .join(OPENCODE_V2_SESSION_SEGMENT)
        .join(session_id)
}

/// 由 V2 `session_dir` 取回 OpenCode 根目錄與 session ID；非 V2 路徑回傳 None。
pub(crate) fn v2_session_location(session_dir: &Path) -> Option<(PathBuf, String)> {
    let session_id = session_dir.file_name()?.to_str()?.to_string();
    let segment = session_dir.parent()?;
    if segment.file_name()?.to_str()? != OPENCODE_V2_SESSION_SEGMENT {
        return None;
    }
    let root = segment.parent()?.parent()?.to_path_buf();
    Some((root, session_id))
}

/// 將 `/` 與 `\` 混用的路徑轉為平台原生分隔符，供路徑比對使用。
fn native_path(path: &str) -> String {
    Path::new(path)
        .components()
        .collect::<PathBuf>()
        .to_string_lossy()
        .to_string()
}

pub(crate) struct OpencodeV2SessionRow {
    pub(crate) id: String,
    pub(crate) title: Option<String>,
    pub(crate) directory: Option<String>,
    pub(crate) worktree: Option<String>,
    pub(crate) created_ms: i64,
    pub(crate) updated_ms: i64,
    pub(crate) archived_ms: Option<i64>,
    pub(crate) summary_additions: Option<i64>,
    pub(crate) summary_deletions: Option<i64>,
    pub(crate) summary_files: Option<i64>,
    pub(crate) has_events: bool,
}

/// 於單一讀取快照內取得所有 V2 session。
pub(crate) fn read_v2_sessions(
    connection: &Connection,
) -> Result<Vec<OpencodeV2SessionRow>, String> {
    let snapshot = connection
        .unchecked_transaction()
        .map_err(|error| format!("failed to read OpenCode V2 snapshot: {error}"))?;
    let mut statement = snapshot
        .prepare(
            "
            SELECT
              s.id, s.title, s.directory, s.time_created, s.time_updated, s.time_archived,
              s.summary_additions, s.summary_deletions, s.summary_files, p.worktree,
              EXISTS(
                SELECT 1 FROM session_message m
                WHERE m.session_id = s.id AND m.type IN ('user', 'assistant')
              )
            FROM session_v2 s
            LEFT JOIN project p ON p.id = s.project_id
            ORDER BY s.time_updated DESC, s.id ASC
            ",
        )
        .map_err(|error| format!("failed to prepare OpenCode V2 session query: {error}"))?;
    let rows = statement
        .query_map([], |row| {
            Ok(OpencodeV2SessionRow {
                id: row.get(0)?,
                title: row
                    .get::<_, Option<String>>(1)?
                    .filter(|title| !title.trim().is_empty()),
                // 與 V1 相同，保留 OpenCode 記錄的原始路徑字串
                directory: row
                    .get::<_, Option<String>>(2)?
                    .filter(|path| !path.is_empty()),
                worktree: row
                    .get::<_, Option<String>>(9)?
                    .filter(|path| !path.is_empty()),
                created_ms: row.get(3)?,
                updated_ms: row.get(4)?,
                archived_ms: row.get(5)?,
                summary_additions: row.get(6)?,
                summary_deletions: row.get(7)?,
                summary_files: row.get(8)?,
                has_events: row.get::<_, i64>(10)? != 0,
            })
        })
        .map_err(|error| format!("failed to query OpenCode V2 sessions: {error}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("failed to read OpenCode V2 session row: {error}"))?;
    Ok(rows)
}

pub(crate) fn v2_max_cursor(connection: &Connection) -> Result<i64, String> {
    connection
        .query_row(
            "SELECT COALESCE(MAX(time_updated), 0) FROM session_v2",
            [],
            |row| row.get(0),
        )
        .map_err(|error| format!("failed to query OpenCode V2 max cursor: {error}"))
}

pub(crate) fn v2_session_exists(connection: &Connection, session_id: &str) -> Result<bool, String> {
    connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM session_v2 WHERE id = ?1)",
            [session_id],
            |row| row.get::<_, i64>(0),
        )
        .map(|value| value != 0)
        .map_err(|error| format!("failed to look up OpenCode V2 session: {error}"))
}

/// session 訊息的異動指紋（最大更新時間與筆數），供統計與用量快取失效判斷。
pub(crate) fn v2_messages_fingerprint(
    connection: &Connection,
    session_id: &str,
) -> Result<(i64, i64), String> {
    connection
        .query_row(
            "SELECT COALESCE(MAX(time_updated), 0), COUNT(*) FROM session_message WHERE session_id = ?1",
            [session_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|error| format!("failed to query OpenCode V2 message state: {error}"))
}

// ── V2 來源寫入防護 ──────────────────────────────────────────────────────────

/// 寫入命令遭拒的錯誤碼：V2 來源唯讀
pub(crate) const READ_ONLY_SOURCE_ERROR: &str = "session-source:read-only";

/// 封存、解除封存、刪除等寫入命令的後端防護：目標為 V2 對話時拒絕。
///
/// 這些命令本身只寫入 Copilot storage，從不修改 OpenCode 資料；此防護讓直接呼叫命令時
/// 也明確回報 V2 唯讀，而非誤報對話不存在。V2 查詢失敗時無法確認，同樣拒絕。
pub(crate) fn ensure_session_source_writable(
    opencode_root: Option<&Path>,
    session_id: &str,
) -> Result<(), String> {
    let Some(opencode_root) = opencode_root else {
        return Ok(());
    };
    match open_opencode_storage(opencode_root) {
        Ok(OpencodeStorage::V2(connection)) => match v2_session_exists(&connection, session_id) {
            Ok(false) => Ok(()),
            _ => Err(READ_ONLY_SOURCE_ERROR.to_string()),
        },
        _ => Ok(()),
    }
}

// ── V2 續接前檢查 ────────────────────────────────────────────────────────────

/// 續接檢查失敗的錯誤碼；前端據此顯示對應的修正提示
pub(crate) const RESUME_ERROR_SOURCE_UNAVAILABLE: &str = "opencode-v2-resume:source-unavailable";
pub(crate) const RESUME_ERROR_SESSION_MISSING: &str = "opencode-v2-resume:session-missing";
pub(crate) const RESUME_ERROR_CLI_MISMATCH: &str = "opencode-v2-resume:cli-mismatch";
pub(crate) const RESUME_ERROR_SOURCE_MISMATCH: &str = "opencode-v2-resume:source-mismatch";
const MIN_V2_CLI_MAJOR: u32 = 2;

/// 有效 OpenCode CLI 的 `--version` 與 `debug paths` 輸出
pub(crate) struct OpencodeCliProbe {
    pub(crate) version: String,
    pub(crate) paths: String,
}

/// 解析 `opencode v2.3.2` 或 `1.19.6` 形式的主版號
pub(crate) fn parse_opencode_major(version: &str) -> Option<u32> {
    version.split_whitespace().find_map(|token| {
        token
            .trim_start_matches('v')
            .split('.')
            .next()?
            .parse()
            .ok()
    })
}

/// 解析 `debug paths` 的 `db <路徑>` 行
pub(crate) fn parse_opencode_db_path(paths: &str) -> Option<PathBuf> {
    paths.lines().find_map(|line| {
        let rest = line.trim_start().strip_prefix("db")?;
        rest.starts_with(char::is_whitespace)
            .then(|| PathBuf::from(rest.trim()))
            .filter(|path| !path.as_os_str().is_empty())
    })
}

fn same_path(left: &Path, right: &Path) -> bool {
    if let (Ok(left), Ok(right)) = (left.canonicalize(), right.canonicalize()) {
        return left == right;
    }
    let normalize = |path: &Path| native_path(&path.to_string_lossy()).to_lowercase();
    normalize(left) == normalize(right)
}

/// 續接前確認：選定來源若為 V2，對話 ID 須仍存在，且有效 CLI 為 2.x 並使用同一個資料庫。
///
/// V2 的 `--session` 遇到不存在的 ID 會建立新對話，因此任何一項無法確認都拒絕啟動。
/// 非 V2 來源維持既有行為，不執行探測。
pub(crate) fn verify_opencode_resume_source(
    opencode_root: &Path,
    session_id: &str,
    probe: impl FnOnce() -> Result<OpencodeCliProbe, String>,
) -> Result<(), String> {
    let connection = match open_opencode_storage(opencode_root) {
        Ok(OpencodeStorage::V2(connection)) => connection,
        Ok(_) => return Ok(()),
        Err(_) => return Err(RESUME_ERROR_SOURCE_UNAVAILABLE.to_string()),
    };
    if !v2_session_exists(&connection, session_id)
        .map_err(|_| RESUME_ERROR_SOURCE_UNAVAILABLE.to_string())?
    {
        return Err(RESUME_ERROR_SESSION_MISSING.to_string());
    }
    drop(connection);

    let probe = probe().map_err(|_| RESUME_ERROR_CLI_MISMATCH.to_string())?;
    if parse_opencode_major(&probe.version).is_none_or(|major| major < MIN_V2_CLI_MAJOR) {
        return Err(RESUME_ERROR_CLI_MISMATCH.to_string());
    }
    match parse_opencode_db_path(&probe.paths) {
        Some(db_path) if same_path(&db_path, &opencode_db_path(opencode_root)) => Ok(()),
        _ => Err(RESUME_ERROR_SOURCE_MISMATCH.to_string()),
    }
}

/// `session_message` 的一筆持久化訊息
pub(crate) struct OpencodeV2Message {
    pub(crate) id: String,
    pub(crate) kind: String,
    pub(crate) data: Value,
}

pub(crate) fn read_v2_messages(
    connection: &Connection,
    session_id: &str,
) -> Result<Vec<OpencodeV2Message>, String> {
    let mut statement = connection
        .prepare(
            "SELECT id, type, data FROM session_message WHERE session_id = ?1 ORDER BY seq ASC",
        )
        .map_err(|error| format!("failed to prepare OpenCode V2 message query: {error}"))?;
    let rows = statement
        .query_map([session_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|error| format!("failed to query OpenCode V2 messages: {error}"))?;
    let mut messages = Vec::new();
    for row in rows {
        let (id, kind, data) =
            row.map_err(|error| format!("failed to read OpenCode V2 message: {error}"))?;
        let data = serde_json::from_str::<Value>(&data)
            .map_err(|error| format!("failed to parse OpenCode V2 message {id}: {error}"))?;
        messages.push(OpencodeV2Message { id, kind, data });
    }
    Ok(messages)
}

fn content_items<'a>(
    message: &'a OpencodeV2Message,
    kind: &'a str,
) -> impl Iterator<Item = &'a Value> {
    message
        .data
        .get("content")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(move |item| item.get("type").and_then(Value::as_str) == Some(kind))
}

impl OpencodeV2Message {
    /// 使用者與助理的對話文字；工具輸入輸出與推理內容不列入。
    pub(crate) fn conversation_texts(&self) -> Vec<String> {
        let texts: Vec<&str> = match self.kind.as_str() {
            MESSAGE_TYPE_USER => self
                .data
                .get("text")
                .and_then(Value::as_str)
                .into_iter()
                .collect(),
            MESSAGE_TYPE_ASSISTANT => content_items(self, CONTENT_TYPE_TEXT)
                .filter_map(|item| item.get("text").and_then(Value::as_str))
                .collect(),
            _ => Vec::new(),
        };
        texts
            .into_iter()
            .filter(|text| !text.trim().is_empty())
            .map(str::to_string)
            .collect()
    }

    pub(crate) fn tool_names(&self) -> Vec<String> {
        if self.kind != MESSAGE_TYPE_ASSISTANT {
            return Vec::new();
        }
        content_items(self, CONTENT_TYPE_TOOL)
            .map(|item| {
                item.get("name")
                    .and_then(Value::as_str)
                    .filter(|name| !name.is_empty())
                    .unwrap_or("unknown")
                    .to_string()
            })
            .collect()
    }

    /// 映射為既有統計型別；僅使用者與助理訊息，模型與時間只取訊息本身的紀錄。
    pub(crate) fn to_stats_message(&self, session_id: &str) -> Option<OpencodeMessage> {
        if self.kind != MESSAGE_TYPE_USER && self.kind != MESSAGE_TYPE_ASSISTANT {
            return None;
        }
        let time = self.data.get("time");
        let model = self.data.get("model");
        let text_field = |value: Option<&Value>, key: &str| {
            value
                .and_then(|value| value.get(key))
                .and_then(Value::as_str)
                .filter(|text| !text.is_empty())
                .map(str::to_string)
        };
        Some(OpencodeMessage {
            id: self.id.clone(),
            session_id: Some(session_id.to_string()),
            role: self.kind.clone(),
            time: time.map(|time| OpencodeMessageTime {
                created: time.get("created").and_then(Value::as_i64),
                completed: time.get("completed").and_then(Value::as_i64),
            }),
            model_id: text_field(model, "id"),
            provider_id: text_field(model, "providerID"),
            cost: self.data.get("cost").and_then(Value::as_f64),
            tokens: self
                .data
                .get("tokens")
                .and_then(|tokens| serde_json::from_value::<OpencodeTokens>(tokens.clone()).ok()),
            metadata: None,
        })
    }
}

#[cfg(test)]
pub(crate) mod tests;
