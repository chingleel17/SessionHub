use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Instant;

use rusqlite::Connection;

use crate::db::{
    apply_session_metadata, cleanup_usage_for_missing_sessions, instant_from_unix_secs,
    list_path_remaps, load_scan_state_from_db, load_session_mtimes_from_db,
    load_sessions_cache_from_db, persist_provider_scan_state, read_analytics_catalog_scope,
    read_analytics_revision_internal, remap_path, save_scanned_sessions_cache,
};
use crate::settings::{
    resolve_antigravity_root, resolve_claude_root, resolve_codex_root, resolve_copilot_root,
    resolve_opencode_root,
};
use crate::types::*;

pub mod antigravity;
pub mod claude;
pub mod codex;
pub mod copilot;
pub mod git;
pub mod herdr;
pub mod opencode;
pub mod opencode_v2;
pub mod terminal;

pub(crate) use antigravity::*;
pub(crate) use claude::*;
pub(crate) use codex::*;
pub(crate) use copilot::*;
pub(crate) use git::*;
pub(crate) use herdr::*;
pub(crate) use opencode::*;
pub(crate) use terminal::*;

pub(crate) fn extract_session_texts(provider: &str, session_dir: &Path) -> Vec<String> {
    match provider {
        CLAUDE_PROVIDER => extract_claude_session_texts(session_dir),
        CODEX_PROVIDER => extract_codex_session_texts(session_dir),
        COPILOT_PROVIDER => extract_copilot_session_texts(session_dir),
        ANTIGRAVITY_PROVIDER => extract_antigravity_session_texts(session_dir),
        OPENCODE_PROVIDER => extract_opencode_session_texts(session_dir),
        _ => Vec::new(),
    }
}

pub(crate) fn text_from_value(value: &serde_json::Value) -> Option<String> {
    match value {
        serde_json::Value::String(text) if !text.trim().is_empty() => Some(text.clone()),
        serde_json::Value::Array(parts) => parts.iter().find_map(|part| {
            (part.get("type").and_then(|kind| kind.as_str()) == Some("text"))
                .then(|| part.get("text").and_then(|text| text.as_str()))
                .flatten()
                .filter(|text| !text.trim().is_empty())
                .map(str::to_string)
        }),
        _ => None,
    }
}

// 僅 Windows 執行路徑使用；其他平台只在測試中呼叫
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(crate) fn merge_msys_options(existing: Option<&str>) -> String {
    let existing = existing.unwrap_or_default();
    let has_error_start = existing.split_ascii_whitespace().any(|token| {
        token
            .find([':', '='])
            .is_some_and(|index| token[..index].eq_ignore_ascii_case("error_start"))
    });

    if has_error_start {
        return existing.to_string();
    }

    if existing.is_empty() {
        "error_start:".to_string()
    } else if existing
        .chars()
        .last()
        .is_some_and(|character| character.is_ascii_whitespace())
    {
        format!("{existing}error_start:")
    } else {
        format!("{existing} error_start:")
    }
}

pub(crate) fn configure_msys_stackdump_suppression(command: &mut Command) {
    #[cfg(target_os = "windows")]
    command.env(
        "MSYS",
        merge_msys_options(std::env::var("MSYS").ok().as_deref()),
    );

    #[cfg(not(target_os = "windows"))]
    let _ = command;
}

