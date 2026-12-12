use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use rusqlite::{params, Connection};

use crate::db::{i64_to_u64, u64_to_i64};
use crate::types::*;

// ── Copilot stats cache ──────────────────────────────────────────────────────

pub(crate) fn get_session_stats_cache(
    connection: &Connection,
    session_id: &str,
) -> Result<Option<(i64, SessionStats)>, String> {
    let mut statement = connection
        .prepare(
            "
            SELECT events_mtime, output_tokens, interaction_count, tool_call_count,
                     duration_minutes, models_used, reasoning_count, tool_breakdown, input_tokens,
                     model_metrics
            FROM session_stats
            WHERE session_id = ?1
            ",
        )
        .map_err(|error| format!("failed to prepare session stats cache query: {error}"))?;

    let mut rows = statement
        .query(params![session_id])
        .map_err(|error| format!("failed to query session stats cache: {error}"))?;

    match rows
        .next()
        .map_err(|error| format!("failed to read session stats cache row: {error}"))?
    {
        Some(row) => {
            let events_mtime: i64 = row
                .get(0)
                .map_err(|error| format!("failed to read events_mtime column: {error}"))?;
            let models_used_json: String = row
                .get(5)
                .map_err(|error| format!("failed to read models_used column: {error}"))?;
            let tool_breakdown_json: String = row
                .get(7)
                .map_err(|error| format!("failed to read tool_breakdown column: {error}"))?;

            let models_used = serde_json::from_str::<Vec<String>>(&models_used_json)
                .map_err(|error| format!("failed to deserialize cached models_used: {error}"))?;
            let tool_breakdown = serde_json::from_str::<BTreeMap<String, u32>>(
                &tool_breakdown_json,
            )
            .map_err(|error| format!("failed to deserialize cached tool_breakdown: {error}"))?;
            let model_metrics_json: String = row.get(9).unwrap_or_else(|_| "{}".to_string());
            let model_metrics =
                serde_json::from_str::<BTreeMap<String, ModelMetricsEntry>>(&model_metrics_json)
                    .unwrap_or_default();

            Ok(Some((
                events_mtime,
                SessionStats {
                    output_tokens: row
                        .get::<_, i64>(1)
                        .map(i64_to_u64)
                        .map_err(|error| format!("failed to read output_tokens column: {error}"))?,
                    input_tokens: row
                        .get::<_, i64>(8)
                        .map(i64_to_u64)
                        .map_err(|error| format!("failed to read input_tokens column: {error}"))?,
                    interaction_count: row.get(2).map_err(|error| {
                        format!("failed to read interaction_count column: {error}")
                    })?,
                    tool_call_count: row.get(3).map_err(|error| {
                        format!("failed to read tool_call_count column: {error}")
                    })?,
                    duration_minutes: row.get::<_, i64>(4).map(i64_to_u64).map_err(|error| {
                        format!("failed to read duration_minutes column: {error}")
                    })?,
                    models_used,
                    reasoning_count: row.get(6).map_err(|error| {
                        format!("failed to read reasoning_count column: {error}")
                    })?,
                    tool_breakdown,
                    model_metrics,
                    is_live: false,
                },
            )))
        }
        None => Ok(None),
    }
}

