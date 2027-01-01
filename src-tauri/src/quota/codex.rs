use std::env;
use std::time::Duration;

use sha2::{Digest, Sha256};

use crate::types::{
    AppSettings, QuotaSnapshot, QuotaWindow, ResetCreditEntry, ResetCredits, CODEX_PROVIDER,
};

use super::http;
use super::QuotaAdapter;

pub(crate) struct CodexAdapter;

const HOUR_SECONDS: i64 = 60 * 60;
const DAY_SECONDS: i64 = 24 * HOUR_SECONDS;
const FIVE_HOUR_MIN_SECONDS: i64 = HOUR_SECONDS;
const FIVE_HOUR_MAX_SECONDS: i64 = DAY_SECONDS;
const SEVEN_DAY_MIN_SECONDS: i64 = 2 * DAY_SECONDS;
const SEVEN_DAY_MAX_SECONDS: i64 = 14 * DAY_SECONDS;
const RESET_CREDITS_URL: &str = "https://chatgpt.com/backend-api/wham/rate-limit-reset-credits";
const CONSUME_RESET_CREDIT_URL: &str =
    "https://chatgpt.com/backend-api/wham/rate-limit-reset-credits/consume";

fn current_timestamp() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

fn no_auth_snapshot(error_message: impl Into<String>) -> QuotaSnapshot {
    QuotaSnapshot {
        provider: CODEX_PROVIDER.to_string(),
        status: "no_auth".to_string(),
        source: "remote_api".to_string(),
        fetched_at: current_timestamp(),
        error_message: Some(error_message.into()),
        windows: None,
        extra_credits: None,
        reset_credits: None,
        plan: None,
        ..Default::default()
    }
}

fn error_snapshot(error_message: impl Into<String>) -> QuotaSnapshot {
    QuotaSnapshot {
        provider: CODEX_PROVIDER.to_string(),
        status: "error".to_string(),
        source: "remote_api".to_string(),
        fetched_at: current_timestamp(),
        error_message: Some(error_message.into()),
        windows: None,
        extra_credits: None,
        reset_credits: None,
        plan: None,
        ..Default::default()
    }
}

fn format_window_duration(window_seconds: i64) -> String {
    if window_seconds >= DAY_SECONDS {
        format!("{}d", (window_seconds + (DAY_SECONDS / 2)) / DAY_SECONDS)
    } else {
        format!("{}h", (window_seconds + (HOUR_SECONDS / 2)) / HOUR_SECONDS)
    }
}

fn classify_window(window_seconds: i64) -> (String, String) {
    if (FIVE_HOUR_MIN_SECONDS..FIVE_HOUR_MAX_SECONDS).contains(&window_seconds) {
        return ("five_hour".to_string(), "5h".to_string());
    }

    if (SEVEN_DAY_MIN_SECONDS..SEVEN_DAY_MAX_SECONDS).contains(&window_seconds) {
        return ("seven_day".to_string(), "7d".to_string());
    }

    (
        "codex_window".to_string(),
        format_window_duration(window_seconds),
    )
}

pub(crate) struct CodexCredentials {
    access_token: String,
    account_id: Option<String>,
}

impl CodexCredentials {
    #[cfg(test)]
    pub(crate) fn test_credentials(token: &str) -> Self {
        Self {
            access_token: token.into(),
            account_id: Some("test-account".into()),
        }
    }
    pub(crate) fn credential_revision(&self) -> String {
        let mut hash = Sha256::new();
        hash.update(self.access_token.as_bytes());
        hash.update(self.account_id.as_deref().unwrap_or_default().as_bytes());
        hash.finalize().iter().map(|b| format!("{b:02x}")).collect()
    }
    pub(crate) fn scope(&self) -> Option<String> {
        self.account_id
            .as_deref()
            .filter(|id| !id.trim().is_empty())
            .map(|id| {
                format!(
                    "codex:{}",
                    Sha256::digest(id.as_bytes())
                        .iter()
                        .map(|b| format!("{b:02x}"))
                        .collect::<String>()
                )
            })
    }

    pub(crate) fn revision(&self, settings: &AppSettings) -> String {
        let mut hash = Sha256::new();
        hash.update(self.access_token.as_bytes());
        hash.update(self.account_id.as_deref().unwrap_or_default().as_bytes());
        hash.update(
            serde_json::to_vec(&(
                &settings.codex_root,
                &settings.opencode_root,
                settings.codex_reset_credit_reminder_enabled,
                &settings.codex_reset_credit_reminder_time,
                settings.codex_reset_credit_reminder_days_before,
                settings.codex_reset_credit_auto_use_enabled,
            ))
            .unwrap_or_default(),
        );
        hash.update(
            crate::settings::SETTINGS_GENERATION
                .load(std::sync::atomic::Ordering::SeqCst)
                .to_le_bytes(),
        );
        hash.finalize().iter().map(|b| format!("{b:02x}")).collect()
    }
}

pub(crate) fn resolve_credentials(settings: &AppSettings) -> Result<CodexCredentials, String> {
    read_codex_credentials(&settings.codex_root)
        .or_else(|_| read_opencode_openai_credentials(&settings.opencode_root))
}

#[derive(Debug, Clone)]
pub(crate) struct CreditError {
    pub(crate) code: &'static str,
    pub(crate) retry_after: Option<i64>,
    pub(crate) unknown: bool,
}

impl CreditError {
    pub(crate) fn new(code: &'static str) -> Self {
        Self {
            code,
            retry_after: None,
            unknown: false,
        }
    }
}