#[cfg(test)]
#[allow(clippy::too_many_arguments)]
pub(crate) fn get_sessions_internal(
    root_dir: Option<String>,
    opencode_root: Option<String>,
    codex_root: Option<String>,
    claude_root: Option<String>,
    antigravity_root: Option<String>,
    show_archived: Option<bool>,
    enabled_providers: Option<Vec<String>>,
    force_full: Option<bool>,
    scan_cache: &ScanCache,
    connection: &Connection,
) -> Result<SessionsScanResult, String> {
    scan_sessions(
        root_dir,
        opencode_root,
        codex_root,
        claude_root,
        antigravity_root,
        show_archived,
        enabled_providers,
        force_full,
        scan_cache,
        connection,
        None,
    )
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn scan_sessions(
    root_dir: Option<String>,
    opencode_root: Option<String>,
    codex_root: Option<String>,
    claude_root: Option<String>,
    antigravity_root: Option<String>,
    show_archived: Option<bool>,
    enabled_providers: Option<Vec<String>>,
    force_full: Option<bool>,
    scan_cache: &ScanCache,
    connection: &Connection,
    analytics_scope_key: Option<&str>,
) -> Result<SessionsScanResult, String> {
    // 獲取全局掃描鎖，防止多個掃描同時進行
    let _scan_lock = scan_cache
        .scan_lock
        .lock()
        .map_err(|_| "failed to lock scan".to_string())?;
    let previous_revision = read_analytics_revision_internal(connection)?;

    let resolved_copilot = resolve_copilot_root(root_dir.as_deref());
    let resolved_opencode = resolve_opencode_root(opencode_root.as_deref()).ok();
    let resolved_codex = resolve_codex_root(codex_root.as_deref()).ok();
    let resolved_claude = resolve_claude_root(claude_root.as_deref()).ok();
    let resolved_antigravity = resolve_antigravity_root(antigravity_root.as_deref()).ok();
    let providers = enabled_providers.unwrap_or_else(default_enabled_providers);
    let show_archived = show_archived.unwrap_or(false);
    let scope_changed = if let Some(scope) = analytics_scope_key {
        !read_analytics_catalog_scope(connection)?.is_some_and(|previous| previous.key == scope)
    } else {
        false
    };
    let force = force_full.unwrap_or(false) || scope_changed;

    let mut all_sessions: Vec<SessionInfo> = Vec::new();
    let mut failed = Vec::new();

    // ── Copilot provider ──────────────────────────────────────────────────────
    if providers.iter().any(|p| p == "copilot") {
        let mut copilot_guard = scan_cache
            .copilot
            .lock()
            .map_err(|_| "failed to lock copilot scan cache".to_string())?;

        if copilot_guard.is_none() {
            let sessions =
                load_sessions_cache_from_db(connection, Some(COPILOT_PROVIDER)).unwrap_or_default();
            let mtimes =
                load_session_mtimes_from_db(connection, COPILOT_PROVIDER).unwrap_or_default();
            let (last_full_scan_at, last_cursor) =
                load_scan_state_from_db(connection, COPILOT_PROVIDER).unwrap_or((0, 0));
            *copilot_guard = Some(ProviderCache {
                sessions,
                session_mtimes: mtimes,
                last_full_scan_at: instant_from_unix_secs(last_full_scan_at),
                last_cursor,
            });
        }

        let copilot_force_full = force
            || copilot_guard
                .as_ref()
                .map(|cache| {
                    cache.sessions.is_empty()
                        || resolved_copilot.as_ref().is_ok_and(|root| {
                            cache
                                .sessions
                                .iter()
                                .any(|session| !Path::new(&session.session_dir).starts_with(root))
                        })
                })
                .unwrap_or(true);

        let result = (|| -> Result<(), String> {
            let resolved_copilot = resolved_copilot?;
            if should_full_scan(&copilot_guard, copilot_force_full) {
                let mut sessions =
                    scan_session_dir(&resolved_copilot.join("session-state"), false, connection)?;
                if show_archived {
                    sessions.extend(scan_session_dir(
                        &resolved_copilot.join("session-state-archive"),
                        true,
                        connection,
                    )?);
                }

                let mut mtimes = HashMap::new();
                for session in &sessions {
                    let dir = PathBuf::from(&session.session_dir);
                    mtimes.insert(session.id.clone(), dir_mtime_secs(&dir));
                }

                *copilot_guard = Some(ProviderCache {
                    sessions: sessions.clone(),
                    session_mtimes: mtimes,
                    last_full_scan_at: Instant::now(),
                    last_cursor: 0,
                });
            } else {
                let mut cache = copilot_guard
                    .as_ref()
                    .expect("cache is initialized")
                    .clone();
                scan_copilot_incremental_internal(
                    &resolved_copilot.join("session-state"),
                    false,
                    connection,
                    &mut cache,
                )?;
                if show_archived {
                    scan_copilot_incremental_internal(
                        &resolved_copilot.join("session-state-archive"),
                        true,
                        connection,
                        &mut cache,
                    )?;
                }
                *copilot_guard = Some(cache);
            }
            Ok(())
        })();
        if result.is_err() {
            failed.push(COPILOT_PROVIDER);
        }
        all_sessions.extend(
            copilot_guard
                .iter()
                .flat_map(|cache| cache.sessions.iter().cloned()),
        );
    }

    // ── OpenCode provider ─────────────────────────────────────────────────────
    if providers.iter().any(|p| p == "opencode") {
        if let Some(oc_root) = &resolved_opencode {
            let mut oc_guard = scan_cache
                .opencode
                .lock()
                .map_err(|_| "failed to lock opencode scan cache".to_string())?;

            if oc_guard.is_none() {
                let sessions = load_sessions_cache_from_db(connection, Some(OPENCODE_PROVIDER))
                    .unwrap_or_default();
                let (last_full_scan_at, last_cursor) =
                    load_scan_state_from_db(connection, OPENCODE_PROVIDER).unwrap_or((0, 0));
                *oc_guard = Some(ProviderCache {
                    sessions,
                    session_mtimes: HashMap::new(),
                    last_full_scan_at: instant_from_unix_secs(last_full_scan_at),
                    last_cursor,
                });
            }

            let opencode_force_full = force
                || oc_guard
                    .as_ref()
                    .map(|cache| {
                        cache.sessions.is_empty()
                            || cache.sessions.iter().any(|session| {
                                !Path::new(&session.session_dir).starts_with(oc_root)
                            })
                    })
                    .unwrap_or(true);

            if should_full_scan(&oc_guard, opencode_force_full) {
                match scan_opencode_sessions_internal(oc_root, show_archived, connection)
                    .and_then(|sessions| Ok((sessions, get_opencode_max_cursor(oc_root)?)))
                {
                    Ok((sessions, max_cursor)) => {
                        *oc_guard = Some(ProviderCache {
                            sessions: sessions.clone(),
                            session_mtimes: HashMap::new(),
                            last_full_scan_at: Instant::now(),
                            last_cursor: max_cursor,
                        });
                        all_sessions.extend(sessions);
                    }
                    Err(error) => {
                        eprintln!("opencode provider error: {error}");
                        failed.push(OPENCODE_PROVIDER);
                        all_sessions.extend(
                            oc_guard
                                .iter()
                                .flat_map(|cache| cache.sessions.iter().cloned()),
                        );
                    }
                }
            } else {
                let mut cache = oc_guard.as_ref().expect("cache is initialized").clone();
                if let Err(e) = scan_opencode_incremental_internal(
                    oc_root,
                    show_archived,
                    connection,
                    &mut cache,
                ) {
                    eprintln!("opencode incremental scan error: {e}");
                    failed.push(OPENCODE_PROVIDER);
                } else {
                    *oc_guard = Some(cache);
                }
                all_sessions.extend(
                    oc_guard
                        .iter()
                        .flat_map(|cache| cache.sessions.iter().cloned()),
                );
            }
        }
    }

    // ── Codex provider ────────────────────────────────────────────────────────
    if providers.iter().any(|p| p == CODEX_PROVIDER) {
        if let Some(codex_root) = &resolved_codex {
            let mut codex_guard = scan_cache
                .codex
                .lock()
                .map_err(|_| "failed to lock codex scan cache".to_string())?;

            if codex_guard.is_none() {
                let sessions = load_sessions_cache_from_db(connection, Some(CODEX_PROVIDER))
                    .unwrap_or_default();
                let mtimes =
                    load_session_mtimes_from_db(connection, CODEX_PROVIDER).unwrap_or_default();
                let (last_full_scan_at, last_cursor) =
                    load_scan_state_from_db(connection, CODEX_PROVIDER).unwrap_or((0, 0));
                *codex_guard = Some(ProviderCache {
                    sessions,
                    session_mtimes: mtimes,
                    last_full_scan_at: instant_from_unix_secs(last_full_scan_at),
                    last_cursor,
                });
            }

            let codex_force_full = force
                || codex_guard
                    .as_ref()
                    .map(|cache| cache.sessions.is_empty())
                    .unwrap_or(true);

            if should_full_scan(&codex_guard, codex_force_full) {
                match scan_codex_sessions_internal(codex_root, show_archived, connection) {
                    Ok(sessions) => {
                        let mtimes = build_codex_session_mtimes(&sessions);
                        *codex_guard = Some(ProviderCache {
                            sessions: sessions.clone(),
                            session_mtimes: mtimes,
                            last_full_scan_at: Instant::now(),
                            last_cursor: 0,
                        });
                        all_sessions.extend(sessions);
                    }
                    Err(error) => {
                        eprintln!("codex provider error: {error}");
                        failed.push(CODEX_PROVIDER);
                        all_sessions.extend(
                            codex_guard
                                .iter()
                                .flat_map(|cache| cache.sessions.iter().cloned()),
                        );
                    }
                }
            } else {
                let mut cache = codex_guard.as_ref().expect("cache is initialized").clone();
                if let Err(error) = scan_codex_incremental_internal(
                    codex_root,
                    show_archived,
                    connection,
                    &mut cache,
                ) {
                    eprintln!("codex incremental scan error: {error}");
                    failed.push(CODEX_PROVIDER);
                } else {
                    *codex_guard = Some(cache);
                }
                all_sessions.extend(
                    codex_guard
                        .iter()
                        .flat_map(|cache| cache.sessions.iter().cloned()),
                );
            }
        }
    }

    // ── Claude provider ───────────────────────────────────────────────────────
    if providers.iter().any(|p| p == CLAUDE_PROVIDER) {
        if let Some(claude_root) = &resolved_claude {
            let mut claude_guard = scan_cache
                .claude
                .lock()
                .map_err(|_| "failed to lock claude scan cache".to_string())?;

            if claude_guard.is_none() {
                let sessions = load_sessions_cache_from_db(connection, Some(CLAUDE_PROVIDER))
                    .unwrap_or_default();
                let mtimes =
                    load_session_mtimes_from_db(connection, CLAUDE_PROVIDER).unwrap_or_default();
                let (last_full_scan_at, last_cursor) =
                    load_scan_state_from_db(connection, CLAUDE_PROVIDER).unwrap_or((0, 0));
                *claude_guard = Some(ProviderCache {
                    sessions,
                    session_mtimes: mtimes,
                    last_full_scan_at: instant_from_unix_secs(last_full_scan_at),
                    last_cursor,
                });
            }

            let claude_force_full = force
                || claude_guard
                    .as_ref()
                    .map(|cache| cache.sessions.is_empty())
                    .unwrap_or(true);

            if should_full_scan(&claude_guard, claude_force_full) {
                match scan_claude_sessions_internal(claude_root, show_archived, connection) {
                    Ok(sessions) => {
                        let mtimes = build_claude_session_mtimes(&sessions);
                        *claude_guard = Some(ProviderCache {
                            sessions: sessions.clone(),
                            session_mtimes: mtimes,
                            last_full_scan_at: Instant::now(),
                            last_cursor: 0,
                        });
                        all_sessions.extend(sessions);
                    }
                    Err(error) => {
                        eprintln!("claude provider error: {error}");
                        failed.push(CLAUDE_PROVIDER);
                        all_sessions.extend(
                            claude_guard
                                .iter()
                                .flat_map(|cache| cache.sessions.iter().cloned()),
                        );
                    }
                }
            } else {
                let mut cache = claude_guard.as_ref().expect("cache is initialized").clone();
                if let Err(error) = scan_claude_incremental_internal(
                    claude_root,
                    show_archived,
                    connection,
                    &mut cache,
                ) {
                    eprintln!("claude incremental scan error: {error}");
                    failed.push(CLAUDE_PROVIDER);
                } else {
                    *claude_guard = Some(cache);
                }
                all_sessions.extend(
                    claude_guard
                        .iter()
                        .flat_map(|cache| cache.sessions.iter().cloned()),
                );
            }
        }
    }

    // ── Antigravity provider ──────────────────────────────────────────────────
    if providers.iter().any(|p| p == ANTIGRAVITY_PROVIDER) {
        if let Some(antigravity_root) = &resolved_antigravity {
            let mut antigravity_guard = scan_cache
                .antigravity
                .lock()
                .map_err(|_| "failed to lock antigravity scan cache".to_string())?;

            if antigravity_guard.is_none() {
                let sessions = load_sessions_cache_from_db(connection, Some(ANTIGRAVITY_PROVIDER))
                    .unwrap_or_default();
                let mtimes = load_session_mtimes_from_db(connection, ANTIGRAVITY_PROVIDER)
                    .unwrap_or_default();
                let (last_full_scan_at, last_cursor) =
                    load_scan_state_from_db(connection, ANTIGRAVITY_PROVIDER).unwrap_or((0, 0));
                *antigravity_guard = Some(ProviderCache {
                    sessions,
                    session_mtimes: mtimes,
                    last_full_scan_at: instant_from_unix_secs(last_full_scan_at),
                    last_cursor,
                });
            }

            let antigravity_force_full = force
                || antigravity_guard
                    .as_ref()
                    .map(|cache| cache.sessions.is_empty())
                    .unwrap_or(true);

            if should_full_scan(&antigravity_guard, antigravity_force_full) {
                match scan_antigravity_sessions_internal(
                    antigravity_root,
                    show_archived,
                    connection,
                ) {
                    Ok(sessions) => {
                        let mtimes = build_antigravity_session_mtimes(&sessions);
                        *antigravity_guard = Some(ProviderCache {
                            sessions: sessions.clone(),
                            session_mtimes: mtimes,
                            last_full_scan_at: Instant::now(),
                            last_cursor: 0,
                        });
                        all_sessions.extend(sessions);
                    }
                    Err(error) => {
                        eprintln!("antigravity provider error: {error}");
                        failed.push(ANTIGRAVITY_PROVIDER);
                        all_sessions.extend(
                            antigravity_guard
                                .iter()
                                .flat_map(|cache| cache.sessions.iter().cloned()),
                        );
                    }
                }
            } else {
                let mut cache = antigravity_guard
                    .as_ref()
                    .expect("cache is initialized")
                    .clone();
                if let Err(error) = scan_antigravity_incremental_internal(
                    antigravity_root,
                    show_archived,
                    connection,
                    &mut cache,
                ) {
                    eprintln!("antigravity incremental scan error: {error}");
                    failed.push(ANTIGRAVITY_PROVIDER);
                } else {
                    *antigravity_guard = Some(cache);
                }
                all_sessions.extend(
                    antigravity_guard
                        .iter()
                        .flat_map(|cache| cache.sessions.iter().cloned()),
                );
            }
        }
    }

    for (provider, resolved) in [
        (OPENCODE_PROVIDER, &resolved_opencode),
        (CODEX_PROVIDER, &resolved_codex),
        (CLAUDE_PROVIDER, &resolved_claude),
        (ANTIGRAVITY_PROVIDER, &resolved_antigravity),
    ] {
        if resolved.is_none() && providers.iter().any(|enabled| enabled == provider) {
            failed.push(provider);
            all_sessions.extend(load_sessions_cache_from_db(connection, Some(provider))?);
        }
    }
    if !show_archived {
        all_sessions.retain(|session| !session.is_archived);
    }
    refresh_session_project_metadata(connection, &mut all_sessions)?;

    apply_session_metadata(connection, &mut all_sessions)?;
    all_sessions.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
    let successful_providers: Vec<_> = providers
        .iter()
        .filter(|provider| !failed.contains(&provider.as_str()))
        .cloned()
        .collect();
    // 冷啟動占位資料必須與本次回傳一致，包含路徑轉換及 Git 專案資訊。
    let source_scope =
        analytics_scope_key.map(|key| (key, providers.as_slice(), failed.as_slice()));
    save_scanned_sessions_cache(
        connection,
        &successful_providers,
        &all_sessions,
        source_scope,
    )?;
    // 顯示快取成功保存後才推進磁碟掃描游標，避免中斷時游標超前而漏掉 session。
    for (provider, provider_cache) in [
        (COPILOT_PROVIDER, &scan_cache.copilot),
        (OPENCODE_PROVIDER, &scan_cache.opencode),
        (CODEX_PROVIDER, &scan_cache.codex),
        (CLAUDE_PROVIDER, &scan_cache.claude),
        (ANTIGRAVITY_PROVIDER, &scan_cache.antigravity),
    ] {
        if !successful_providers
            .iter()
            .any(|enabled| enabled == provider)
        {
            continue;
        }
        let guard = provider_cache
            .lock()
            .map_err(|_| format!("failed to lock {provider} scan cache"))?;
        if let Some(cache) = guard.as_ref() {
            persist_provider_scan_state(connection, provider, cache)?;
        }
    }
    cleanup_usage_for_missing_sessions(connection, &successful_providers)?;

    let analytics_revision = read_analytics_revision_internal(connection)?;
    Ok(SessionsScanResult {
        has_snapshot: !successful_providers.is_empty() || !all_sessions.is_empty(),
        sessions: all_sessions,
        failed_providers: failed,
        analytics_revision,
        analytics_revision_changed: analytics_revision > previous_revision,
    })
}

pub(crate) fn refresh_session_project_metadata(
    connection: &Connection,
    sessions: &mut [SessionInfo],
) -> Result<(), String> {
    apply_session_project_path_remaps(connection, sessions)?;
    // Git 查詢僅在背景掃描執行，冷啟動快取不等待外部程序。
    enrich_sessions_with_git_metadata(sessions);
    Ok(())
}

// 快取讀取只套用資料庫內的路徑對應，不存取專案目錄或呼叫 Git。
pub(crate) fn apply_session_project_path_remaps(
    connection: &Connection,
    sessions: &mut [SessionInfo],
) -> Result<(), String> {
    let path_remaps = list_path_remaps(connection)?;
    if !path_remaps.is_empty() {
        for session in sessions.iter_mut() {
            let old_cwd = session.cwd.clone();
            let old_repo_root = session.repo_root.clone();
            if let Some(cwd) = session.cwd.as_deref() {
                session.cwd = Some(remap_path(cwd, &path_remaps));
            }
            if let Some(repo_root) = session.repo_root.as_deref() {
                session.repo_root = Some(remap_path(repo_root, &path_remaps));
            }
            if session.cwd != old_cwd || session.repo_root != old_repo_root {
                // 目標可能不是 Git 儲存庫；解析失敗時也不能留下舊目錄的名稱與分支。
                session.repo_name = None;
                session.git_branch = None;
            }
            if session.cwd != old_cwd
                || session.repo_root != old_repo_root
                || session
                    .git_main_worktree
                    .as_deref()
                    .is_some_and(|main| remap_path(main, &path_remaps) != main)
            {
                session.git_main_worktree = None;
            }
        }
    }

    Ok(())
}
