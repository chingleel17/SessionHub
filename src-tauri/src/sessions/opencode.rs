use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OpenFlags};

use crate::db::read_session_meta;
use crate::types::*;

use super::opencode_v2::{
    open_opencode_storage, open_opencode_v2, read_v2_messages, read_v2_sessions, v2_max_cursor,
    v2_session_dir, v2_session_location, OpencodeStorage,
};

/// 將 unix timestamp（毫秒）轉換為 ISO 8601 字串
pub(crate) fn unix_ms_to_iso8601(timestamp_ms: i64) -> Option<String> {
    let timestamp_secs = timestamp_ms / 1000;
    let nanos = ((timestamp_ms % 1000) * 1_000_000) as u32;

    chrono::DateTime::from_timestamp(timestamp_secs, nanos)
        .map(|datetime| datetime.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
}

fn message_dir_for_session(opencode_root: &Path, session_id: &str) -> PathBuf {
    opencode_root
        .join("storage")
        .join("message")
        .join(session_id)
}

fn summary_count(
    additions: Option<i64>,
    deletions: Option<i64>,
    files: Option<i64>,
) -> Option<u32> {
    let total = additions.unwrap_or(0) + deletions.unwrap_or(0) + files.unwrap_or(0);
    if total > 0 {
        Some(total as u32)
    } else {
        None
    }
}

/// V2 搜尋文字讀取失敗時回傳空集合，與其他 provider 的搜尋行為一致。
fn extract_opencode_v2_session_texts(opencode_root: &Path, session_id: &str) -> Vec<String> {
    let Ok(connection) = open_opencode_v2(opencode_root) else {
        return Vec::new();
    };
    read_v2_messages(&connection, session_id)
        .map(|messages| {
            messages
                .iter()
                .flat_map(|message| message.conversation_texts())
                .collect()
        })
        .unwrap_or_default()
}

pub(crate) fn extract_opencode_session_texts(message_dir: &Path) -> Vec<String> {
    if let Some((opencode_root, session_id)) = v2_session_location(message_dir) {
        return extract_opencode_v2_session_texts(&opencode_root, &session_id);
    }
    let Some(storage_root) = message_dir.parent().and_then(|path| path.parent()) else {
        return Vec::new();
    };
    let session_id = message_dir
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    let db_path = storage_root.parent().map(|path| path.join("opencode.db"));
    let Some(db_path) = db_path.filter(|path| path.exists()) else {
        return Vec::new();
    };
    let Ok(connection) = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
    else {
        return Vec::new();
    };
    let Ok(mut statement) = connection.prepare(
        "SELECT p.data FROM part p JOIN message m ON m.id = p.message_id WHERE m.session_id = ?1 AND json_extract(m.data, '$.role') IN ('user', 'assistant') ORDER BY p.time_created ASC",
    ) else { return Vec::new() };
    let Ok(rows) = statement.query_map([session_id], |row| row.get::<_, String>(0)) else {
        return Vec::new();
    };
    rows.flatten()
        .filter_map(|data| serde_json::from_str::<serde_json::Value>(&data).ok())
        .filter(|part| part.get("type").and_then(|value| value.as_str()) == Some("text"))
        .filter_map(|part| part.get("text").and_then(crate::sessions::text_from_value))
        .collect()
}

#[allow(clippy::too_many_arguments)]
fn build_opencode_session_info(
    session_dir: PathBuf,
    metadata_conn: &Connection,
    id: String,
    cwd: Option<String>,
    title: Option<String>,
    created_at: Option<String>,
    updated_at: Option<String>,
    is_archived: bool,
    summary_count: Option<u32>,
    has_events: bool,
) -> SessionInfo {
    let meta = read_session_meta(metadata_conn, &id).unwrap_or(SessionMeta {
        notes: None,
        tags: Vec::new(),
    });

    let session_dir = session_dir.to_string_lossy().to_string();
    SessionInfo {
        id,
        provider: OPENCODE_PROVIDER.to_string(),
        cwd,
        repo_root: None,
        git_main_worktree: None,
        repo_name: None,
        git_branch: None,
        summary: title,
        summary_count,
        created_at,
        updated_at,
        source_read_only: is_read_only_session_source(OPENCODE_PROVIDER, &session_dir),
        session_dir,
        parse_error: false,
        is_archived,
        notes: meta.notes,
        tags: meta.tags,
        has_plan: false,
        has_events,
    }
}

/// 以單一快照讀取 V2 session；V2 為權威來源，不合併同根目錄的舊資料。
fn scan_opencode_v2_sessions(
    opencode_root: &Path,
    connection: &Connection,
    show_archived: bool,
    metadata_conn: &Connection,
) -> Result<Vec<SessionInfo>, String> {
    Ok(read_v2_sessions(connection)?
        .into_iter()
        .filter(|row| show_archived || row.archived_ms.is_none())
        .map(|row| {
            let session_dir = v2_session_dir(opencode_root, &row.id);
            build_opencode_session_info(
                session_dir,
                metadata_conn,
                row.id,
                row.directory.or(row.worktree),
                row.title,
                unix_ms_to_iso8601(row.created_ms),
                unix_ms_to_iso8601(row.updated_ms),
                row.archived_ms.is_some(),
                summary_count(
                    row.summary_additions,
                    row.summary_deletions,
                    row.summary_files,
                ),
                row.has_events,
            )
        })
        .collect())
}

fn scan_opencode_v1_db_sessions(
    opencode_root: &Path,
    connection: &Connection,
    show_archived: bool,
    metadata_conn: &Connection,
) -> Result<Vec<SessionInfo>, String> {
    let mut statement = connection
        .prepare(
            "
            SELECT
              s.id,
              s.title,
              s.directory,
              s.time_created,
              s.time_updated,
              s.time_archived,
              s.summary_additions,
              s.summary_deletions,
              s.summary_files,
              p.worktree,
              EXISTS(SELECT 1 FROM message m WHERE m.session_id = s.id) AS has_events
            FROM session s
            LEFT JOIN project p ON p.id = s.project_id
            ORDER BY s.time_updated DESC
            ",
        )
        .map_err(|error| format!("failed to prepare OpenCode db session query: {error}"))?;

    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, Option<i64>>(5)?,
                row.get::<_, Option<i64>>(6)?,
                row.get::<_, Option<i64>>(7)?,
                row.get::<_, Option<i64>>(8)?,
                row.get::<_, Option<String>>(9)?,
                row.get::<_, i64>(10)?,
            ))
        })
        .map_err(|error| format!("failed to query OpenCode db sessions: {error}"))?;

    let mut sessions = Vec::new();
    for row in rows {
        let (
            id,
            title,
            directory,
            created_ms,
            updated_ms,
            archived_ms,
            adds,
            dels,
            files,
            worktree,
            has_events,
        ) = row.map_err(|error| format!("failed to read OpenCode db session row: {error}"))?;
        let is_archived = archived_ms.is_some();
        if !show_archived && is_archived {
            continue;
        }

        let session_dir = message_dir_for_session(opencode_root, &id);
        sessions.push(build_opencode_session_info(
            session_dir,
            metadata_conn,
            id,
            Some(directory).or(worktree),
            Some(title),
            unix_ms_to_iso8601(created_ms),
            unix_ms_to_iso8601(updated_ms),
            is_archived,
            summary_count(adds, dels, files),
            has_events != 0,
        ));
    }

    Ok(sessions)
}