pub(crate) fn upsert_session_stats_cache(
    connection: &Connection,
    session_id: &str,
    events_mtime: i64,
    stats: &SessionStats,
) -> Result<(), String> {
    let models_used_json = serde_json::to_string(&stats.models_used)
        .map_err(|error| format!("failed to serialize models_used: {error}"))?;
    let tool_breakdown_json = serde_json::to_string(&stats.tool_breakdown)
        .map_err(|error| format!("failed to serialize tool_breakdown: {error}"))?;
    let model_metrics_json = serde_json::to_string(&stats.model_metrics)
        .map_err(|error| format!("failed to serialize model_metrics: {error}"))?;

    connection
        .execute(
            "
            INSERT INTO session_stats (
                session_id, events_mtime, output_tokens, input_tokens, interaction_count,
                tool_call_count, duration_minutes, models_used, reasoning_count, tool_breakdown,
                model_metrics
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
            ON CONFLICT(session_id) DO UPDATE SET
                events_mtime = excluded.events_mtime,
                output_tokens = excluded.output_tokens,
                input_tokens = excluded.input_tokens,
                interaction_count = excluded.interaction_count,
                tool_call_count = excluded.tool_call_count,
                duration_minutes = excluded.duration_minutes,
                models_used = excluded.models_used,
                reasoning_count = excluded.reasoning_count,
                tool_breakdown = excluded.tool_breakdown,
                model_metrics = excluded.model_metrics
            ",
            params![
                session_id,
                events_mtime,
                u64_to_i64(stats.output_tokens),
                u64_to_i64(stats.input_tokens),
                stats.interaction_count,
                stats.tool_call_count,
                u64_to_i64(stats.duration_minutes),
                models_used_json,
                stats.reasoning_count,
                tool_breakdown_json,
                model_metrics_json,
            ],
        )
        .map_err(|error| format!("failed to upsert session stats cache: {error}"))?;

    Ok(())
}

pub(crate) fn read_analytics_duration_revision(connection: &Connection) -> Result<u64, String> {
    connection
        .query_row(
            "SELECT revision FROM analytics_duration_revision WHERE singleton = 1",
            [],
            |row| row.get(0),
        )
        .map(i64_to_u64)
        .map_err(|error| format!("failed to read duration revision: {error}"))
}

fn cache_session_duration(
    connection: &Connection,
    session_dir: &str,
    stats: Option<&SessionStats>,
) -> Result<(), String> {
    let result = match stats {
        Some(stats) => connection.execute(
            "INSERT INTO session_durations (session_dir, duration_minutes) VALUES (?1, ?2)
             ON CONFLICT(session_dir) DO UPDATE SET duration_minutes = excluded.duration_minutes
             WHERE session_durations.duration_minutes <> excluded.duration_minutes",
            params![session_dir, u64_to_i64(stats.duration_minutes)],
        ),
        None => connection.execute(
            "DELETE FROM session_durations WHERE session_dir = ?1",
            [session_dir],
        ),
    };
    result.map_err(|error| format!("failed to cache session duration: {error}"))?;
    Ok(())
}

// ── 輔助函式 ─────────────────────────────────────────────────────────────────

pub(crate) fn session_events_mtime(events_path: &Path) -> Result<i64, String> {
    let modified = fs::metadata(events_path)
        .map_err(|error| {
            format!(
                "failed to read metadata for {}: {error}",
                events_path.display()
            )
        })?
        .modified()
        .map_err(|error| {
            format!(
                "failed to read modified time for {}: {error}",
                events_path.display()
            )
        })?;

    let nanos = modified
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("failed to convert modified time to unix epoch: {error}"))?
        .as_nanos();

    i64::try_from(nanos).map_err(|error| format!("failed to convert modified time: {error}"))
}

pub(crate) fn session_id_from_dir(session_dir: &Path) -> String {
    session_dir
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_default()
}

pub(crate) fn is_live_session(session_dir: &Path) -> Result<bool, String> {
    let entries = fs::read_dir(session_dir).map_err(|error| {
        format!(
            "failed to read session dir {}: {error}",
            session_dir.display()
        )
    })?;

    for entry in entries {
        let entry = entry.map_err(|error| format!("failed to read session dir entry: {error}"))?;
        let file_name = entry.file_name().to_string_lossy().to_string();
        if file_name.starts_with("inuse.") && file_name.ends_with(".lock") {
            // 從 inuse.<pid>.lock 取出 PID 並驗證程序是否仍在執行
            let mid = &file_name["inuse.".len()..file_name.len() - ".lock".len()];
            if let Ok(pid) = mid.parse::<u32>() {
                if is_pid_alive(pid) {
                    return Ok(true);
                }
                // PID 已不存在 → 殭屍 lock 檔，繼續找下一個
            } else {
                // 非 PID 格式的 lock 檔 → 保守判定為 live
                return Ok(true);
            }
        }
    }

    Ok(false)
}