/// 讀取 Codex CLI 的 auth.json（`$CODEX_HOME/auth.json` 或 `~/.codex/auth.json`）
/// 參考 costats 的 CodexOAuthUsageFetcher 實作
fn read_codex_credentials(codex_root: &str) -> Result<CodexCredentials, String> {
    let auth_path = if !codex_root.trim().is_empty() {
        std::path::PathBuf::from(codex_root.trim()).join("auth.json")
    } else if let Ok(codex_home) = env::var("CODEX_HOME") {
        std::path::PathBuf::from(codex_home.trim()).join("auth.json")
    } else {
        let user_profile = crate::settings::user_profile_env()?;
        std::path::PathBuf::from(user_profile)
            .join(".codex")
            .join("auth.json")
    };

    if !auth_path.exists() {
        return Err(format!("auth.json not found at {}", auth_path.display()));
    }

    let content = std::fs::read_to_string(&auth_path)
        .map_err(|e| format!("failed to read {}: {e}", auth_path.display()))?;
    let json: serde_json::Value =
        serde_json::from_str(&content).map_err(|e| format!("failed to parse auth.json: {e}"))?;

    // 新格式：tokens 物件包含 access_token / account_id
    if let Some(tokens) = json.get("tokens") {
        let access_token = tokens
            .get("access_token")
            .and_then(|v| v.as_str())
            .map(str::to_string);
        let account_id = tokens
            .get("account_id")
            .and_then(|v| v.as_str())
            .map(str::to_string);

        if let Some(access_token) = access_token {
            return Ok(CodexCredentials {
                access_token,
                account_id,
            });
        }
    }

    // 舊格式：直接存放 OPENAI_API_KEY
    if let Some(api_key) = json.get("OPENAI_API_KEY").and_then(|v| v.as_str()) {
        return Ok(CodexCredentials {
            access_token: api_key.to_string(),
            account_id: None,
        });
    }

    Err("no access_token found in auth.json".to_string())
}

/// OpenCode 以 OpenAI（ChatGPT）OAuth 登入時的憑證，與 Codex 使用同一套 ChatGPT token，
/// 可作為 Codex 用量的備援來源（唯讀，不做 token 更新）。
/// 新版 OpenCode 存於 `<opencode_root>/opencode.db` 的 `credential` 表，舊版存於 `auth.json` 的 `openai` 項目；
/// 優先讀資料庫，找不到時才退回 `auth.json`（舊檔可能殘留過期 token）。
fn read_opencode_openai_credentials(opencode_root: &str) -> Result<CodexCredentials, String> {
    let root = if opencode_root.trim().is_empty() {
        crate::settings::default_opencode_root()?
    } else {
        std::path::PathBuf::from(opencode_root.trim())
    };
    if let Some(entry) = read_opencode_db_openai_entry(&root.join("opencode.db")) {
        return parse_opencode_openai_entry(&entry);
    }
    let auth_path = root.join("auth.json");
    let content = std::fs::read_to_string(&auth_path)
        .map_err(|e| format!("failed to read {}: {e}", auth_path.display()))?;
    let json: serde_json::Value = serde_json::from_str(&content)
        .map_err(|e| format!("failed to parse {}: {e}", auth_path.display()))?;
    let openai = json
        .get("openai")
        .ok_or_else(|| format!("no OpenAI OAuth entry in {}", auth_path.display()))?;
    parse_opencode_openai_entry(openai)
}

/// 讀取 OpenCode 資料庫中最新且啟用中的 OpenAI 憑證；資料庫或資料表不存在時回傳 None。
fn read_opencode_db_openai_entry(db_path: &std::path::Path) -> Option<serde_json::Value> {
    use rusqlite::{Connection, OpenFlags, OptionalExtension};

    if !db_path.is_file() {
        return None;
    }
    let connection = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;
    let value: String = connection
        .query_row(
            "SELECT value FROM credential
             WHERE integration_id = 'openai' AND (active IS NULL OR active != 0)
             ORDER BY time_updated DESC LIMIT 1",
            [],
            |row| row.get(0),
        )
        .optional()
        .ok()??;
    serde_json::from_str(&value).ok()
}

fn parse_opencode_openai_entry(entry: &serde_json::Value) -> Result<CodexCredentials, String> {
    if entry.get("type").and_then(|v| v.as_str()) != Some("oauth") {
        return Err("OpenCode OpenAI entry is not OAuth".to_string());
    }
    let access_token = entry
        .get("access")
        .and_then(|v| v.as_str())
        .filter(|v| !v.trim().is_empty())
        .ok_or_else(|| "OpenCode OpenAI entry has no access token".to_string())?
        .to_string();
    if let Some(expires_ms) = entry.get("expires").and_then(|v| v.as_i64()) {
        if chrono::Utc::now().timestamp_millis() >= expires_ms {
            return Err(
                "OpenCode 的 OpenAI token 已過期，請在 OpenCode 中使用一次以自動更新".to_string(),
            );
        }
    }
    let account_id = entry
        .get("accountId")
        .or_else(|| entry.pointer("/metadata/accountID"))
        .and_then(|v| v.as_str())
        .map(str::to_string);
    Ok(CodexCredentials {
        access_token,
        account_id,
    })
}

/// OpenCode 是否已用 OpenAI OAuth 授權（用於決定 Codex 用量監控的預設值）。
pub(crate) fn opencode_has_openai_oauth(opencode_root: &str) -> bool {
    read_opencode_openai_credentials(opencode_root).is_ok()
}