/// 讀取 storage/project/*.json，回傳 HashMap<project_id, worktree>
pub(crate) fn load_opencode_projects(opencode_root: &Path) -> HashMap<String, Option<String>> {
    let project_dir = opencode_root.join("storage").join("project");
    let mut map = HashMap::new();
    let Ok(entries) = fs::read_dir(&project_dir) else {
        return map;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Ok(content) = fs::read_to_string(&path) else {
            continue;
        };
        let Ok(project) = serde_json::from_str::<OpencodeProjectJson>(&content) else {
            continue;
        };
        map.insert(project.id, project.worktree);
    }
    map
}

/// 掃描 storage/message/，回傳有訊息的 session_id HashSet
pub(crate) fn build_opencode_events_index(opencode_root: &Path) -> HashSet<String> {
    let message_dir = opencode_root.join("storage").join("message");
    let mut set = HashSet::new();
    let Ok(entries) = fs::read_dir(&message_dir) else {
        return set;
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let Ok(files) = fs::read_dir(&dir) else {
            continue;
        };
        for file_entry in files.flatten() {
            let file_path = file_entry.path();
            if file_path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let Ok(content) = fs::read_to_string(&file_path) else {
                continue;
            };
            let Ok(value) = serde_json::from_str::<serde_json::Value>(&content) else {
                continue;
            };
            if let Some(session_id) = value.get("sessionID").and_then(|v| v.as_str()) {
                set.insert(session_id.to_string());
            }
            break;
        }
    }
    set
}

