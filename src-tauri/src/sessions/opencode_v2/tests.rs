use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::Connection;

use super::*;
use crate::db::{init_db, load_sessions_cache_from_db};
use crate::sessions::{get_sessions_internal, scan_opencode_sessions_internal};
use crate::types::{ScanCache, SessionInfo, OPENCODE_PROVIDER};

/// OpenCode 2.3.2 實際產出的 V2 fixture（專案路徑以佔位字串表示）
pub(crate) const FIXTURE_SQL: &str =
    include_str!("../../../tests/fixtures/opencode_v2/opencode-2.3.2.sql");
pub(crate) const TEXT_SESSION: &str = "ses_dd5768a5bffejeV300UmLDcwg9";
pub(crate) const TOOL_SESSION: &str = "ses_dd57674deffeJ8OyzCSAGXVPTJ";
pub(crate) const ARCHIVED_SESSION: &str = "ses_dd57653b2ffe5sS8NSweCtw6x6";
pub(crate) const EMPTY_SESSION: &str = "ses_dd5762ac2ffeALpgUuWVSfCee5";
const FIXTURE_PROJECT_DIR: &str = "D:/fixture/project";

pub(crate) fn unique_root(name: &str) -> PathBuf {
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("time went backwards")
        .as_nanos();
    let root = std::env::temp_dir().join(format!("sessionhub-opencode-v2-{name}-{suffix}"));
    fs::create_dir_all(&root).expect("create test root");
    root
}

/// 以 fixture 建立 V2 opencode.db，回傳可寫入的連線以模擬 OpenCode 後續異動。
pub(crate) fn create_v2_fixture(root: &Path) -> Connection {
    let connection = Connection::open(opencode_db_path(root)).expect("open fixture db");
    connection
        .execute_batch(&FIXTURE_SQL.replace("__PROJECT_DIR__", FIXTURE_PROJECT_DIR))
        .expect("load fixture");
    connection
}

pub(crate) fn metadata() -> Connection {
    let connection = Connection::open_in_memory().expect("open metadata");
    init_db(&connection).expect("init metadata");
    connection
}

fn scan(root: &Path, show_archived: bool) -> Result<Vec<SessionInfo>, String> {
    scan_opencode_sessions_internal(root, show_archived, &metadata())
}

fn ids(sessions: &[SessionInfo]) -> Vec<&str> {
    let mut ids: Vec<&str> = sessions.iter().map(|session| session.id.as_str()).collect();
    ids.sort_unstable();
    ids
}

#[test]
fn v2_only_db_lists_sessions_with_original_metadata() {
    let root = unique_root("list");
    create_v2_fixture(&root);

    let sessions = scan(&root, false).expect("scan V2");
    let mut expected = vec![TEXT_SESSION, TOOL_SESSION, EMPTY_SESSION];
    expected.sort_unstable();
    assert_eq!(ids(&sessions), expected);

    let text = sessions
        .iter()
        .find(|session| session.id == TEXT_SESSION)
        .expect("text session");
    assert_eq!(text.provider, OPENCODE_PROVIDER);
    assert_eq!(text.summary.as_deref(), Some("Fixture text"));
    assert_eq!(text.cwd.as_deref(), Some(FIXTURE_PROJECT_DIR));
    assert!(text.created_at.is_some() && text.updated_at.is_some());
    assert!(text.has_events);
    assert!(text.source_read_only);
    assert_eq!(
        v2_session_location(Path::new(&text.session_dir)),
        Some((root.clone(), TEXT_SESSION.to_string()))
    );

    // API 建立的空對話沒有標題也沒有訊息，仍需列出且不視為有內容。
    let empty = sessions
        .iter()
        .find(|session| session.id == EMPTY_SESSION)
        .expect("empty session");
    assert_eq!(empty.summary, None);
    assert!(!empty.has_events);

    let with_archived = scan(&root, true).expect("scan V2 with archived");
    let archived = with_archived
        .iter()
        .find(|session| session.id == ARCHIVED_SESSION)
        .expect("archived session");
    assert!(archived.is_archived);
    fs::remove_dir_all(&root).ok();
}

#[test]
fn empty_v2_db_is_a_valid_empty_list() {
    let root = unique_root("empty");
    create_v2_fixture(&root)
        .execute_batch("DELETE FROM session_message; DELETE FROM session_v2;")
        .expect("clear sessions");

    assert!(scan(&root, true)
        .expect("empty V2 is not an error")
        .is_empty());
    fs::remove_dir_all(&root).ok();
}

#[test]
fn v2_takes_precedence_over_legacy_tables_and_json() {
    let root = unique_root("coexist");
    let connection = create_v2_fixture(&root);
    connection
        .execute_batch(
            "
            CREATE TABLE session (id TEXT PRIMARY KEY, project_id TEXT, directory TEXT, title TEXT,
              time_created INTEGER, time_updated INTEGER, time_archived INTEGER,
              summary_additions INTEGER, summary_deletions INTEGER, summary_files INTEGER);
            INSERT INTO session VALUES ('ses_legacy_db', 'p', 'D:/legacy', 'Legacy', 1, 1, NULL, NULL, NULL, NULL);
            DELETE FROM session_message; DELETE FROM session_v2;
            ",
        )
        .expect("add legacy table");
    let json_dir = root.join("storage").join("session").join("project");
    fs::create_dir_all(&json_dir).expect("create json storage");
    fs::write(
        json_dir.join("ses_legacy_json.json"),
        r#"{"id":"ses_legacy_json","title":"Legacy"}"#,
    )
    .expect("write legacy json");

    // V2 清單為空時也不混入舊資料。
    assert!(scan(&root, true).expect("scan coexist").is_empty());
    fs::remove_dir_all(&root).ok();
}