/// 檢查指定 PID 的程序是否仍在執行
#[cfg(windows)]
fn is_pid_alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    const STILL_ACTIVE: u32 = 259;
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle == std::ptr::null_mut() {
            return false;
        }
        let mut exit_code: u32 = 0;
        let ok = GetExitCodeProcess(handle, &mut exit_code);
        CloseHandle(handle);
        ok != 0 && exit_code == STILL_ACTIVE
    }
}

#[cfg(not(windows))]
fn is_pid_alive(pid: u32) -> bool {
    // Unix: kill -0 不送訊號，只檢查程序是否存在
    unsafe { libc::kill(pid as i32, 0) == 0 }
}

// ── Copilot: 解析 events.jsonl ───────────────────────────────────────────────

pub(crate) fn parse_session_stats_internal(session_dir: &Path) -> Result<SessionStats, String> {
    let events_path = session_dir.join("events.jsonl");
    let mut stats = SessionStats {
        is_live: is_live_session(session_dir)?,
        ..SessionStats::default()
    };

    let file = fs::File::open(&events_path)
        .map_err(|error| format!("failed to open {}: {error}", events_path.display()))?;
    let reader = BufReader::new(file);
    let mut start_time: Option<chrono::DateTime<chrono::Utc>> = None;
    let mut last_timestamp: Option<chrono::DateTime<chrono::Utc>> = None;
    let mut models_used = BTreeSet::new();

    for line in reader.lines() {
        let line =
            line.map_err(|error| format!("failed to read {}: {error}", events_path.display()))?;

        let event = match serde_json::from_str::<SessionEvent>(&line) {
            Ok(value) => value,
            Err(_) => continue,
        };

        if let Some(timestamp) = event.timestamp.as_deref() {
            if let Ok(parsed) = chrono::DateTime::parse_from_rfc3339(timestamp) {
                last_timestamp = Some(parsed.with_timezone(&chrono::Utc));
            }
        }

        match event.event_type.as_str() {
            "session.start" => {
                if let Ok(data) = serde_json::from_value::<SessionStartData>(event.data) {
                    if let Some(model) =
                        data.selected_model.filter(|value| !value.trim().is_empty())
                    {
                        models_used.insert(model);
                    }
                    if let Some(raw_time) = data.start_time {
                        if let Ok(parsed) = chrono::DateTime::parse_from_rfc3339(&raw_time) {
                            start_time = Some(parsed.with_timezone(&chrono::Utc));
                        }
                    }
                }
            }
            "session.model_change" => {
                if let Ok(data) = serde_json::from_value::<SessionModelChangeData>(event.data) {
                    if let Some(model) = data.new_model.filter(|value| !value.trim().is_empty()) {
                        models_used.insert(model);
                    }
                }
            }
            "user.message" => {
                if let Ok(data) = serde_json::from_value::<TopLevelFilterData>(event.data) {
                    if data.parent_tool_call_id.is_none() {
                        stats.interaction_count += 1;
                    }
                }
            }
            "tool.execution_start" => {
                if let Ok(data) = serde_json::from_value::<ToolExecutionStartData>(event.data) {
                    if data.parent_tool_call_id.is_none() {
                        stats.tool_call_count += 1;
                        let tool_name = data.tool_name.unwrap_or_else(|| "unknown".to_string());
                        *stats.tool_breakdown.entry(tool_name).or_insert(0) += 1;
                    }
                }
            }
            "assistant.message" => {
                if let Ok(data) = serde_json::from_value::<AssistantMessageData>(event.data) {
                    if data.parent_tool_call_id.is_none() {
                        stats.output_tokens += data.output_tokens.unwrap_or(0);
                        if data.reasoning_opaque.is_some() {
                            stats.reasoning_count += 1;
                        }
                    }
                }
            }
            "session.shutdown" => {
                if let Ok(data) = serde_json::from_value::<SessionShutdownData>(event.data) {
                    for (model, metric) in data.model_metrics {
                        if model.trim().is_empty() {
                            continue;
                        }
                        models_used.insert(model.clone());
                        let requests = metric.requests;
                        let usage = metric.usage;
                        stats.model_metrics.insert(
                            model,
                            ModelMetricsEntry {
                                requests_count: requests
                                    .as_ref()
                                    .and_then(|v| v.count)
                                    .unwrap_or(0.0),
                                requests_cost: requests
                                    .as_ref()
                                    .and_then(|v| v.cost)
                                    .unwrap_or(0.0),
                                input_tokens: usage
                                    .as_ref()
                                    .and_then(|v| v.input_tokens)
                                    .unwrap_or(0),
                                output_tokens: usage
                                    .as_ref()
                                    .and_then(|v| v.output_tokens)
                                    .unwrap_or(0),
                            },
                        );
                    }
                }
            }
            _ => {}
        }
    }

    stats.models_used = models_used.into_iter().collect();

    if let (Some(start), Some(end)) = (start_time, last_timestamp) {
        let seconds = (end - start).num_seconds();
        if seconds > 0 {
            stats.duration_minutes = (seconds as u64) / 60;
        }
    }

    Ok(stats)
}