/// 掃描 OpenCode session：依辨識出的儲存格式讀取 V2、V1 DB 或舊 JSON storage
pub(crate) fn scan_opencode_sessions_internal(
    opencode_root: &Path,
    show_archived: bool,
    metadata_conn: &Connection,
) -> Result<Vec<SessionInfo>, String> {
    match open_opencode_storage(opencode_root)? {
        OpencodeStorage::V2(connection) => {
            scan_opencode_v2_sessions(opencode_root, &connection, show_archived, metadata_conn)
        }
        OpencodeStorage::V1(connection) => {
            scan_opencode_v1_db_sessions(opencode_root, &connection, show_archived, metadata_conn)
        }
        OpencodeStorage::LegacyJson => {
            scan_opencode_json_sessions(opencode_root, show_archived, metadata_conn)
        }
    }
}

fn scan_opencode_json_sessions(
    opencode_root: &Path,
    show_archived: bool,
    metadata_conn: &Connection,
) -> Result<Vec<SessionInfo>, String> {
    let storage_root = opencode_root.join("storage");
    let session_storage = storage_root.join("session");

    let projects = load_opencode_projects(opencode_root);
    let events_index = build_opencode_events_index(opencode_root);
    let mut sessions = Vec::new();

    let project_dirs = match fs::read_dir(&session_storage) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => {
            return Err(format!(
                "failed to read {}: {error}",
                session_storage.display()
            ))
        }
    };

    for project_entry in project_dirs.flatten() {
        let project_dir = project_entry.path();
        if !project_dir.is_dir() {
            continue;
        }

        let project_id = project_dir
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();

        let worktree = projects.get(&project_id).and_then(|w| w.clone());

        let Ok(session_files) = fs::read_dir(&project_dir) else {
            continue;
        };

        for session_entry in session_files.flatten() {
            let session_path = session_entry.path();
            if session_path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }

            let Ok(content) = fs::read_to_string(&session_path) else {
                continue;
            };
            let Ok(session) = serde_json::from_str::<OpencodeSessionJson>(&content) else {
                continue;
            };

            let time = session.time.as_ref();
            let is_archived = time.and_then(|t| t.archived).is_some();
            if !show_archived && is_archived {
                continue;
            }

            let created_at = time.and_then(|t| t.created).and_then(unix_ms_to_iso8601);
            let updated_at = time.and_then(|t| t.updated).and_then(unix_ms_to_iso8601);
            let summary_count = session
                .summary
                .as_ref()
                .and_then(|s| summary_count(s.additions, s.deletions, s.files));
            let cwd = session.directory.or(worktree.clone());
            let message_dir = storage_root.join("message").join(&session.id);
            let has_events = events_index.contains(&session.id)
                || message_dir
                    .read_dir()
                    .map(|mut e| e.next().is_some())
                    .unwrap_or(false);

            sessions.push(build_opencode_session_info(
                message_dir_for_session(opencode_root, &session.id),
                metadata_conn,
                session.id,
                cwd,
                session.title,
                created_at,
                updated_at,
                is_archived,
                summary_count,
                has_events,
            ));
        }
    }

    Ok(sessions)
}