#[test]
fn incomplete_v2_structure_is_a_retryable_error() {
    let root = unique_root("incomplete");
    Connection::open(opencode_db_path(&root))
        .expect("open db")
        .execute_batch("CREATE TABLE session_v2 (id TEXT PRIMARY KEY, title TEXT);")
        .expect("create partial V2");
    let json_dir = root.join("storage").join("session").join("project");
    fs::create_dir_all(&json_dir).expect("create json storage");

    let error = scan(&root, true).expect_err("incomplete V2 must not fall back");
    assert!(error.contains("incomplete"), "{error}");
    fs::remove_dir_all(&root).ok();
}

#[test]
fn unknown_sqlite_falls_back_to_json_only_when_json_exists() {
    let root = unique_root("unknown");
    Connection::open(opencode_db_path(&root))
        .expect("open db")
        .execute_batch("CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT);")
        .expect("create unknown schema");

    let error = scan(&root, true).expect_err("unknown schema without JSON is an error");
    assert!(error.contains("unsupported"), "{error}");

    let json_dir = root.join("storage").join("session").join("project");
    fs::create_dir_all(&json_dir).expect("create json storage");
    fs::write(
        json_dir.join("ses_json.json"),
        r#"{"id":"ses_json","title":"From JSON"}"#,
    )
    .expect("write json session");
    let sessions = scan(&root, true).expect("fallback to JSON");
    assert_eq!(ids(&sessions), ["ses_json"]);
    assert!(!sessions[0].source_read_only);
    fs::remove_dir_all(&root).ok();
}

#[test]
fn missing_db_uses_json_storage_and_v1_db_is_unchanged() {
    let root = unique_root("fallback");
    let json_dir = root.join("storage").join("session").join("project");
    fs::create_dir_all(&json_dir).expect("create json storage");
    fs::write(
        json_dir.join("ses_json.json"),
        r#"{"id":"ses_json","title":"From JSON"}"#,
    )
    .expect("write json session");
    assert_eq!(ids(&scan(&root, true).expect("JSON scan")), ["ses_json"]);

    Connection::open(opencode_db_path(&root))
        .expect("open db")
        .execute_batch(
            "
            CREATE TABLE project (id TEXT PRIMARY KEY, worktree TEXT NOT NULL);
            CREATE TABLE session (id TEXT PRIMARY KEY, project_id TEXT, directory TEXT NOT NULL,
              title TEXT NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
              time_archived INTEGER, summary_additions INTEGER, summary_deletions INTEGER,
              summary_files INTEGER);
            CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER,
              time_updated INTEGER, data TEXT);
            INSERT INTO project VALUES ('p', 'D:/repo');
            INSERT INTO session VALUES ('ses_v1', 'p', 'D:/repo', 'V1', 1, 2, NULL, NULL, NULL, NULL);
            ",
        )
        .expect("create V1 db");
    let sessions = scan(&root, true).expect("V1 scan");
    assert_eq!(ids(&sessions), ["ses_v1"]);
    assert!(!sessions[0].source_read_only);
    assert!(sessions[0]
        .session_dir
        .ends_with(&format!("message{}ses_v1", std::path::MAIN_SEPARATOR)));
    fs::remove_dir_all(&root).ok();
}

fn incremental_scan(
    root: &Path,
    cache: &ScanCache,
    connection: &Connection,
) -> Result<Vec<SessionInfo>, Vec<&'static str>> {
    let result = get_sessions_internal(
        None,
        Some(root.to_string_lossy().into_owned()),
        None,
        None,
        None,
        Some(false),
        Some(vec![OPENCODE_PROVIDER.to_string()]),
        Some(false),
        cache,
        connection,
    )
    .expect("scan");
    if result.failed_providers.is_empty() {
        Ok(result.sessions)
    } else {
        Err(result.failed_providers)
    }
}

/// 複製 fixture 中的 session 為新 ID，模擬 OpenCode 新增對話。
fn clone_session(writer: &Connection, source: &str, id: &str, time_updated: i64) {
    writer
        .execute(
            "INSERT INTO session_v2 (id, project_id, slug, directory, title, version, time_created, time_updated)
             SELECT ?2, project_id, slug, directory, 'Cloned', version, time_created, ?3 FROM session_v2 WHERE id = ?1",
            rusqlite::params![source, id, time_updated],
        )
        .expect("clone session");
}