pub(crate) fn extract_copilot_usage(
    session_dir: &Path,
    session_id: &str,
) -> Result<(Vec<UsageEventRecord>, Vec<UsageSessionSummaryRecord>), String> {
    let events_path = session_dir.join("events.jsonl");
    if !events_path.exists() {
        return Ok((Vec::new(), Vec::new()));
    }
    let file = fs::File::open(&events_path)
        .map_err(|error| format!("failed to open Copilot usage source: {error}"))?;
    let mut events = Vec::new();
    let mut summaries = Vec::new();
    let mut current_model: Option<String> = None;
    let mut model_source = "unknown";
    let mut active_from = None;
    let mut active_until = None;
    let mut latest_total_nano_aiu = None;
    let mut has_model_ai_credit_cost = false;

    for (line_index, line) in BufReader::new(file).lines().enumerate() {
        let line = line.map_err(|error| format!("failed to read Copilot usage line: {error}"))?;
        let Ok(event) = serde_json::from_str::<SessionEvent>(&line) else {
            continue;
        };
        let occurred_at = event.timestamp.as_deref().and_then(parse_rfc3339_utc);
        if let Some(timestamp) = occurred_at.as_ref() {
            active_until = Some(timestamp.clone());
        }

        match event.event_type.as_str() {
            "session.start" => {
                if let Ok(data) = serde_json::from_value::<SessionStartData>(event.data) {
                    if let Some(start_time) = data.start_time.as_deref().and_then(parse_rfc3339_utc)
                    {
                        active_from = Some(start_time);
                    } else if active_from.is_none() {
                        active_from = occurred_at;
                    }
                    current_model = data.selected_model.filter(|model| !model.trim().is_empty());
                    model_source = "session_start";
                }
            }
            "session.model_change" => {
                if let Ok(data) = serde_json::from_value::<SessionModelChangeData>(event.data) {
                    if let Some(model) = data.new_model.filter(|model| !model.trim().is_empty()) {
                        current_model = Some(model);
                        model_source = "model_change";
                    }
                }
            }
            "session.usage_checkpoint" => {
                if let Ok(data) = serde_json::from_value::<SessionUsageCheckpointData>(event.data) {
                    let previous = latest_total_nano_aiu.unwrap_or(0.0_f64);
                    let delta = if data.total_nano_aiu >= previous {
                        data.total_nano_aiu - previous
                    } else {
                        data.total_nano_aiu
                    };
                    if delta.is_finite() && delta > 0.0 {
                        if let Some(timestamp) = occurred_at {
                            events.push(UsageEventRecord {
                                provider: "copilot".to_string(),
                                model_provider_id: None,
                                service_tier: None,
                                session_id: session_id.to_string(),
                                source_event_id: format!("ai-credit-checkpoint-{line_index}"),
                                occurred_at: timestamp,
                                cwd: None,
                                model: None,
                                input_tokens: None,
                                output_tokens: None,
                                cache_read_tokens: None,
                                cache_write_tokens: None,
                                reasoning_tokens: None,
                                estimated_usd_micros: Some((delta / 100_000.0).round() as i64),
                                estimated_usd_price_version: Some(
                                    "github-copilot-ai-credit-2026-09-24".to_string(),
                                ),
                                cost_points_micros: None,
                                source_kind: "copilot_ai_credit_checkpoint".to_string(),
                                parser_version: 2,
                            });
                        }
                    }
                    latest_total_nano_aiu = Some(data.total_nano_aiu);
                }
            }
            "assistant.message" => {
                let Ok(data) = serde_json::from_value::<AssistantMessageData>(event.data) else {
                    continue;
                };
                let (Some(timestamp), Some(output_tokens)) = (occurred_at, data.output_tokens)
                else {
                    continue;
                };
                events.push(UsageEventRecord {
                    provider: "copilot".to_string(),
                    model_provider_id: None,
                    service_tier: None,
                    session_id: session_id.to_string(),
                    source_event_id: format!("assistant-output-{line_index}"),
                    occurred_at: timestamp,
                    cwd: None,
                    model: current_model
                        .clone()
                        .or_else(|| Some("unknown".to_string())),
                    input_tokens: None,
                    output_tokens: Some(i64::try_from(output_tokens).unwrap_or(i64::MAX)),
                    cache_read_tokens: None,
                    cache_write_tokens: None,
                    reasoning_tokens: None,
                    estimated_usd_micros: None,
                    estimated_usd_price_version: None,
                    cost_points_micros: None,
                    source_kind: format!("copilot_assistant_output:{model_source}"),
                    parser_version: 1,
                });
            }
            "session.shutdown" => {
                let Ok(data) = serde_json::from_value::<SessionShutdownData>(event.data) else {
                    continue;
                };
                for (model, metric) in data.model_metrics {
                    if model.trim().is_empty() {
                        continue;
                    }
                    let requests_cost = metric
                        .requests
                        .as_ref()
                        .and_then(|value| value.cost)
                        .filter(|value| value.is_finite() && *value >= 0.0)
                        .map(|value| (value * 1_000_000.0).round() as i64);
                    let estimated_usd_micros = metric
                        .total_nano_aiu
                        .filter(|value| value.is_finite() && *value >= 0.0)
                        .map(|value| (value / 100_000.0).round() as i64);
                    has_model_ai_credit_cost |= estimated_usd_micros.is_some();
                    let usage = metric.usage;
                    summaries.push(UsageSessionSummaryRecord {
                        provider: "copilot".to_string(),
                        session_id: session_id.to_string(),
                        // resume 後同一 session 會有多筆 shutdown，以行號區分避免主鍵衝突。
                        source_identity: format!("shutdown:{line_index}:{model}"),
                        cwd: None,
                        model: Some(model),
                        active_from: active_from.clone(),
                        active_until: active_until.clone(),
                        input_tokens: usage
                            .as_ref()
                            .and_then(|value| value.input_tokens)
                            .and_then(|value| value.try_into().ok()),
                        output_tokens: usage
                            .as_ref()
                            .and_then(|value| value.output_tokens)
                            .and_then(|value| value.try_into().ok()),
                        estimated_usd_micros,
                        cost_points_micros: requests_cost,
                        source_kind: "copilot_shutdown_summary".to_string(),
                        parser_version: 2,
                        integrity_status: "summary_only".to_string(),
                    });
                }
            }
            _ => {}
        }
    }
    if !has_model_ai_credit_cost {
        if let Some(estimated_usd_micros) = latest_total_nano_aiu
            .filter(|value| value.is_finite() && *value >= 0.0)
            .map(|value| (value / 100_000.0).round() as i64)
        {
            summaries.push(UsageSessionSummaryRecord {
                provider: "copilot".to_string(),
                session_id: session_id.to_string(),
                source_identity: "usage-checkpoint".to_string(),
                cwd: None,
                model: None,
                active_from,
                active_until,
                input_tokens: None,
                output_tokens: None,
                estimated_usd_micros: Some(estimated_usd_micros),
                cost_points_micros: None,
                source_kind: "copilot_ai_credit_checkpoint".to_string(),
                parser_version: 2,
                integrity_status: "summary_only".to_string(),
            });
        }
    }
    events.sort_by(|left, right| {
        left.occurred_at
            .cmp(&right.occurred_at)
            .then_with(|| left.source_event_id.cmp(&right.source_event_id))
    });
    Ok((events, summaries))
}