fn scan_opencode_incremental_from_db_internal(
    opencode_root: &Path,
    mut connection: Connection,
    show_archived: bool,
    metadata_conn: &Connection,
    cache: &mut ProviderCache,
) -> Result<(), String> {
    // 同一份 SQLite 讀取快照，避免較早讀到的標題覆蓋較新的增量資料。
    let connection = connection
        .transaction()
        .map_err(|error| format!("failed to read OpenCode snapshot: {error}"))?;

    let mut current_titles = HashMap::new();
    let mut ids_statement = connection
        .prepare("SELECT id, time_archived, title FROM session")
        .map_err(|error| format!("failed to prepare OpenCode session ids: {error}"))?;
    let ids = ids_statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<i64>>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|error| format!("failed to query OpenCode session ids: {error}"))?;
    for row in ids {
        let (id, archived_at, title) =
            row.map_err(|error| format!("failed to read OpenCode session id: {error}"))?;
        if show_archived || archived_at.is_none() {
            current_titles.insert(id, title);
        }
    }

    let mut new_cursor = cache.last_cursor;
    let mut statement = connection
        .prepare(
            "
            SELECT
              s.id,
              s.title,
              s.directory,
              s.time_created,
              s.time_updated,
              s.time_archived,
              s.summary_additions,
              s.summary_deletions,
              s.summary_files,
              p.worktree,
              EXISTS(SELECT 1 FROM message m WHERE m.session_id = s.id) AS has_events
            FROM session s
            LEFT JOIN project p ON p.id = s.project_id
            WHERE s.time_updated > ?1
            ORDER BY s.time_updated ASC
            ",
        )
        .map_err(|error| format!("failed to prepare OpenCode db incremental query: {error}"))?;

    let rows = statement
        .query_map([cache.last_cursor], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, Option<i64>>(5)?,
                row.get::<_, Option<i64>>(6)?,
                row.get::<_, Option<i64>>(7)?,
                row.get::<_, Option<i64>>(8)?,
                row.get::<_, Option<String>>(9)?,
                row.get::<_, i64>(10)?,
            ))
        })
        .map_err(|error| format!("failed to query OpenCode db incremental rows: {error}"))?;

    for row in rows {
        let (
            id,
            title,
            directory,
            created_ms,
            updated_ms,
            archived_ms,
            adds,
            dels,
            files,
            worktree,
            has_events,
        ) = row.map_err(|error| format!("failed to read OpenCode db incremental row: {error}"))?;
        let is_archived = archived_ms.is_some();
        new_cursor = new_cursor.max(updated_ms);
        if !show_archived && is_archived {
            continue;
        }

        let info = build_opencode_session_info(
            message_dir_for_session(opencode_root, &id),
            metadata_conn,
            id.clone(),
            Some(directory).or(worktree),
            Some(title),
            unix_ms_to_iso8601(created_ms),
            unix_ms_to_iso8601(updated_ms),
            is_archived,
            summary_count(adds, dels, files),
            has_events != 0,
        );

        if let Some(pos) = cache.sessions.iter().position(|session| session.id == id) {
            cache.sessions[pos] = info;
        } else {
            cache.sessions.push(info);
        }
    }

    // 改名不一定會推進 time_updated；核對既有項目的來源標題。
    cache.sessions.retain_mut(|session| {
        let Some(title) = current_titles.get(&session.id) else {
            return false;
        };
        if session.summary.as_deref() != Some(title) {
            session.summary = Some(title.clone());
        }
        true
    });
    cache.last_cursor = new_cursor;
    Ok(())
}

/// OpenCode 增量掃描並對帳。
///
/// V2 每次以單一快照完整讀取 `session_v2` 取代快取：涵蓋新增、改名、刪除、外部封存與
/// 相同時間戳更新，也避免來源或格式切換時混用舊結果。V1 DB 沿用游標增量，但快取若含
/// V2 項目（格式切換）則重建；舊 JSON storage 一律完整快照。
pub(crate) fn scan_opencode_incremental_internal(
    opencode_root: &Path,
    show_archived: bool,
    metadata_conn: &Connection,
    cache: &mut ProviderCache,
) -> Result<(), String> {
    match open_opencode_storage(opencode_root)? {
        OpencodeStorage::V2(connection) => {
            cache.sessions = scan_opencode_v2_sessions(
                opencode_root,
                &connection,
                show_archived,
                metadata_conn,
            )?;
            cache.last_cursor = v2_max_cursor(&connection)?;
        }
        OpencodeStorage::V1(connection) => {
            if cache
                .sessions
                .iter()
                .any(|session| session.source_read_only)
            {
                cache.sessions = scan_opencode_v1_db_sessions(
                    opencode_root,
                    &connection,
                    show_archived,
                    metadata_conn,
                )?;
                cache.last_cursor = v1_max_cursor(&connection)?;
            } else {
                scan_opencode_incremental_from_db_internal(
                    opencode_root,
                    connection,
                    show_archived,
                    metadata_conn,
                    cache,
                )?;
            }
        }
        OpencodeStorage::LegacyJson => {
            // JSON storage 沒有廉價的刪除游標；以完整快照取代快取，避免保留已刪除的 session。
            cache.sessions =
                scan_opencode_json_sessions(opencode_root, show_archived, metadata_conn)?;
            cache.last_cursor = 0;
        }
    }
    Ok(())
}

fn v1_max_cursor(connection: &Connection) -> Result<i64, String> {
    connection
        .query_row(
            "SELECT COALESCE(MAX(time_updated), 0) FROM session",
            [],
            |row| row.get(0),
        )
        .map_err(|error| format!("failed to query OpenCode db max cursor: {error}"))
}

/// 從 OpenCode 取得最大 time_updated 值
pub(crate) fn get_opencode_max_cursor(opencode_root: &Path) -> Result<i64, String> {
    match open_opencode_storage(opencode_root)? {
        OpencodeStorage::V2(connection) => v2_max_cursor(&connection),
        OpencodeStorage::V1(connection) => v1_max_cursor(&connection),
        OpencodeStorage::LegacyJson => Ok(0),
    }
}