#[test]
fn incremental_scan_reconciles_v2_changes_through_wal() {
    let _guard = crate::shared_env_test_lock().lock().expect("lock");
    let root = unique_root("incremental");
    let writer = create_v2_fixture(&root);
    writer
        .execute_batch("PRAGMA journal_mode=WAL;")
        .expect("enable WAL");
    let connection = metadata();
    let cache = ScanCache::default();
    let initial = incremental_scan(&root, &cache, &connection).expect("initial scan");
    assert_eq!(initial.len(), 3);
    let cursor: i64 = writer
        .query_row("SELECT MAX(time_updated) FROM session_v2", [], |row| {
            row.get(0)
        })
        .expect("cursor");

    // 新增（游標同時間戳）、改名不推進時間、外部封存、刪除。
    clone_session(&writer, TEXT_SESSION, "ses_added_same_cursor", cursor);
    writer
        .execute(
            "UPDATE session_v2 SET title = 'Renamed' WHERE id = ?1",
            [TOOL_SESSION],
        )
        .expect("rename");
    writer
        .execute(
            "UPDATE session_v2 SET time_archived = time_updated WHERE id = ?1",
            [TEXT_SESSION],
        )
        .expect("archive");
    writer
        .execute("DELETE FROM session_v2 WHERE id = ?1", [EMPTY_SESSION])
        .expect("delete");
    assert!(root.join("opencode.db-wal").exists());

    let updated = incremental_scan(&root, &cache, &connection).expect("incremental scan");
    let mut expected = vec!["ses_added_same_cursor", TOOL_SESSION];
    expected.sort_unstable();
    assert_eq!(ids(&updated), expected);
    let renamed = updated
        .iter()
        .find(|session| session.id == TOOL_SESSION)
        .expect("renamed");
    assert_eq!(renamed.summary.as_deref(), Some("Renamed"));

    // 讀取錯誤保留上次結果，修復後恢復增量對帳。
    drop(writer);
    let db = opencode_db_path(&root);
    let backup = root.join("backup.db");
    fs::rename(&db, &backup).expect("move db");
    fs::write(&db, b"not a sqlite database").expect("corrupt db");
    assert_eq!(
        incremental_scan(&root, &cache, &connection).err(),
        Some(vec![OPENCODE_PROVIDER])
    );
    assert_eq!(
        ids(&load_sessions_cache_from_db(&connection, Some(OPENCODE_PROVIDER)).expect("cache")),
        expected
    );
    fs::remove_file(&db).expect("remove corrupt db");
    fs::rename(&backup, &db).expect("restore db");
    Connection::open(&db)
        .expect("reopen")
        .execute(
            "UPDATE session_v2 SET title = 'After recovery' WHERE id = ?1",
            [TOOL_SESSION],
        )
        .expect("rename after recovery");
    let recovered = incremental_scan(&root, &cache, &connection).expect("recovered scan");
    assert_eq!(
        recovered
            .iter()
            .find(|session| session.id == TOOL_SESSION)
            .and_then(|session| session.summary.as_deref()),
        Some("After recovery")
    );
    fs::remove_dir_all(&root).ok();
}

#[test]
fn switching_root_or_format_rebuilds_opencode_cache() {
    let _guard = crate::shared_env_test_lock().lock().expect("lock");
    let first = unique_root("switch-first");
    let second = unique_root("switch-second");
    create_v2_fixture(&first);
    let writer = create_v2_fixture(&second);
    writer
        .execute_batch("DELETE FROM session_message; DELETE FROM session_v2;")
        .expect("clear second");
    clone_session_from_fixture(&writer, "ses_second_root");
    let connection = metadata();
    let cache = ScanCache::default();
    assert_eq!(
        incremental_scan(&first, &cache, &connection)
            .expect("first root")
            .len(),
        3
    );
    assert_eq!(
        ids(&incremental_scan(&second, &cache, &connection).expect("second root")),
        ["ses_second_root"]
    );

    // 同一根目錄由 V2 回退為 V1：V1 時間早於 V2 游標仍需完整列出，且不殘留 V2 項目。
    drop(writer);
    fs::remove_file(opencode_db_path(&second)).expect("remove V2 db");
    Connection::open(opencode_db_path(&second))
        .expect("create V1 db")
        .execute_batch(
            "
            CREATE TABLE project (id TEXT PRIMARY KEY, worktree TEXT NOT NULL);
            CREATE TABLE session (id TEXT PRIMARY KEY, project_id TEXT, directory TEXT NOT NULL,
              title TEXT NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
              time_archived INTEGER, summary_additions INTEGER, summary_deletions INTEGER,
              summary_files INTEGER);
            CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER,
              time_updated INTEGER, data TEXT);
            INSERT INTO project VALUES ('p', 'D:/repo');
            INSERT INTO session VALUES ('ses_v1_old', 'p', 'D:/repo', 'Old V1', 1, 2, NULL, NULL, NULL, NULL);
            ",
        )
        .expect("write V1 schema");
    let rolled_back = incremental_scan(&second, &cache, &connection).expect("V1 scan");
    assert_eq!(ids(&rolled_back), ["ses_v1_old"]);
    assert!(!rolled_back[0].source_read_only);
    fs::remove_dir_all(&first).ok();
    fs::remove_dir_all(&second).ok();
}

fn clone_session_from_fixture(writer: &Connection, id: &str) {
    writer
        .execute(
            "INSERT INTO session_v2 (id, project_id, slug, directory, title, version, time_created, time_updated)
             SELECT ?1, id, 'slug', worktree, 'Second', '2.3.2', 1, 1 FROM project LIMIT 1",
            [id],
        )
        .expect("insert session");
}