fn resolve_window_seconds(obj: &serde_json::Value, now_timestamp: i64) -> Option<i64> {
    obj.get("limit_window_seconds")
        .and_then(|v| v.as_i64())
        .or_else(|| obj.get("reset_after_seconds").and_then(|v| v.as_i64()))
        .or_else(|| {
            obj.get("reset_at")
                .and_then(|v| v.as_i64())
                .map(|reset_at| reset_at - now_timestamp)
        })
        .filter(|seconds| *seconds > 0)
}

fn parse_window_with_now(obj: &serde_json::Value, now_timestamp: i64) -> Option<QuotaWindow> {
    let used_percent = obj.get("used_percent").and_then(|v| v.as_f64())?;
    let window_seconds = resolve_window_seconds(obj, now_timestamp)?;
    let (window_key, label) = classify_window(window_seconds);
    let resets_at = obj
        .get("reset_at")
        .and_then(|v| v.as_i64())
        .and_then(|secs| chrono::DateTime::from_timestamp(secs, 0))
        .map(|dt| dt.format("%Y-%m-%dT%H:%M:%SZ").to_string());

    Some(QuotaWindow {
        window_key,
        label,
        utilization: used_percent / 100.0,
        resets_at,
        group: None,
    })
}

fn parse_window(obj: &serde_json::Value) -> Option<QuotaWindow> {
    parse_window_with_now(obj, chrono::Utc::now().timestamp())
}

fn normalize_timestamp_value(value: &serde_json::Value) -> Option<String> {
    match value {
        serde_json::Value::Number(number) => number
            .as_i64()
            .and_then(|timestamp| chrono::DateTime::from_timestamp(timestamp, 0))
            .map(|dt| dt.format("%Y-%m-%dT%H:%M:%SZ").to_string()),
        serde_json::Value::String(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return None;
            }

            if let Ok(timestamp) = trimmed.parse::<i64>() {
                return chrono::DateTime::from_timestamp(timestamp, 0)
                    .map(|dt| dt.format("%Y-%m-%dT%H:%M:%SZ").to_string());
            }

            chrono::DateTime::parse_from_rfc3339(trimmed)
                .ok()
                .map(|dt| {
                    dt.with_timezone(&chrono::Utc)
                        .format("%Y-%m-%dT%H:%M:%SZ")
                        .to_string()
                })
        }
        _ => None,
    }
}

fn parse_reset_credit_entry(obj: &serde_json::Value) -> Option<ResetCreditEntry> {
    let status = obj
        .get("status")
        .and_then(|value| value.as_str())
        .unwrap_or_default()
        .to_string();
    let granted_at = obj.get("granted_at").and_then(normalize_timestamp_value);
    let expires_at = obj.get("expires_at").and_then(normalize_timestamp_value);

    if status.is_empty() && granted_at.is_none() && expires_at.is_none() {
        return None;
    }

    Some(ResetCreditEntry {
        id: obj
            .get("id")
            .and_then(|value| value.as_str())
            .map(str::to_string),
        granted_at,
        expires_at,
        status,
    })
}