fn parse_rfc3339_utc(value: &str) -> Option<String> {
    chrono::DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|timestamp| {
            timestamp
                .with_timezone(&chrono::Utc)
                .to_rfc3339_opts(chrono::SecondsFormat::Nanos, true)
        })
}

#[cfg(test)]
pub(crate) fn provider_usage_capabilities() -> Vec<ProviderUsageCapability> {
    use AnalyticsCoverageStatus::{Partial, SummaryOnly, Unsupported};

    vec![
        ProviderUsageCapability {
            provider: "claude".to_string(),
            token_status: Partial,
            estimated_usd_status: Partial,
            copilot_points_status: Unsupported,
            event_usage_supported: true,
            session_summary_supported: false,
            reason: Some(
                "USD estimates are available only for recognized Claude models".to_string(),
            ),
        },
        ProviderUsageCapability {
            provider: "opencode".to_string(),
            token_status: Partial,
            estimated_usd_status: Unsupported,
            copilot_points_status: Unsupported,
            event_usage_supported: true,
            session_summary_supported: false,
            reason: Some("No validated historical price source is available".to_string()),
        },
        ProviderUsageCapability {
            provider: "copilot".to_string(),
            token_status: Partial,
            estimated_usd_status: Partial,
            copilot_points_status: SummaryOnly,
            event_usage_supported: true,
            session_summary_supported: true,
            reason: Some(
                "Assistant events expose output only; shutdown summaries may include AI credit cost"
                    .to_string(),
            ),
        },
        ProviderUsageCapability {
            provider: "codex".to_string(),
            token_status: Partial,
            estimated_usd_status: Partial,
            copilot_points_status: Unsupported,
            event_usage_supported: true,
            session_summary_supported: false,
            reason: Some(
                "Persisted token counters are supported; cost requires a recognized model and pricing"
                    .to_string(),
            ),
        },
        ProviderUsageCapability {
            provider: "antigravity".to_string(),
            token_status: Unsupported,
            estimated_usd_status: Unsupported,
            copilot_points_status: Unsupported,
            event_usage_supported: false,
            session_summary_supported: false,
            reason: Some("Token analytics is not supported".to_string()),
        },
    ]
}