#[test]
fn opencode_watcher_reports_v2_wal_writes() {
    let root = unique_root("watcher");
    let writer = create_v2_fixture(&root);
    writer
        .execute_batch("PRAGMA journal_mode=WAL;")
        .expect("enable WAL");
    let (sender, receiver) = std::sync::mpsc::channel();
    let watcher = crate::watcher::create_opencode_source_watcher(&root, move || {
        let _ = sender.send(());
    })
    .expect("watch source");
    writer
        .execute(
            "UPDATE session_v2 SET title = 'From WAL' WHERE id = ?1",
            [TOOL_SESSION],
        )
        .expect("write through WAL");
    receiver
        .recv_timeout(std::time::Duration::from_secs(6))
        .expect("watcher should report the WAL write");
    let sessions = scan(&root, false).expect("scan after WAL write");
    assert_eq!(
        sessions
            .iter()
            .find(|session| session.id == TOOL_SESSION)
            .and_then(|session| session.summary.as_deref()),
        Some("From WAL")
    );
    drop(watcher);
    drop(writer);
    fs::remove_dir_all(&root).ok();
}

fn search_texts(root: &Path, session_id: &str) -> String {
    crate::sessions::extract_session_texts(OPENCODE_PROVIDER, &v2_session_dir(root, session_id))
        .join("\n")
}

fn source_state(root: &Path) -> Vec<(String, u64, Option<SystemTime>)> {
    let mut state: Vec<_> = fs::read_dir(root)
        .expect("read root")
        .flatten()
        .map(|entry| {
            let metadata = entry.metadata().expect("metadata");
            (
                entry.file_name().to_string_lossy().to_string(),
                metadata.len(),
                metadata.modified().ok(),
            )
        })
        .collect();
    state.sort();
    state
}

#[test]
fn search_reads_only_v2_conversation_text_without_parts() {
    let root = unique_root("search");
    let writer = create_v2_fixture(&root);
    let part_count: i64 = writer
        .query_row("SELECT COUNT(*) FROM session_part", [], |row| row.get(0))
        .expect("count parts");
    assert_eq!(part_count, 0, "2.3.2 fixture has no independent parts");
    drop(writer);
    let before = source_state(&root);

    let text = search_texts(&root, TEXT_SESSION);
    assert!(text.contains("FIXTURE_TEXT_PROMPT hello"), "{text}");
    assert!(text.contains("FIXTURE_TEXT_REPLY"), "{text}");
    assert!(!text.contains("FIXTURE_REASONING_SECRET"), "{text}");

    let tool = search_texts(&root, TOOL_SESSION);
    assert!(tool.contains("FIXTURE_TOOL_PROMPT"), "{tool}");
    assert!(tool.contains("FIXTURE_TOOL_REPLY"), "{tool}");
    assert!(!tool.contains("FIXTURE_TOOL_INPUT"), "{tool}");
    assert!(!tool.contains("FIXTURE_TOOL_OUTPUT_LINE"), "{tool}");

    assert!(search_texts(&root, EMPTY_SESSION).is_empty());
    assert_eq!(
        source_state(&root),
        before,
        "search must not write the V2 source"
    );
    fs::remove_dir_all(&root).ok();
}

/// 將 fixture 訊息時間移至過去，避免被視為進行中而略過統計快取。
fn age_messages(writer: &Connection) {
    writer
        .execute_batch("UPDATE session_message SET time_updated = time_updated - 86400000;")
        .expect("age messages");
}

#[test]
fn v2_stats_match_fixture_without_double_counting_session_totals() {
    let root = unique_root("stats");
    let writer = create_v2_fixture(&root);
    age_messages(&writer);

    let text = crate::stats::calculate_opencode_session_stats(&v2_session_dir(&root, TEXT_SESSION))
        .expect("text stats");
    assert_eq!(text.interaction_count, 1);
    assert_eq!((text.input_tokens, text.output_tokens), (120, 25));
    assert_eq!(text.reasoning_count, 1);
    assert_eq!(text.tool_call_count, 0);
    assert_eq!(text.models_used, ["probe"]);

    // 工具對話：兩則助理訊息的用量總和等於 session 累計，代表累計值未被重複加入。
    let tool = crate::stats::calculate_opencode_session_stats(&v2_session_dir(&root, TOOL_SESSION))
        .expect("tool stats");
    let (session_input, session_output) = writer
        .query_row(
            "SELECT tokens_input, tokens_output FROM session_v2 WHERE id = ?1",
            [TOOL_SESSION],
            |row| Ok((row.get::<_, i64>(0)? as u64, row.get::<_, i64>(1)? as u64)),
        )
        .expect("session totals");
    assert_eq!(
        (tool.input_tokens, tool.output_tokens),
        (session_input, session_output)
    );
    assert_eq!((tool.input_tokens, tool.output_tokens), (460, 22));
    assert_eq!(tool.interaction_count, 1);
    assert_eq!(tool.tool_call_count, 1);
    assert_eq!(tool.tool_breakdown.get("read"), Some(&1));

    let empty =
        crate::stats::calculate_opencode_session_stats(&v2_session_dir(&root, EMPTY_SESSION))
            .expect("empty stats");
    assert_eq!(empty.interaction_count, 0);
    assert_eq!(empty.input_tokens, 0);
    fs::remove_dir_all(&root).ok();
}