fn parse_reset_credits_response(body: &serde_json::Value) -> ResetCredits {
    let available_count = body
        .get("available_count")
        .and_then(|value| value.as_u64())
        .and_then(|value| u32::try_from(value).ok())
        .unwrap_or(0);
    let credits = body
        .get("credits")
        .and_then(|value| value.as_array())
        .map(|entries| {
            entries
                .iter()
                .filter_map(parse_reset_credit_entry)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    ResetCredits {
        available_count,
        credits,
    }
}

fn parse_plan(body: &serde_json::Value) -> Option<String> {
    body.get("plan_type")
        .and_then(|value| value.as_str())
        .filter(|value| !value.trim().is_empty() && *value != "unknown")
        .map(str::to_string)
}

fn parse_consume_outcome(body: &serde_json::Value) -> Result<String, String> {
    match body.get("code").and_then(|value| value.as_str()) {
        Some("reset" | "nothing_to_reset" | "no_credit" | "already_redeemed") => {
            Ok(body["code"].as_str().unwrap_or_default().to_string())
        }
        _ => Err("Codex 重置額度回應格式未知，請重新整理用量確認結果".to_string()),
    }
}

pub(crate) fn consume_with_credentials(
    creds: &CodexCredentials,
    request_id: &str,
    credit_id: Option<&str>,
) -> Result<String, CreditError> {
    consume_at(
        creds,
        request_id,
        credit_id,
        CONSUME_RESET_CREDIT_URL,
        Duration::from_secs(10),
    )
}

fn consume_at(
    creds: &CodexCredentials,
    request_id: &str,
    credit_id: Option<&str>,
    url: &str,
    timeout: Duration,
) -> Result<String, CreditError> {
    if request_id.trim().is_empty() || creds.scope().is_none() {
        return Err(CreditError::new("no_auth"));
    }
    let mut payload = serde_json::json!({ "redeem_request_id": request_id });
    if let Some(credit_id) = credit_id {
        payload["credit_id"] = serde_json::json!(credit_id);
    }
    let mut request = http::post(url, Some(timeout))
        .config()
        .max_redirects(0)
        .build()
        .header("Authorization", &format!("Bearer {}", creds.access_token))
        .header("Content-Type", "application/json")
        .header("Accept", "application/json");
    if let Some(account_id) = &creds.account_id {
        request = request.header("ChatGPT-Account-Id", account_id);
    }
    let response = request.send(payload.to_string()).map_err(|_| CreditError {
        code: "unknown",
        retry_after: None,
        unknown: true,
    })?;
    let mut response = match http::classify(response) {
        http::ApiOutcome::Success(response) => response,
        http::ApiOutcome::Unauthorized => return Err(CreditError::new("no_auth")),
        http::ApiOutcome::RateLimited {
            retry_after_seconds,
        } => {
            return Err(CreditError {
                code: "rate_limited",
                retry_after: Some(retry_after_seconds.unwrap_or(60).min(i64::MAX as u64) as i64),
                unknown: false,
            })
        }
        http::ApiOutcome::UnexpectedStatus(_) => {
            return Err(CreditError {
                code: "unknown",
                retry_after: None,
                unknown: true,
            });
        }
    };
    let body: serde_json::Value = response.body_mut().read_json().map_err(|_| CreditError {
        code: "unknown",
        retry_after: None,
        unknown: true,
    })?;
    parse_consume_outcome(&body).map_err(|_| CreditError {
        code: "unknown",
        retry_after: None,
        unknown: true,
    })
}

fn fetch_reset_credits(
    creds: &CodexCredentials,
    settings: &AppSettings,
) -> Result<Option<ResetCredits>, String> {
    match super::reset_credit_automation::query_with_backoff(creds, settings) {
        Ok(credits) => Ok(Some(credits)),
        Err(error) if error.code == "unsupported" => Ok(None),
        Err(error) => Err(error.code.to_string()),
    }
}

pub(crate) fn parse_reset_credits_strict(
    body: &serde_json::Value,
) -> Result<ResetCredits, CreditError> {
    let count = body
        .get("available_count")
        .and_then(|v| v.as_u64())
        .and_then(|v| u32::try_from(v).ok())
        .ok_or_else(|| CreditError::new("invalid_response"))?;
    let entries = body
        .get("credits")
        .and_then(|v| v.as_array())
        .ok_or_else(|| CreditError::new("invalid_response"))?;
    if entries
        .iter()
        .any(|entry| entry.get("status").and_then(|v| v.as_str()).is_none())
    {
        return Err(CreditError::new("invalid_response"));
    }
    let mut credits = parse_reset_credits_response(body);
    credits.available_count = count;
    Ok(credits)
}

pub(crate) fn query_reset_credits(creds: &CodexCredentials) -> Result<ResetCredits, CreditError> {
    let mut request = http::get(RESET_CREDITS_URL, Some(Duration::from_secs(10)))
        .header("Authorization", &format!("Bearer {}", creds.access_token))
        .header("Accept", "application/json");

    if let Some(account_id) = &creds.account_id {
        request = request.header("ChatGPT-Account-Id", account_id);
    }

    let response = request
        .call()
        .map_err(|_| CreditError::new("transient_error"))?;

    let mut response = match http::classify(response) {
        http::ApiOutcome::Success(response) => response,
        // 404 代表該帳號無 reset credits 功能，屬正常情形
        http::ApiOutcome::UnexpectedStatus(404) => return Err(CreditError::new("unsupported")),
        http::ApiOutcome::Unauthorized => return Err(CreditError::new("no_auth")),
        http::ApiOutcome::RateLimited {
            retry_after_seconds,
        } => {
            return Err(CreditError {
                code: "rate_limited",
                retry_after: Some(retry_after_seconds.unwrap_or(60).min(i64::MAX as u64) as i64),
                unknown: false,
            })
        }
        http::ApiOutcome::UnexpectedStatus(status) => {
            return Err(CreditError::new(if status >= 500 {
                "transient_error"
            } else {
                "invalid_response"
            }))
        }
    };

    let body: serde_json::Value = response
        .body_mut()
        .read_json()
        .map_err(|_| CreditError::new("invalid_response"))?;
    parse_reset_credits_strict(&body)
}

impl QuotaAdapter for CodexAdapter {
    fn provider_key(&self) -> &str {
        CODEX_PROVIDER
    }

    fn fetch_snapshot(&self, settings: &AppSettings) -> QuotaSnapshot {
        let creds = match resolve_credentials(settings) {
            Ok(c) => c,
            Err(_) => return no_auth_snapshot("請登入 Codex 或 OpenCode 的 ChatGPT 帳號"),
        };

        let revision = creds.revision(settings);
        let mut snapshot = (|| {
            let mut request = http::get(
                "https://chatgpt.com/backend-api/wham/usage",
                Some(Duration::from_secs(10)),
            )
            .header("Authorization", &format!("Bearer {}", creds.access_token))
            .header("Accept", "application/json");

            if let Some(account_id) = &creds.account_id {
                request = request.header("ChatGPT-Account-Id", account_id);
            }

            let response = match request.call() {
                Ok(r) => r,
                Err(e) => {
                    return error_snapshot(format!("Codex usage API 呼叫失敗: {e}"));
                }
            };

            let mut response = match http::classify(response) {
                http::ApiOutcome::Success(response) => response,
                http::ApiOutcome::Unauthorized => {
                    return no_auth_snapshot(
                        "Codex token 被拒絕，請重新登入 Codex CLI (codex login)",
                    );
                }
                http::ApiOutcome::RateLimited { .. } => {
                    return error_snapshot("Codex usage API 請求過於頻繁，請稍後再試");
                }
                http::ApiOutcome::UnexpectedStatus(status) => {
                    return error_snapshot(format!("Codex usage API 呼叫失敗: HTTP {status}"));
                }
            };

            let body: serde_json::Value = match response.body_mut().read_json() {
                Ok(v) => v,
                Err(e) => {
                    return error_snapshot(format!("failed to parse Codex API response: {e}"))
                }
            };

            let mut windows = Vec::new();
            if let Some(rate_limit) = body.get("rate_limit") {
                if let Some(window) = rate_limit.get("primary_window").and_then(parse_window) {
                    windows.push(window);
                }
                if let Some(window) = rate_limit.get("secondary_window").and_then(parse_window) {
                    windows.push(window);
                }
            }

            let reset_credits = match fetch_reset_credits(&creds, settings) {
                Ok(reset_credits) => reset_credits,
                Err(error) => {
                    eprintln!("[quota][codex] reset credits fetch failed: {error}");
                    None
                }
            };

            QuotaSnapshot {
                provider: CODEX_PROVIDER.to_string(),
                status: "ok".to_string(),
                source: "remote_api".to_string(),
                fetched_at: current_timestamp(),
                error_message: None,
                windows: if windows.is_empty() {
                    None
                } else {
                    Some(windows)
                },
                extra_credits: None,
                reset_credits,
                plan: parse_plan(&body),
                account_scope: creds.scope(),
                account_revision: Some(creds.revision(settings)),
            }
        })();
        snapshot.account_scope = creds.scope();
        snapshot.account_revision = Some(revision);
        snapshot
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reset_credit_strict_query_does_not_turn_missing_fields_into_zero() {
        for body in [
            json!({}),
            json!({"available_count":0}),
            json!({"available_count":"1","credits":[]}),
            json!({"available_count":1,"credits":[{}]}),
        ] {
            assert_eq!(
                parse_reset_credits_strict(&body).unwrap_err().code,
                "invalid_response"
            );
        }
        assert_eq!(
            parse_reset_credits_strict(&json!({"available_count":0,"credits":[]}))
                .unwrap()
                .available_count,
            0
        );
    }

    #[test]
    fn reset_credit_ids_roundtrip_and_old_snapshots_remain_readable() {
        let credits = parse_reset_credits_strict(&json!({"available_count":1,"credits":[{"id":"credit-1","status":"available","expires_at":"2026-12-01T00:00:00Z"}]})).unwrap();
        assert_eq!(credits.credits[0].id.as_deref(), Some("credit-1"));
        let roundtrip: ResetCredits =
            serde_json::from_value(serde_json::to_value(&credits).unwrap()).unwrap();
        assert_eq!(roundtrip, credits);
        let old: ResetCreditEntry =
            serde_json::from_value(json!({"status":"active","expiresAt":null,"grantedAt":null}))
                .unwrap();
        assert_eq!(old.id, None);
    }

    #[test]
    fn reset_credit_identity_is_independent_of_platform_preferences() {
        let _env = crate::shared_env_test_lock()
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let creds = CodexCredentials::test_credentials("test-independent-preferences");
        let mut settings: AppSettings =
            serde_json::from_str(r#"{"copilotRoot":"", "showArchived":false}"#).unwrap();
        let original = creds.revision(&settings);
        settings.enable_quota_monitoring = !settings.enable_quota_monitoring;
        settings.quota_enabled_providers.clear();
        settings.enabled_providers.clear();
        settings.pinned_projects.push("another-project".into());
        assert_eq!(creds.revision(&settings), original);
        settings.codex_reset_credit_reminder_enabled = true;
        assert_ne!(creds.revision(&settings), original);
    }

    #[test]
    fn reset_credit_resolution_preserves_fallback_identity_and_never_exposes_revision() {
        let root = std::env::temp_dir().join(format!(
            "sessionhub-reset-auth-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let oc = root.join("opencode");
        let codex = root.join("codex");
        std::fs::create_dir_all(&oc).unwrap();
        std::fs::write(oc.join("auth.json"),json!({"openai":{"type":"oauth","access":"test-only-fallback","accountId":"account-a"}}).to_string()).unwrap();
        let settings:AppSettings=serde_json::from_value(json!({"copilotRoot":"", "showArchived":false,"codexRoot":codex.to_string_lossy(),"opencodeRoot":oc.to_string_lossy()})).unwrap();
        let fallback = resolve_credentials(&settings).unwrap();
        let scope = fallback.scope().unwrap();
        std::fs::create_dir_all(&codex).unwrap();
        std::fs::write(
            codex.join("auth.json"),
            json!({"tokens":{"access_token":"test-only-codex","account_id":"account-b"}})
                .to_string(),
        )
        .unwrap();
        let selected = resolve_credentials(&settings).unwrap();
        assert_ne!(selected.scope().unwrap(), scope);
        let snapshot = QuotaSnapshot {
            account_scope: Some(scope),
            account_revision: Some(fallback.revision(&settings)),
            ..Default::default()
        };
        let serialized = serde_json::to_string(&snapshot).unwrap();
        assert!(!serialized.contains("test-only"));
        assert!(!serialized.contains("accountRevision"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reset_credit_consume_sends_selected_id() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut request = Vec::new();
            let mut buffer = [0; 1024];
            loop {
                let n = stream.read(&mut buffer).unwrap();
                if n == 0 {
                    break;
                }
                request.extend_from_slice(&buffer[..n]);
                if let Some(pos) = request.windows(4).position(|w| w == b"\r\n\r\n") {
                    let headers = String::from_utf8_lossy(&request[..pos]);
                    let length: usize = headers
                        .lines()
                        .find_map(|line| {
                            line.to_ascii_lowercase()
                                .strip_prefix("content-length:")
                                .and_then(|v| v.trim().parse().ok())
                        })
                        .unwrap();
                    if request.len() >= pos + 4 + length {
                        break;
                    }
                }
            }
            let pos = request.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
            let body: serde_json::Value = serde_json::from_slice(&request[pos + 4..]).unwrap();
            stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 16\r\nConnection: close\r\n\r\n{\"code\":\"reset\"}").unwrap();
            body
        });
        let creds = CodexCredentials {
            access_token: "test-only".into(),
            account_id: Some("test-account".into()),
        };
        assert_eq!(
            consume_at(
                &creds,
                "request",
                Some("earliest"),
                &format!("http://{address}/consume"),
                Duration::from_secs(2)
            )
            .unwrap(),
            "reset"
        );
        assert_eq!(
            server.join().unwrap(),
            json!({"redeem_request_id":"request", "credit_id":"earliest"})
        );
    }

    #[test]
    fn reset_credit_consume_transport_does_not_redirect_or_retry() {
        use std::io::{BufRead, BufReader, Read, Write};
        use std::net::TcpListener;
        use std::sync::{
            atomic::{AtomicBool, AtomicUsize, Ordering},
            Arc,
        };
        for case in [
            "redirect",
            "server_error",
            "invalid_json",
            "timeout",
            "disconnect",
            "unauthorized",
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").expect("listen");
            let address = listener.local_addr().unwrap();
            listener.set_nonblocking(true).unwrap();
            let count = Arc::new(AtomicUsize::new(0));
            let seen = count.clone();
            let done = Arc::new(AtomicBool::new(false));
            let stop = done.clone();
            let server = std::thread::spawn(move || {
                // 客戶端結束後仍先處理完佇列中的連線，才能驗證沒有重送
                loop {
                    let stopping = stop.load(Ordering::SeqCst);
                    if let Ok((mut stream, _)) = listener.accept() {
                        seen.fetch_add(1, Ordering::SeqCst);
                        // Windows 的連線會繼承 listener 的 non-blocking，未還原會在讀到請求前就回應並中斷連線
                        stream.set_nonblocking(false).unwrap();
                        stream
                            .set_read_timeout(Some(Duration::from_secs(2)))
                            .unwrap();
                        // 標頭和本文可能分次抵達；未讀完就關閉連線可能讓 Windows 重設連線。
                        let mut reader = BufReader::new(&mut stream);
                        let mut length = None;
                        for line in reader.by_ref().lines() {
                            let line = line.expect("read request header");
                            if line.is_empty() {
                                break;
                            }
                            if let Some((name, value)) = line.split_once(':') {
                                if name.eq_ignore_ascii_case("content-length") {
                                    length =
                                        Some(value.trim().parse::<u64>().expect("body length"));
                                }
                            }
                        }
                        let length = length.expect("POST must include Content-Length");
                        let received =
                            std::io::copy(&mut reader.take(length), &mut std::io::sink())
                                .expect("read request body");
                        assert_eq!(received, length, "{case}: incomplete request body");
                        if case == "disconnect" {
                            continue;
                        }
                        if case == "timeout" {
                            std::thread::sleep(Duration::from_secs(1));
                        }
                        let response=match case {
                            "redirect"=>format!("HTTP/1.1 307 Temporary Redirect\r\nLocation: http://{address}/other\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"),
                            "server_error"=>"HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into(),
                            "unauthorized"=>"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into(),
                            _=>"HTTP/1.1 200 OK\r\nContent-Length: 1\r\nConnection: close\r\n\r\nx".into(),
                        };
                        let _ = stream.write_all(response.as_bytes());
                    } else if stopping {
                        break;
                    } else {
                        std::thread::sleep(Duration::from_millis(5));
                    }
                }
            });
            let creds = CodexCredentials {
                access_token: "test-only".into(),
                account_id: Some("test-account".into()),
            };
            let result = consume_at(
                &creds,
                "test-request",
                Some("test-credit"),
                &format!("http://{address}/consume"),
                if case == "timeout" {
                    Duration::from_millis(500)
                } else {
                    Duration::from_secs(2)
                },
            );
            done.store(true, Ordering::SeqCst);
            let error = result.expect_err(case);
            assert_eq!(error.unknown, case != "unauthorized", "{case}");
            server.join().unwrap();
            assert_eq!(count.load(Ordering::SeqCst), 1, "{case} must send once");
        }
    }

    #[test]
    fn classify_window_maps_known_and_dynamic_windows() {
        assert_eq!(
            classify_window(18_000),
            ("five_hour".to_string(), "5h".to_string())
        );
        assert_eq!(
            classify_window(604_800),
            ("seven_day".to_string(), "7d".to_string())
        );
        assert_eq!(
            classify_window(2_592_000),
            ("codex_window".to_string(), "30d".to_string())
        );
    }

    #[test]
    fn classify_window_honors_tolerance_boundaries() {
        assert_eq!(
            classify_window(FIVE_HOUR_MIN_SECONDS),
            ("five_hour".to_string(), "5h".to_string())
        );
        assert_eq!(
            classify_window(FIVE_HOUR_MAX_SECONDS - 1),
            ("five_hour".to_string(), "5h".to_string())
        );
        assert_eq!(
            classify_window(FIVE_HOUR_MIN_SECONDS - 1),
            ("codex_window".to_string(), "1h".to_string())
        );
        assert_eq!(
            classify_window(SEVEN_DAY_MIN_SECONDS),
            ("seven_day".to_string(), "7d".to_string())
        );
        assert_eq!(
            classify_window(SEVEN_DAY_MAX_SECONDS - 1),
            ("seven_day".to_string(), "7d".to_string())
        );
        assert_eq!(
            classify_window(SEVEN_DAY_MAX_SECONDS),
            ("codex_window".to_string(), "14d".to_string())
        );
    }

    #[test]
    fn parse_window_uses_reset_after_seconds_when_limit_window_missing() {
        let window = parse_window_with_now(
            &json!({
                "used_percent": 50.0,
                "reset_after_seconds": 604800,
                "reset_at": 1_800_000_000,
            }),
            1_700_000_000,
        )
        .expect("window should parse");

        assert_eq!(window.window_key, "seven_day");
        assert_eq!(window.label, "7d");
    }

    #[test]
    fn parse_window_uses_reset_at_when_other_duration_fields_missing() {
        let now_timestamp = 1_700_000_000;
        let window = parse_window_with_now(
            &json!({
                "used_percent": 25.0,
                "reset_at": now_timestamp + (30 * DAY_SECONDS),
            }),
            now_timestamp,
        )
        .expect("window should parse");

        assert_eq!(window.window_key, "codex_window");
        assert_eq!(window.label, "30d");
    }

    #[test]
    fn parse_reset_credits_response_supports_epoch_timestamps() {
        let parsed = parse_reset_credits_response(&json!({
            "available_count": 2,
            "credits": [
                {
                    "granted_at": 1_720_000_000,
                    "expires_at": 1_720_086_400,
                    "status": "active"
                }
            ]
        }));

        assert_eq!(parsed.available_count, 2);
        assert_eq!(parsed.credits.len(), 1);
        assert_eq!(parsed.credits[0].status, "active");
        assert_eq!(
            parsed.credits[0].granted_at.as_deref(),
            Some("2024-07-03T09:46:40Z")
        );
        assert_eq!(
            parsed.credits[0].expires_at.as_deref(),
            Some("2024-07-04T09:46:40Z")
        );
    }

    #[test]
    fn parse_reset_credits_response_supports_iso_timestamps() {
        let parsed = parse_reset_credits_response(&json!({
            "available_count": 1,
            "credits": [
                {
                    "granted_at": "2026-07-14T08:00:00Z",
                    "expires_at": "2026-07-21T23:59:00+08:00",
                    "status": "active"
                }
            ]
        }));

        assert_eq!(parsed.available_count, 1);
        assert_eq!(
            parsed.credits[0].granted_at.as_deref(),
            Some("2026-07-14T08:00:00Z")
        );
        assert_eq!(
            parsed.credits[0].expires_at.as_deref(),
            Some("2026-07-21T15:59:00Z")
        );
    }

    #[test]
    fn parse_reset_credits_response_is_lenient_for_missing_fields() {
        let parsed = parse_reset_credits_response(&json!({
            "credits": [
                { "status": "expired" },
                { "expires_at": 1_720_086_400 }
            ]
        }));

        assert_eq!(parsed.available_count, 0);
        assert_eq!(parsed.credits.len(), 2);
        assert_eq!(parsed.credits[0].status, "expired");
        assert_eq!(parsed.credits[0].granted_at, None);
        assert_eq!(parsed.credits[1].status, "");
        assert_eq!(
            parsed.credits[1].expires_at.as_deref(),
            Some("2024-07-04T09:46:40Z")
        );
    }

    #[test]
    fn parse_reset_credits_response_handles_empty_list() {
        let parsed = parse_reset_credits_response(&json!({
            "available_count": 0,
            "credits": []
        }));

        assert_eq!(parsed.available_count, 0);
        assert!(parsed.credits.is_empty());
    }

    #[test]
    fn plan_and_reset_outcomes_are_parsed_without_guessing() {
        assert_eq!(
            parse_plan(&json!({ "plan_type": "pro" })),
            Some("pro".to_string())
        );
        assert_eq!(parse_plan(&json!({ "plan_type": "unknown" })), None);
        assert_eq!(
            parse_consume_outcome(&json!({ "code": "reset", "windows_reset": 2 })).as_deref(),
            Ok("reset")
        );
        assert_eq!(
            parse_consume_outcome(&json!({ "code": "no_credit" })).as_deref(),
            Ok("no_credit")
        );
        assert!(parse_consume_outcome(&json!({ "code": "other" })).is_err());
    }

    #[test]
    fn quota_snapshot_deserializes_without_reset_credits_field() {
        let snapshot = serde_json::from_value::<QuotaSnapshot>(json!({
            "provider": "codex",
            "status": "ok",
            "source": "remote_api",
            "fetchedAt": "2026-07-14T08:00:00Z",
            "errorMessage": null,
            "windows": [],
            "extraCredits": null
        }))
        .expect("snapshot should deserialize");

        assert_eq!(snapshot.reset_credits, None);
    }

    /// local_tokens 欄位移除後，SQLite 中既有的舊快照 JSON 仍須可反序列化，
    /// 多餘的 localTokens 鍵由 serde 忽略，不需 DB migration。
    #[test]
    fn quota_snapshot_ignores_legacy_local_tokens_field() {
        let snapshot = serde_json::from_value::<QuotaSnapshot>(json!({
            "provider": "codex",
            "status": "ok",
            "source": "remote_api",
            "fetchedAt": "2026-07-14T08:00:00Z",
            "errorMessage": null,
            "windows": [],
            "localTokens": {
                "inputTokens": 1234,
                "outputTokens": 567,
                "periodLabel": "本月（2026-07）"
            },
            "extraCredits": null
        }))
        .expect("legacy snapshot should still deserialize");

        assert_eq!(snapshot.provider, "codex");
        assert_eq!(snapshot.status, "ok");
    }

    #[test]
    fn codex_adapter_returns_no_auth_when_credentials_missing() {
        let settings = AppSettings {
            claude_root: String::new(),
            copilot_root: String::new(),
            // 同時阻斷 OpenCode OpenAI 授權備援，避免讀到本機登入資料而實際呼叫 API
            opencode_root: "/nonexistent/path/opencode".to_string(),
            codex_root: "/nonexistent/path/.codex".to_string(),
            antigravity_root: String::new(),
            terminal_path: None,
            terminal_launcher: Some(crate::settings::TERMINAL_LAUNCHER_SHELL.to_string()),
            external_editor_path: None,
            show_archived: false,
            pinned_projects: Vec::new(),
            expanded_worktree_groups: Vec::new(),
            manual_projects: Vec::new(),
            hidden_projects: Vec::new(),
            enabled_providers: vec!["codex".to_string()],
            provider_integrations: Vec::new(),
            default_launcher: None,
            enable_intervention_notification: false,
            enable_session_end_notification: false,
            show_status_bar: false,
            analytics_refresh_interval: 30,
            analytics_panel_collapsed: false,
            hook_scripts_path: String::new(),
            claude_quota_reset_day: 1,
            minimize_to_tray: false,
            launch_on_startup: false,
            start_minimized_on_startup: true,
            enable_quota_monitoring: true,
            quota_enabled_providers: crate::types::default_enabled_providers_all(),
            codex_reset_credit_reminder_enabled: false,
            codex_reset_credit_reminder_time: "09:00".into(),
            codex_reset_credit_reminder_days_before: 0,
            codex_reset_credit_auto_use_enabled: false,
            allow_create_project_config_dir: false,
            agents_source_root: String::new(),
            tray_quota_mode: crate::types::TrayQuotaMode::default(),
            tray_quota_primary_provider: None,
            tray_quota_panel_enabled: true,
            quota_overlay_enabled: false,
            quota_overlay_locked: true,
            quota_overlay_opacity: 0.85,
            quota_overlay_providers: Vec::new(),
            quota_overlay_theme: crate::types::OverlayTheme::default(),
            quota_overlay_style: crate::types::OverlayStyle::default(),
            quota_overlay_intervention_enabled: true,
            quota_overlay_intervention_style: crate::types::OverlayInterventionStyle::default(),
            quota_overlay_indicator_side: crate::types::OverlayIndicatorSide::default(),
        };

        let adapter = CodexAdapter;
        let snapshot = adapter.fetch_snapshot(&settings);
        assert_eq!(snapshot.status, "no_auth");
        assert_eq!(snapshot.provider, "codex");
    }

    #[test]
    fn opencode_openai_oauth_is_used_as_codex_fallback() {
        let dir = std::env::temp_dir().join(format!("sessionhub-oc-auth-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let future_ms = chrono::Utc::now().timestamp_millis() + 3_600_000;
        std::fs::write(
            dir.join("auth.json"),
            json!({"openai": {"type": "oauth", "access": "tok", "refresh": "r", "expires": future_ms, "accountId": "acc"}})
                .to_string(),
        )
        .unwrap();
        let creds = read_opencode_openai_credentials(dir.to_str().unwrap()).unwrap();
        assert_eq!(creds.access_token, "tok");
        assert_eq!(creds.account_id.as_deref(), Some("acc"));

        std::fs::write(
            dir.join("auth.json"),
            json!({"openai": {"type": "oauth", "access": "tok", "expires": 1}}).to_string(),
        )
        .unwrap();
        assert!(read_opencode_openai_credentials(dir.to_str().unwrap()).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn opencode_db_credential_takes_precedence_over_stale_auth_json() {
        let dir = std::env::temp_dir().join(format!("sessionhub-oc-db-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("auth.json"),
            json!({"openai": {"type": "oauth", "access": "stale", "expires": 1}}).to_string(),
        )
        .unwrap();
        let future_ms = chrono::Utc::now().timestamp_millis() + 3_600_000;
        let conn = rusqlite::Connection::open(dir.join("opencode.db")).unwrap();
        conn.execute_batch(
            "CREATE TABLE credential (id TEXT PRIMARY KEY, integration_id TEXT, label TEXT NOT NULL,
             value TEXT NOT NULL, connector_id TEXT, method_id TEXT, active INTEGER,
             time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL);",
        )
        .unwrap();
        let value = json!({"type": "oauth", "access": "fresh", "refresh": "r", "expires": future_ms, "metadata": {"accountID": "acc"}});
        conn.execute(
            "INSERT INTO credential VALUES ('c1', 'openai', 'OAuth', ?1, NULL, NULL, NULL, 1, 2)",
            [value.to_string()],
        )
        .unwrap();
        drop(conn);

        let creds = read_opencode_openai_credentials(dir.to_str().unwrap()).unwrap();
        assert_eq!(creds.access_token, "fresh");
        assert_eq!(creds.account_id.as_deref(), Some("acc"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