mod analytics_query;
mod analytics_report;
mod analytics_time;
mod claude;
mod codex;
mod model_pricing;
mod opencode;
mod usage_indexer;

pub(crate) use analytics_query::*;
pub(crate) use analytics_report::*;
pub(crate) use analytics_time::*;
pub(crate) use claude::*;
pub(crate) use codex::*;
pub(crate) use model_pricing::*;
pub(crate) use opencode::*;
pub(crate) use usage_indexer::*;

pub(crate) fn get_session_stats_internal(
    connection: &Connection,
    session_dir: &str,
) -> Result<Option<SessionStats>, String> {
    let stats = read_session_stats_source(connection, session_dir)?;
    cache_session_duration(connection, session_dir, stats.as_ref())?;
    Ok(stats)
}

fn read_session_stats_source(
    connection: &Connection,
    session_dir: &str,
) -> Result<Option<SessionStats>, String> {
    let session_path = PathBuf::from(session_dir);

    // Claude sessions: .jsonl files under ~/.claude/projects/
    if session_path.is_file() && is_claude_session_file(&session_path) {
        let current_mtime = session_events_mtime(&session_path)?;
        if let Some((cached_mtime, cached_stats)) =
            get_session_stats_cache(connection, session_dir)?
        {
            if cached_mtime == current_mtime {
                return Ok(Some(cached_stats));
            }
        }
        let stats = compute_claude_stats(&session_path)?;
        upsert_session_stats_cache(connection, session_dir, current_mtime, &stats)?;
        return Ok(Some(stats));
    }

    if session_path.is_file() {
        return Ok(None);
    }
    let session_id = session_id_from_dir(&session_path);

    if is_opencode_session_dir(&session_path) {
        return get_opencode_session_stats_internal(connection, &session_path, &session_id);
    }

    let events_path = session_path.join("events.jsonl");
    match events_path.metadata() {
        Ok(metadata) if metadata.is_file() => {}
        Ok(_) => {
            return Err(format!(
                "session stats source is not a file: {}",
                events_path.display()
            ))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => {
            return Err(format!(
                "failed to inspect {}: {error}",
                events_path.display()
            ))
        }
    }

    let is_live = is_live_session(&session_path)?;
    let current_mtime = session_events_mtime(&events_path)?;
    if !is_live {
        if let Some((cached_mtime, mut cached_stats)) =
            get_session_stats_cache(connection, session_dir)?
        {
            if cached_mtime == current_mtime {
                cached_stats.is_live = false;
                return Ok(Some(cached_stats));
            }
        }
    }

    let stats = parse_session_stats_internal(&session_path)?;
    if !stats.is_live {
        upsert_session_stats_cache(connection, session_dir, current_mtime, &stats)?;
    }
    Ok(Some(stats))
}

pub(crate) fn backfill_missing_stats_internal(
    connection: &Connection,
    _copilot_root: &Path,
) -> Result<usize, String> {
    let mut statement = connection
        .prepare(
            "
            SELECT sc.session_dir
            FROM sessions_cache sc
            LEFT JOIN session_stats ss ON ss.session_id = sc.session_dir
            LEFT JOIN session_durations sd ON sd.session_dir = sc.session_dir
            WHERE sc.provider = 'copilot'
              AND (ss.session_id IS NULL OR sd.session_dir IS NULL)
              AND sc.has_events = 1
              AND sc.session_dir IS NOT NULL
              AND sc.session_dir != ''
            ORDER BY COALESCE(sc.updated_at, sc.created_at, '') DESC
            LIMIT 50
            ",
        )
        .map_err(|error| format!("failed to prepare missing stats query: {error}"))?;

    let session_rows = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|error| format!("failed to query missing stats rows: {error}"))?;

    let mut session_targets = Vec::new();
    for row in session_rows {
        session_targets
            .push(row.map_err(|error| format!("failed to read missing stats row: {error}"))?);
    }

    let mut processed_count = 0usize;
    for session_dir in session_targets {
        let session_path = PathBuf::from(&session_dir);
        match is_live_session(&session_path) {
            Ok(true) => continue,
            Ok(false) => {}
            Err(error) => {
                eprintln!(
                    "[stats-backfill] failed to inspect live state for {}: {}",
                    session_path.display(),
                    error
                );
                continue;
            }
        }

        let stats = match read_session_stats_source(connection, &session_dir) {
            Ok(Some(stats)) if !stats.is_live => stats,
            Ok(_) => continue,
            Err(error) => {
                eprintln!(
                    "[stats-backfill] failed to parse {}: {}",
                    session_path.display(),
                    error
                );
                continue;
            }
        };

        if let Err(error) = cache_session_duration(connection, &session_dir, Some(&stats)) {
            eprintln!(
                "[stats-backfill] failed to cache {}: {}",
                session_path.display(),
                error
            );
            continue;
        }

        processed_count += 1;
    }

    Ok(processed_count)
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