#[test]
fn v2_usage_events_use_message_attribution_only() {
    let root = unique_root("usage");
    let writer = create_v2_fixture(&root);
    let events = crate::stats::build_opencode_usage_events(
        &v2_session_dir(&root, TOOL_SESSION),
        TOOL_SESSION,
    )
    .expect("usage events");
    assert_eq!(events.len(), 2);
    assert!(events
        .iter()
        .all(|event| event.model.as_deref() == Some("probe")));
    assert!(events
        .iter()
        .all(|event| event.model_provider_id.as_deref() == Some("smoketest")));
    assert_eq!(
        events
            .iter()
            .filter_map(|event| event.input_tokens)
            .sum::<i64>(),
        460
    );

    // 缺少模型者不歸屬特定模型；缺少時間者不猜測日期而略過。
    writer
        .execute_batch(&format!(
            "
            INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES
              ('msg_no_model', '{TOOL_SESSION}', 'assistant', 100, 1, 1,
               '{{\"time\":{{\"created\":1796009990000}},\"content\":[],\"tokens\":{{\"input\":7,\"output\":1}}}}'),
              ('msg_no_time', '{TOOL_SESSION}', 'assistant', 101, 1, 1,
               '{{\"model\":{{\"id\":\"probe\",\"providerID\":\"smoketest\"}},\"content\":[],\"tokens\":{{\"input\":9,\"output\":1}}}}');
            "
        ))
        .expect("insert unattributed messages");
    let events = crate::stats::build_opencode_usage_events(
        &v2_session_dir(&root, TOOL_SESSION),
        TOOL_SESSION,
    )
    .expect("usage events");
    assert_eq!(events.len(), 3);
    let unattributed = events
        .iter()
        .find(|event| event.source_event_id == "msg_no_model")
        .expect("event without model");
    assert_eq!(unattributed.model.as_deref(), Some("unknown"));
    assert_eq!(unattributed.model_provider_id, None);
    assert!(events
        .iter()
        .all(|event| event.source_event_id != "msg_no_time"));
    fs::remove_dir_all(&root).ok();
}

#[test]
fn v2_stats_cache_invalidates_after_message_changes_and_errors_are_not_zero() {
    let root = unique_root("stats-cache");
    let writer = create_v2_fixture(&root);
    age_messages(&writer);
    let connection = metadata();
    let session_dir = v2_session_dir(&root, TEXT_SESSION);
    let first =
        crate::stats::get_opencode_session_stats_internal(&connection, &session_dir, TEXT_SESSION)
            .expect("first stats")
            .expect("existing source");
    assert_eq!(first.interaction_count, 1);
    assert!(!first.is_live);

    writer
        .execute(
            "INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data)
             VALUES ('msg_new_user', ?1, 'user', 50, 1, 1, '{\"time\":{\"created\":1},\"text\":\"later\"}')",
            [TEXT_SESSION],
        )
        .expect("add message without advancing max time");
    let second =
        crate::stats::get_opencode_session_stats_internal(&connection, &session_dir, TEXT_SESSION)
            .expect("second stats")
            .expect("existing source");
    assert_eq!(
        second.interaction_count, 2,
        "cache must be invalidated by the new message"
    );

    drop(writer);
    fs::remove_file(opencode_db_path(&root)).expect("remove db");
    fs::write(opencode_db_path(&root), b"not a sqlite database").expect("corrupt db");
    assert!(crate::stats::get_opencode_session_stats_internal(
        &connection,
        &session_dir,
        TEXT_SESSION
    )
    .is_err());
    fs::remove_dir_all(&root).ok();
}

/// 2.3.2 `debug paths` 實際輸出格式
fn debug_paths_output(db: &Path) -> String {
    format!(
        "home       C:\\fixture\\home\ndata       C:\\fixture\\data\\opencode\nlog        C:\\fixture\\data\\opencode\\log\ndb         {}\n",
        db.display()
    )
}

fn probe(version: &str, db: &Path) -> Result<OpencodeCliProbe, String> {
    Ok(OpencodeCliProbe {
        version: version.to_string(),
        paths: debug_paths_output(db),
    })
}

#[test]
fn opencode_cli_probe_output_is_parsed() {
    assert_eq!(parse_opencode_major("opencode v2.3.2\n"), Some(2));
    assert_eq!(parse_opencode_major("1.19.6"), Some(1));
    assert_eq!(parse_opencode_major("unknown"), None);
    assert_eq!(
        parse_opencode_db_path(&debug_paths_output(Path::new(
            "C:\\data\\opencode\\opencode.db"
        ))),
        Some(PathBuf::from("C:\\data\\opencode\\opencode.db"))
    );
    assert_eq!(parse_opencode_db_path("data   C:\\x\ndbg   C:\\y\n"), None);
}

#[test]
fn v2_resume_requires_existing_id_v2_cli_and_same_database() {
    let root = unique_root("resume");
    create_v2_fixture(&root);
    let db = opencode_db_path(&root);
    let other = unique_root("resume-other");

    assert_eq!(
        verify_opencode_resume_source(&root, TEXT_SESSION, || probe("opencode v2.3.2", &db)),
        Ok(())
    );
    // 路徑大小寫與分隔符不同仍視為同一個資料庫。
    let respelled = PathBuf::from(db.to_string_lossy().replace('\\', "/").to_uppercase());
    assert_eq!(
        verify_opencode_resume_source(&root, TEXT_SESSION, || probe("opencode v2.3.2", &respelled)),
        Ok(())
    );

    let missing = verify_opencode_resume_source(
        &root,
        "ses_missing",
        || -> Result<OpencodeCliProbe, String> {
            panic!("missing ID must be rejected before probing the CLI")
        },
    );
    assert_eq!(missing, Err(RESUME_ERROR_SESSION_MISSING.to_string()));
    assert_eq!(
        verify_opencode_resume_source(&root, TEXT_SESSION, || probe("1.19.6", &db)),
        Err(RESUME_ERROR_CLI_MISMATCH.to_string())
    );
    assert_eq!(
        verify_opencode_resume_source(
            &root,
            TEXT_SESSION,
            || Err("opencode not found".to_string())
        ),
        Err(RESUME_ERROR_CLI_MISMATCH.to_string())
    );
    assert_eq!(
        verify_opencode_resume_source(&root, TEXT_SESSION, || probe(
            "opencode v2.3.2",
            &opencode_db_path(&other)
        )),
        Err(RESUME_ERROR_SOURCE_MISMATCH.to_string())
    );
    assert_eq!(
        verify_opencode_resume_source(&root, TEXT_SESSION, || Ok(OpencodeCliProbe {
            version: "opencode v2.3.2".to_string(),
            paths: "data C:\\fixture\n".to_string(),
        })),
        Err(RESUME_ERROR_SOURCE_MISMATCH.to_string())
    );

    fs::write(opencode_db_path(&other), b"not a sqlite database").expect("corrupt db");
    assert_eq!(
        verify_opencode_resume_source(&other, TEXT_SESSION, || probe("opencode v2.3.2", &db)),
        Err(RESUME_ERROR_SOURCE_UNAVAILABLE.to_string())
    );
    fs::remove_dir_all(&root).ok();
    fs::remove_dir_all(&other).ok();
}

/// 以實際 OpenCode 2.3.2 執行檔驗證探測結果；需於隔離環境變數下手動執行，見 fixture README。
#[test]
#[ignore = "需要隔離的 OpenCode 2.3.2 環境"]
fn real_opencode_2_3_2_probe_matches_isolated_source() {
    let exe = std::env::var("SESSIONHUB_OPENCODE_V2_EXE").expect("SESSIONHUB_OPENCODE_V2_EXE");
    let root = PathBuf::from(
        std::env::var("SESSIONHUB_OPENCODE_V2_ROOT").expect("SESSIONHUB_OPENCODE_V2_ROOT"),
    );
    let session_id =
        std::env::var("SESSIONHUB_OPENCODE_V2_SESSION").expect("SESSIONHUB_OPENCODE_V2_SESSION");
    let real_probe = || {
        let run = |args: &[&str]| {
            crate::resource_discovery::run_process(
                &exe,
                args,
                &root,
                std::time::Duration::from_secs(20),
            )
            .map(|output| output.stdout)
        };
        Ok(OpencodeCliProbe {
            version: run(&["--version"])?,
            paths: run(&["debug", "paths"])?,
        })
    };
    assert_eq!(
        verify_opencode_resume_source(&root, &session_id, real_probe),
        Ok(())
    );
    assert_eq!(
        verify_opencode_resume_source(&root, "ses_does_not_exist", real_probe),
        Err(RESUME_ERROR_SESSION_MISSING.to_string())
    );
    let other = unique_root("real-probe-other");
    create_v2_fixture(&other);
    assert_eq!(
        verify_opencode_resume_source(&other, TEXT_SESSION, real_probe),
        Err(RESUME_ERROR_SOURCE_MISMATCH.to_string())
    );
    fs::remove_dir_all(&other).ok();
}

/// 以 SessionHub 實際安裝流程寫入 OpenCode 整合；需由呼叫端將 USERPROFILE 與
/// COPILOT_SESSION_MANAGER_APPDATA_OVERRIDE 指向隔離目錄，見 fixture README。
#[test]
#[ignore = "需要隔離的 USERPROFILE 與 AppData"]
fn install_opencode_integration_into_isolated_profile() {
    let profile = std::env::var("USERPROFILE").expect("USERPROFILE");
    assert!(
        profile.contains("sessionhub-isolated"),
        "refusing to install into a non-isolated profile: {profile}"
    );
    let status = crate::provider::install_or_update_provider_integration(
        OPENCODE_PROVIDER,
        None,
        None,
        None,
    )
    .expect("install OpenCode integration");
    println!(
        "ISOLATED_INSTALL {}",
        serde_json::to_string(&status).expect("serialize status")
    );
    assert!(status.installed_version.is_some(), "{status:?}");
}

/// 讀取隔離 AppData 的橋接診斷，確認執行期事件已被接收。
#[test]
#[ignore = "需要隔離的 USERPROFILE 與 AppData"]
fn report_isolated_opencode_bridge_diagnostics() {
    let profile = std::env::var("USERPROFILE").expect("USERPROFILE");
    assert!(profile.contains("sessionhub-isolated"), "{profile}");
    let status =
        crate::provider::recheck_provider_integration_status(OPENCODE_PROVIDER, None, None, None)
            .expect("detect OpenCode integration");
    println!(
        "ISOLATED_STATUS {}",
        serde_json::to_string(&status).expect("serialize status")
    );
}

/// 不依賴橋接：以 DB/WAL 監看觸發的同一條刷新路徑讀取實際 2.3.2 資料，確認新對話可見。
#[test]
#[ignore = "需要隔離的 OpenCode 2.3.2 資料"]
fn isolated_v2_source_lists_expected_session_without_bridge() {
    let root = PathBuf::from(
        std::env::var("SESSIONHUB_OPENCODE_V2_ROOT").expect("SESSIONHUB_OPENCODE_V2_ROOT"),
    );
    let title = std::env::var("SESSIONHUB_EXPECT_TITLE").expect("SESSIONHUB_EXPECT_TITLE");
    let connection = metadata();
    let cache = ScanCache::default();
    let sessions = incremental_scan(&root, &cache, &connection).expect("scan isolated source");
    let found = sessions
        .iter()
        .find(|session| session.summary.as_deref() == Some(title.as_str()))
        .unwrap_or_else(|| panic!("session titled {title} not found"));
    println!(
        "ISOLATED_SESSION {} has_events={}",
        found.id, found.has_events
    );
    assert!(found.has_events && found.source_read_only);
}

fn source_bytes(root: &Path) -> Vec<(String, Vec<u8>)> {
    ["opencode.db", "opencode.db-wal"]
        .iter()
        .filter_map(|name| {
            fs::read(root.join(name))
                .ok()
                .map(|bytes| (name.to_string(), bytes))
        })
        .collect()
}

/// 端對端：以隔離 SessionHub 對實際 V1（1.19.6）與 V2（2.3.2）profile 執行清單、搜尋、
/// 統計、刷新與續接檢查，並確認 Copilot 不受影響且 OpenCode 來源未被寫入。
#[test]
#[ignore = "需要隔離的 OpenCode V1 與 V2 profile"]
fn end_to_end_v1_and_v2_profiles_with_other_provider() {
    let _guard = crate::shared_env_test_lock().lock().expect("lock");
    let profiles = [
        (
            std::env::var("SESSIONHUB_E2E_V1_ROOT").expect("SESSIONHUB_E2E_V1_ROOT"),
            false,
        ),
        (
            std::env::var("SESSIONHUB_E2E_V2_ROOT").expect("SESSIONHUB_E2E_V2_ROOT"),
            true,
        ),
    ];
    let v2_exe = std::env::var("SESSIONHUB_E2E_V2_EXE").expect("SESSIONHUB_E2E_V2_EXE");
    let copilot = unique_root("e2e-copilot");
    let copilot_session = copilot.join("session-state").join("copilot-e2e");
    fs::create_dir_all(&copilot_session).expect("create copilot session");
    fs::write(
        copilot_session.join("workspace.yaml"),
        "id: copilot-e2e\nsummary: Copilot E2E\n",
    )
    .expect("write workspace");

    for (root, is_v2) in profiles {
        let root = PathBuf::from(root);
        let before = source_bytes(&root);
        assert!(
            !before.is_empty(),
            "missing source db in {}",
            root.display()
        );
        let connection = metadata();
        let cache = ScanCache::default();
        let scan = |force| {
            get_sessions_internal(
                Some(copilot.to_string_lossy().into_owned()),
                Some(root.to_string_lossy().into_owned()),
                None,
                None,
                None,
                Some(true),
                Some(vec!["copilot".to_string(), OPENCODE_PROVIDER.to_string()]),
                Some(force),
                &cache,
                &connection,
            )
            .expect("scan")
        };

        let full = scan(true);
        assert!(
            full.failed_providers.is_empty(),
            "{:?}",
            full.failed_providers
        );
        assert!(
            full.sessions
                .iter()
                .any(|session| session.id == "copilot-e2e"),
            "Copilot is listed"
        );
        let opencode: Vec<_> = full
            .sessions
            .iter()
            .filter(|session| session.provider == OPENCODE_PROVIDER)
            .collect();
        assert!(!opencode.is_empty());
        assert!(opencode
            .iter()
            .all(|session| session.source_read_only == is_v2));

        let searchable = opencode.iter().any(|session| {
            crate::sessions::extract_session_texts(
                OPENCODE_PROVIDER,
                Path::new(&session.session_dir),
            )
            .iter()
            .any(|text| text.contains("FIXTURE_TEXT_PROMPT"))
        });
        assert!(searchable, "conversation text is searchable");

        let interactions: u32 = opencode
            .iter()
            .map(|session| {
                crate::stats::get_opencode_session_stats_internal(
                    &connection,
                    Path::new(&session.session_dir),
                    &session.id,
                )
                .expect("stats")
                .unwrap_or_default()
                .interaction_count
            })
            .sum();
        assert!(interactions > 0, "stats are readable");

        let mut full_ids: Vec<_> = full
            .sessions
            .iter()
            .map(|session| session.id.clone())
            .collect();
        let mut refreshed_ids: Vec<_> = scan(false)
            .sessions
            .iter()
            .map(|session| session.id.clone())
            .collect();
        full_ids.sort();
        refreshed_ids.sort();
        assert_eq!(
            refreshed_ids, full_ids,
            "incremental refresh matches the full scan"
        );

        let resume_target = opencode
            .iter()
            .find(|session| session.has_events)
            .expect("resumable session");
        let probe = || {
            let run = |args: &[&str]| {
                crate::resource_discovery::run_process(
                    &v2_exe,
                    args,
                    &root,
                    std::time::Duration::from_secs(20),
                )
                .map(|output| output.stdout)
            };
            Ok(OpencodeCliProbe {
                version: run(&["--version"])?,
                paths: run(&["debug", "paths"])?,
            })
        };
        assert_eq!(
            verify_opencode_resume_source(&root, &resume_target.id, probe),
            Ok(())
        );

        assert!(
            source_bytes(&root) == before,
            "SessionHub must not write {}",
            root.display()
        );
        println!(
            "E2E {} v2={is_v2} opencode_sessions={} interactions={interactions}",
            root.display(),
            opencode.len()
        );
    }
    fs::remove_dir_all(&copilot).ok();
}

#[test]
fn non_v2_resume_keeps_existing_behavior_without_probing() {
    let root = unique_root("resume-v1");
    let json_dir = root.join("storage").join("session").join("project");
    fs::create_dir_all(&json_dir).expect("create json storage");
    assert_eq!(
        verify_opencode_resume_source(&root, "ses_json", || -> Result<OpencodeCliProbe, String> {
            panic!("non-V2 sources are not probed")
        }),
        Ok(())
    );
    fs::remove_dir_all(&root).ok();
}

#[test]
fn write_commands_reject_v2_sessions_and_keep_other_sources_writable() {
    let root = unique_root("write-guard");
    drop(create_v2_fixture(&root));
    let before = source_state(&root);

    for session_id in [TEXT_SESSION, ARCHIVED_SESSION, EMPTY_SESSION] {
        assert_eq!(
            ensure_session_source_writable(Some(&root), session_id),
            Err(READ_ONLY_SOURCE_ERROR.to_string())
        );
    }
    assert_eq!(
        ensure_session_source_writable(Some(&root), "copilot-session-uuid"),
        Ok(())
    );
    assert_eq!(ensure_session_source_writable(None, TEXT_SESSION), Ok(()));
    assert_eq!(
        crate::sessions::write_plan_internal(
            &v2_session_dir(&root, TEXT_SESSION).to_string_lossy(),
            "plan"
        ),
        Err(READ_ONLY_SOURCE_ERROR.to_string())
    );
    assert!(
        !root.join("storage").exists(),
        "no plan directory is created in the V2 source"
    );

    // V1 與舊 JSON 來源維持既有操作行為。
    let legacy = unique_root("write-guard-legacy");
    fs::create_dir_all(legacy.join("storage").join("session")).expect("create json storage");
    assert_eq!(
        ensure_session_source_writable(Some(&legacy), TEXT_SESSION),
        Ok(())
    );
    assert_eq!(
        source_state(&root),
        before,
        "guard must not write the V2 source"
    );
    fs::remove_dir_all(&root).ok();
    fs::remove_dir_all(&legacy).ok();
}

#[test]
fn mixed_empty_session_cleanup_only_deletes_copilot_and_keeps_v2_metadata_editable() {
    let opencode = unique_root("mixed-opencode");
    drop(create_v2_fixture(&opencode));
    let before = source_state(&opencode);
    let copilot = unique_root("mixed-copilot");
    let empty = copilot.join("session-state").join("copilot-empty");
    fs::create_dir_all(&empty).expect("create copilot session");
    fs::write(empty.join("workspace.yaml"), "id: copilot-empty\n").expect("write workspace");
    let connection = metadata();

    // SessionHub 本機的標籤與備註不受 V2 唯讀限制。
    crate::db::upsert_session_meta_internal(
        &connection,
        EMPTY_SESSION,
        Some("note".to_string()),
        vec!["tag".to_string()],
    )
    .expect("edit V2 metadata");

    let deleted =
        crate::sessions::delete_empty_sessions_internal(&copilot.to_string_lossy(), &connection)
            .expect("delete empty sessions");
    assert_eq!(deleted, 1, "only the Copilot session is actually deleted");
    assert!(!empty.exists());
    assert_eq!(
        source_state(&opencode),
        before,
        "V2 source must stay untouched"
    );

    let sessions = scan_opencode_sessions_internal(&opencode, true, &connection).expect("scan V2");
    let edited = sessions
        .iter()
        .find(|session| session.id == EMPTY_SESSION)
        .expect("V2 empty session");
    assert_eq!(edited.notes.as_deref(), Some("note"));
    assert_eq!(edited.tags, ["tag"]);
    fs::remove_dir_all(&opencode).ok();
    fs::remove_dir_all(&copilot).ok();
}

#[test]
fn unreadable_v2_keeps_last_successful_snapshot() {
    let _guard = crate::shared_env_test_lock().lock().expect("lock");
    let root = unique_root("unreadable");
    drop(create_v2_fixture(&root));
    let connection = metadata();
    let cache = ScanCache::default();
    let scan = || {
        get_sessions_internal(
            None,
            Some(root.to_string_lossy().into_owned()),
            None,
            None,
            None,
            Some(false),
            Some(vec![OPENCODE_PROVIDER.to_string()]),
            Some(true),
            &cache,
            &connection,
        )
        .expect("scan")
    };
    assert_eq!(scan().sessions.len(), 3);

    let db = opencode_db_path(&root);
    let backup = root.join("backup.db");
    fs::rename(&db, &backup).expect("move db");
    fs::write(&db, b"not a sqlite database").expect("corrupt db");
    let failed = scan();
    assert_eq!(failed.failed_providers, [OPENCODE_PROVIDER]);
    assert_eq!(failed.sessions.len(), 3);
    assert_eq!(
        load_sessions_cache_from_db(&connection, Some(OPENCODE_PROVIDER))
            .expect("cached sessions")
            .len(),
        3
    );
    assert!(
        load_sessions_cache_from_db(&connection, Some(OPENCODE_PROVIDER))
            .expect("cached sessions")
            .iter()
            .all(|session| session.source_read_only)
    );

    fs::remove_file(&db).expect("remove corrupt db");
    fs::rename(&backup, &db).expect("restore db");
    let recovered = scan();
    assert!(recovered.failed_providers.is_empty());
    assert_eq!(recovered.sessions.len(), 3);
    fs::remove_dir_all(&root).ok();
}
