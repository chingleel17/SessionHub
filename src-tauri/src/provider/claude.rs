use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::db::ensure_parent_dir;
use crate::settings::{resolve_claude_settings_path, resolve_effective_hook_scripts_root};
use crate::types::*;

use super::bridge::read_bridge_diagnostics;
use super::{build_install_failure_status, build_provider_integration_status};

const SESSIONHUB_HOOK_COMMAND_MARKER: &str = "sessionhub-provider-event-bridge";
const HOOK_SCRIPT_VERSION: &str = "8";

const CLAUDE_MANAGED_EVENTS: [&str; 7] = [
    "SessionStart",
    "PreToolUse",
    "PostToolUse",
    "UserPromptSubmit",
    "Stop",
    "Notification",
    "PermissionRequest",
];

// Node.js 主軌（.cjs，強制 CommonJS）。record-event.cjs 自帶 retry，
// 不再需要 db-ops / task-queue 輔助模組。
const MODULE_RECORD_EVENT_JS: &str =
    include_str!("../../../.claude/hooks/modules/record-event.cjs");
const MODULE_NOTIFY_JS: &str = include_str!("../../../.claude/hooks/modules/notify.cjs");
const SCRIPT_ON_SESSION_START_JS: &str =
    include_str!("../../../.claude/hooks/on-session-start.cjs");
const SCRIPT_ON_PRE_TOOL_USE_JS: &str = include_str!("../../../.claude/hooks/on-pre-tool-use.cjs");
const SCRIPT_ON_POST_TOOL_USE_JS: &str =
    include_str!("../../../.claude/hooks/on-post-tool-use.cjs");
const SCRIPT_ON_USER_PROMPT_SUBMIT_JS: &str =
    include_str!("../../../.claude/hooks/on-user-prompt-submit.cjs");
const SCRIPT_ON_STOP_JS: &str = include_str!("../../../.claude/hooks/on-stop.cjs");
const SCRIPT_ON_NOTIFICATION_JS: &str = include_str!("../../../.claude/hooks/on-notification.cjs");
const SCRIPT_ON_PERMISSION_REQUEST_JS: &str =
    include_str!("../../../.claude/hooks/on-permission-request.cjs");

// sh fallback（無 node 環境時的手動退路）
const MODULE_DB_OPS_SH: &str = include_str!("../../../.claude/hooks/modules/db-ops.sh");
const MODULE_TASK_QUEUE_SH: &str = include_str!("../../../.claude/hooks/modules/task-queue.sh");
const MODULE_RECORD_EVENT_SH: &str = include_str!("../../../.claude/hooks/modules/record-event.sh");
const SCRIPT_ON_SESSION_START_SH: &str = include_str!("../../../.claude/hooks/on-session-start.sh");
const SCRIPT_ON_PRE_TOOL_USE_SH: &str = include_str!("../../../.claude/hooks/on-pre-tool-use.sh");
const SCRIPT_ON_POST_TOOL_USE_SH: &str = include_str!("../../../.claude/hooks/on-post-tool-use.sh");
const SCRIPT_ON_USER_PROMPT_SUBMIT_SH: &str =
    include_str!("../../../.claude/hooks/on-user-prompt-submit.sh");
const SCRIPT_ON_STOP_SH: &str = include_str!("../../../.claude/hooks/on-stop.sh");

fn hook_script_entries() -> [(&'static str, &'static str); 17] {
    [
        ("modules/record-event.cjs", MODULE_RECORD_EVENT_JS),
        ("modules/notify.cjs", MODULE_NOTIFY_JS),
        ("on-session-start.cjs", SCRIPT_ON_SESSION_START_JS),
        ("on-pre-tool-use.cjs", SCRIPT_ON_PRE_TOOL_USE_JS),
        ("on-post-tool-use.cjs", SCRIPT_ON_POST_TOOL_USE_JS),
        ("on-user-prompt-submit.cjs", SCRIPT_ON_USER_PROMPT_SUBMIT_JS),
        ("on-stop.cjs", SCRIPT_ON_STOP_JS),
        ("on-notification.cjs", SCRIPT_ON_NOTIFICATION_JS),
        ("on-permission-request.cjs", SCRIPT_ON_PERMISSION_REQUEST_JS),
        ("modules/db-ops.sh", MODULE_DB_OPS_SH),
        ("modules/task-queue.sh", MODULE_TASK_QUEUE_SH),
        ("modules/record-event.sh", MODULE_RECORD_EVENT_SH),
        ("on-session-start.sh", SCRIPT_ON_SESSION_START_SH),
        ("on-pre-tool-use.sh", SCRIPT_ON_PRE_TOOL_USE_SH),
        ("on-post-tool-use.sh", SCRIPT_ON_POST_TOOL_USE_SH),
        ("on-user-prompt-submit.sh", SCRIPT_ON_USER_PROMPT_SUBMIT_SH),
        ("on-stop.sh", SCRIPT_ON_STOP_SH),
    ]
}

pub(crate) fn ensure_claude_hook_scripts_installed(
    hook_scripts_path: Option<&str>,
) -> Result<PathBuf, String> {
    let root = resolve_effective_hook_scripts_root(hook_scripts_path)?;
    for (relative_path, content) in hook_script_entries() {
        let path = root.join(relative_path);
        ensure_parent_dir(&path)?;
        fs::write(&path, content).map_err(|error| {
            format!(
                "failed to write Claude hook script {}: {error}",
                path.display()
            )
        })?;
    }

    let version_path = root.join(".version");
    fs::write(&version_path, HOOK_SCRIPT_VERSION).map_err(|error| {
        format!(
            "failed to write Claude hook version marker {}: {error}",
            version_path.display()
        )
    })?;

    super::install_notification_binary(&root)?;

    Ok(root)
}

/// 支援新巢狀格式 `{ "matcher": "...", "hooks": [{...}] }` 與舊扁平格式
fn is_sessionhub_hook_group(group: &Value) -> bool {
    let contains_marker = |v: &Value| {
        v.as_str()
            .is_some_and(|s| s.contains(SESSIONHUB_HOOK_COMMAND_MARKER))
    };
    if let Some(inner) = group.get("hooks").and_then(Value::as_array) {
        if inner.iter().any(|h| {
            h.get("command").is_some_and(&contains_marker)
                || h.get("commandWindows").is_some_and(&contains_marker)
        }) {
            return true;
        }
    }
    group.get("command").is_some_and(&contains_marker)
        || group.get("commandWindows").is_some_and(&contains_marker)
}

fn sh_single_quoted(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

/// 產生 Node.js 主軌 hook 命令。Claude 以 shell 執行 `command` 欄，
/// shell 會由 PATH 解析 `node`；無 node 環境時可改用磁碟上保留的 .sh 腳本手動退路。
fn render_claude_hook_command(
    script_name: &str,
    custom_hook_scripts_root: Option<&Path>,
    bridge_path: &Path,
) -> String {
    let script_literal = match custom_hook_scripts_root {
        Some(root) => sh_single_quoted(&root.join(script_name).to_string_lossy()),
        None => format!(r#""$HOME/.claude/hooks/{script_name}""#),
    };
    let bridge_literal = sh_single_quoted(&bridge_path.to_string_lossy());
    format!(
        "node {script} --bridge-path {bridge} --provider {provider} # {marker}",
        script = script_literal,
        bridge = bridge_literal,
        provider = CLAUDE_PROVIDER,
        marker = SESSIONHUB_HOOK_COMMAND_MARKER,
    )
}

fn managed_hook_group(command: String, matcher: Option<&str>) -> Value {
    let mut group = json!({
        "hooks": [{
            "type": "command",
            "command": command,
        }]
    });
    if let Some(matcher) = matcher {
        group["matcher"] = Value::String(matcher.to_string());
    }
    group
}

fn render_claude_integration(
    bridge_path: &Path,
    custom_hook_scripts_root: Option<&Path>,
    existing_content: Option<&str>,
    config_path: &Path,
) -> Result<String, String> {
    let mut root: Value = match existing_content {
        None => json!({}),
        Some(c) if c.trim().is_empty() => json!({}),
        Some(c) => serde_json::from_str(c).map_err(|e| {
            format!(
                "settings.json 不是合法的 JSON 格式（可能含有 JSONC 備注）：{e}\n檔案路徑：{}\n請先備份並移除備注後重試，或手動刪除此檔案。",
                config_path.display()
            )
        })?,
    };

    if !root.is_object() {
        root = json!({});
    }

    if !root.get("hooks").is_some_and(Value::is_object) {
        root["hooks"] = json!({});
    }

    let managed_groups: &[(&str, &str, Option<&str>)] = &[
        (
            "SessionStart",
            "on-session-start.cjs",
            Some("startup|resume|clear|compact"),
        ),
        ("PreToolUse", "on-pre-tool-use.cjs", None),
        ("PostToolUse", "on-post-tool-use.cjs", None),
        ("UserPromptSubmit", "on-user-prompt-submit.cjs", None),
        ("Stop", "on-stop.cjs", None),
        (
            "Notification",
            "on-notification.cjs",
            Some("permission_prompt"),
        ),
        ("PermissionRequest", "on-permission-request.cjs", None),
    ];

    for (event_name, script_cjs, matcher) in managed_groups {
        let mut groups = root["hooks"]
            .get(event_name)
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        groups.retain(|group| !is_sessionhub_hook_group(group));
        groups.push(managed_hook_group(
            render_claude_hook_command(script_cjs, custom_hook_scripts_root, bridge_path),
            *matcher,
        ));
        root["hooks"][event_name] = Value::Array(groups);
    }

    serde_json::to_string_pretty(&root).map_err(|e| format!("無法序列化 Claude settings.json：{e}"))
}

fn remove_claude_integration_from_content(
    content: &str,
    config_path: &Path,
) -> Result<String, String> {
    let mut root: Value = serde_json::from_str(content)
        .map_err(|e| format!("settings.json 格式不合法（{}）：{e}", config_path.display()))?;

    if let Some(hooks) = root.get_mut("hooks").and_then(Value::as_object_mut) {
        for event_name in CLAUDE_MANAGED_EVENTS {
            if let Some(arr) = hooks.get_mut(event_name).and_then(Value::as_array_mut) {
                arr.retain(|g| !is_sessionhub_hook_group(g));
                if arr.is_empty() {
                    hooks.remove(event_name);
                }
            }
        }
        if hooks.is_empty() {
            root.as_object_mut().map(|o| o.remove("hooks"));
        }
    }

    serde_json::to_string_pretty(&root).map_err(|e| format!("無法序列化 Claude settings.json：{e}"))
}

fn managed_claude_events_use_bridge_path(root: &Value, path: &Path) -> bool {
    let argument = format!(
        "--bridge-path {} --provider",
        sh_single_quoted(&path.to_string_lossy())
    );
    CLAUDE_MANAGED_EVENTS.iter().all(|event| {
        root["hooks"][event].as_array().is_some_and(|groups| {
            groups
                .iter()
                .filter(|group| is_sessionhub_hook_group(group))
                .any(|group| {
                    group["hooks"].as_array().is_some_and(|hooks| {
                        hooks.iter().any(|hook| {
                            hook["command"].as_str().is_some_and(|command| {
                                command.contains(SESSIONHUB_HOOK_COMMAND_MARKER)
                                    && command.contains(&argument)
                            })
                        })
                    })
                })
        })
    })
}

fn has_all_managed_claude_events(root: &Value) -> bool {
    CLAUDE_MANAGED_EVENTS.iter().all(|event_name| {
        root.get("hooks")
            .and_then(|hooks| hooks.get(*event_name))
            .and_then(Value::as_array)
            .is_some_and(|arr| arr.iter().any(is_sessionhub_hook_group))
    })
}

fn has_any_managed_claude_event(root: &Value) -> bool {
    CLAUDE_MANAGED_EVENTS.iter().any(|event_name| {
        root.get("hooks")
            .and_then(|hooks| hooks.get(*event_name))
            .and_then(Value::as_array)
            .is_some_and(|arr| arr.iter().any(is_sessionhub_hook_group))
    })
}

fn effective_hook_status_path(hook_scripts_path: Option<&str>) -> Option<PathBuf> {
    resolve_effective_hook_scripts_root(hook_scripts_path).ok()
}

fn hook_scripts_are_current(hook_scripts_path: Option<&str>) -> bool {
    resolve_effective_hook_scripts_root(hook_scripts_path)
        .ok()
        .and_then(|root| fs::read_to_string(root.join(".version")).ok())
        .is_some_and(|version| version.trim() == HOOK_SCRIPT_VERSION)
}

pub(crate) fn detect_claude_integration_status(
    hook_scripts_path: Option<&str>,
) -> ProviderIntegrationStatus {
    let diagnostics = read_bridge_diagnostics(CLAUDE_PROVIDER);
    let config_path = match resolve_claude_settings_path() {
        Ok(p) => p,
        Err(error) => {
            return build_provider_integration_status(
                CLAUDE_PROVIDER,
                ProviderIntegrationState::ManualRequired,
                None,
                diagnostics,
                None,
                Some(error),
            );
        }
    };

    let status_path = effective_hook_status_path(hook_scripts_path).or(Some(config_path.clone()));

    if !config_path.exists() {
        return build_provider_integration_status(
            CLAUDE_PROVIDER,
            ProviderIntegrationState::Missing,
            status_path,
            diagnostics,
            None,
            None,
        );
    }

    let content = match fs::read_to_string(&config_path) {
        Ok(c) => c,
        Err(error) => {
            return build_provider_integration_status(
                CLAUDE_PROVIDER,
                ProviderIntegrationState::Error,
                status_path,
                diagnostics,
                None,
                Some(format!(
                    "無法讀取 Claude settings.json（{}）：{error}",
                    config_path.display()
                )),
            );
        }
    };

    let root: Value = match serde_json::from_str(&content) {
        Ok(v) => v,
        Err(error) => {
            return build_provider_integration_status(
                CLAUDE_PROVIDER,
                ProviderIntegrationState::Error,
                status_path,
                diagnostics,
                None,
                Some(format!(
                    "settings.json 格式不合法（{}）：{error}。\n若檔案使用 JSONC 格式（含有 // 或 /* 備注），請移除備注後重試。",
                    config_path.display()
                )),
            );
        }
    };

    let bridge_path_is_current = diagnostics
        .bridge_path
        .as_ref()
        .is_some_and(|path| managed_claude_events_use_bridge_path(&root, path));
    if has_all_managed_claude_events(&root)
        && hook_scripts_are_current(hook_scripts_path)
        && bridge_path_is_current
    {
        build_provider_integration_status(
            CLAUDE_PROVIDER,
            ProviderIntegrationState::Installed,
            status_path,
            diagnostics,
            Some(PROVIDER_INTEGRATION_VERSION),
            None,
        )
    } else if has_any_managed_claude_event(&root) {
        build_provider_integration_status(
            CLAUDE_PROVIDER,
            ProviderIntegrationState::Outdated,
            status_path,
            diagnostics,
            None,
            Some(
                "Claude hook 事件、腳本版本或 bridge 路徑已過期，請重新安裝以套用最新整合。"
                    .to_string(),
            ),
        )
    } else {
        build_provider_integration_status(
            CLAUDE_PROVIDER,
            ProviderIntegrationState::Missing,
            status_path,
            diagnostics,
            None,
            None,
        )
    }
}

pub(crate) fn install_or_update_claude_integration(
    hook_scripts_path: Option<&str>,
) -> ProviderIntegrationStatus {
    let diagnostics = read_bridge_diagnostics(CLAUDE_PROVIDER);
    let config_path = match resolve_claude_settings_path() {
        Ok(p) => p,
        Err(error) => {
            return build_provider_integration_status(
                CLAUDE_PROVIDER,
                ProviderIntegrationState::ManualRequired,
                None,
                diagnostics,
                None,
                Some(error),
            );
        }
    };

    let Some(bridge_path) = diagnostics.bridge_path.clone() else {
        return build_provider_integration_status(
            CLAUDE_PROVIDER,
            ProviderIntegrationState::ManualRequired,
            effective_hook_status_path(hook_scripts_path).or(Some(config_path)),
            diagnostics,
            None,
            Some(
                "無法解析 Claude bridge 路徑。\
                bridge 檔案將在第一次 hook 事件觸發時自動建立（通常位於 <copilot_root>/claude-events.jsonl）。\
                請確認 Claude Root 目錄設定正確後重試。"
                    .to_string(),
            ),
        );
    };

    let hook_scripts_root = match ensure_claude_hook_scripts_installed(hook_scripts_path) {
        Ok(path) => path,
        Err(error) => {
            return build_install_failure_status(
                CLAUDE_PROVIDER,
                effective_hook_status_path(hook_scripts_path).or(Some(config_path)),
                diagnostics,
                error,
            );
        }
    };
    let custom_hook_scripts_root = hook_scripts_path
        .filter(|path| !path.trim().is_empty())
        .map(|_| hook_scripts_root.as_path());

    let existing_content = fs::read_to_string(&config_path).ok();
    let content = match render_claude_integration(
        &bridge_path,
        custom_hook_scripts_root,
        existing_content.as_deref(),
        &config_path,
    ) {
        Ok(c) => c,
        Err(error) => {
            return build_install_failure_status(
                CLAUDE_PROVIDER,
                Some(config_path),
                diagnostics,
                error,
            );
        }
    };

    if let Err(error) = ensure_parent_dir(&config_path)
        .and_then(|_| super::write_provider_integration_file(&config_path, &content))
    {
        return build_install_failure_status(
            CLAUDE_PROVIDER,
            Some(config_path),
            diagnostics,
            error,
        );
    }

    detect_claude_integration_status(hook_scripts_path)
}

/// 移除 SessionHub 安裝的 Claude hook 腳本（原生 `~/.claude/hooks` 或使用者自訂路徑），
/// 保留同目錄中使用者自訂的其他 hook 檔案
fn remove_hook_scripts(hook_scripts_path: Option<&str>) {
    let Ok(root) = resolve_effective_hook_scripts_root(hook_scripts_path) else {
        return;
    };
    super::uninstall_hook_scripts(&root, &hook_script_entries());
    super::uninstall_notification_binary(&root);
}

pub(crate) fn uninstall_claude_integration(
    hook_scripts_path: Option<&str>,
) -> ProviderIntegrationStatus {
    let diagnostics = read_bridge_diagnostics(CLAUDE_PROVIDER);
    let config_path = match resolve_claude_settings_path() {
        Ok(p) => p,
        Err(error) => {
            return build_provider_integration_status(
                CLAUDE_PROVIDER,
                ProviderIntegrationState::ManualRequired,
                None,
                diagnostics,
                None,
                Some(error),
            );
        }
    };

    remove_hook_scripts(hook_scripts_path);

    let status_path = effective_hook_status_path(hook_scripts_path).or(Some(config_path.clone()));

    if !config_path.exists() {
        return build_provider_integration_status(
            CLAUDE_PROVIDER,
            ProviderIntegrationState::Missing,
            status_path,
            diagnostics,
            None,
            None,
        );
    }

    let content = match fs::read_to_string(&config_path) {
        Ok(c) => c,
        Err(error) => {
            return build_provider_integration_status(
                CLAUDE_PROVIDER,
                ProviderIntegrationState::Error,
                status_path,
                diagnostics,
                None,
                Some(format!(
                    "無法讀取 Claude settings.json（{}）：{error}",
                    config_path.display()
                )),
            );
        }
    };

    let new_content = match remove_claude_integration_from_content(&content, &config_path) {
        Ok(c) => c,
        Err(error) => {
            return build_install_failure_status(CLAUDE_PROVIDER, status_path, diagnostics, error);
        }
    };

    if let Err(error) = super::write_provider_integration_file(&config_path, &new_content) {
        return build_install_failure_status(CLAUDE_PROVIDER, status_path, diagnostics, error);
    }

    build_provider_integration_status(
        CLAUDE_PROVIDER,
        ProviderIntegrationState::Missing,
        status_path,
        diagnostics,
        None,
        None,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake_bridge_path() -> PathBuf {
        PathBuf::from("C:/Users/test/AppData/Roaming/SessionHub/provider-bridge/claude.jsonl")
    }

    #[test]
    fn render_integration_has_all_events() {
        let bridge = fake_bridge_path();
        let result =
            render_claude_integration(&bridge, None, None, Path::new("settings.json")).unwrap();
        let v: Value = serde_json::from_str(&result).unwrap();
        for event in CLAUDE_MANAGED_EVENTS {
            assert!(
                v["hooks"][event].is_array(),
                "missing event hook array: {event}"
            );
            let arr = v["hooks"][event].as_array().unwrap();
            assert!(
                arr.iter().any(is_sessionhub_hook_group),
                "no sessionhub group for event: {event}"
            );
        }
    }

    #[test]
    fn reinstall_replaces_absolute_script_paths_without_duplicates() {
        let bridge = fake_bridge_path();
        let custom_root = Path::new("C:/Custom Claude Hooks");
        let first =
            render_claude_integration(&bridge, Some(custom_root), None, Path::new("settings.json"))
                .unwrap();
        let original: Value = serde_json::from_str(&first).unwrap();
        let custom_script = custom_root.join("on-user-prompt-submit.cjs");
        let command = original["hooks"]["UserPromptSubmit"][0]["hooks"][0]["command"]
            .as_str()
            .unwrap();
        assert!(command.starts_with(&format!("node '{}' ", custom_script.display())));

        let second =
            render_claude_integration(&bridge, None, Some(&first), Path::new("settings.json"))
                .unwrap();
        let v: Value = serde_json::from_str(&second).unwrap();
        for event in CLAUDE_MANAGED_EVENTS {
            let arr = v["hooks"][event].as_array().unwrap();
            let count = arr.iter().filter(|g| is_sessionhub_hook_group(g)).count();
            assert_eq!(count, 1, "duplicate sessionhub group for event: {event}");
        }
        assert!(v["hooks"]["UserPromptSubmit"][0]["hooks"][0]["command"]
            .as_str()
            .unwrap()
            .starts_with(r#"node "$HOME/.claude/hooks/on-user-prompt-submit.cjs" "#));
    }

    #[test]
    fn uninstall_removes_all_events() {
        let bridge = fake_bridge_path();
        let installed =
            render_claude_integration(&bridge, None, None, Path::new("settings.json")).unwrap();
        let removed =
            remove_claude_integration_from_content(&installed, Path::new("settings.json")).unwrap();
        let v: Value = serde_json::from_str(&removed).unwrap();
        assert!(
            !has_any_managed_claude_event(&v),
            "hooks should be empty after uninstall"
        );
    }

    #[test]
    fn detect_partial_install_returns_outdated() {
        let marker = SESSIONHUB_HOOK_COMMAND_MARKER;
        let old_settings = format!(
            "{{\"hooks\":{{\"Stop\":[{{\"matcher\":\"\",\"hooks\":[{{\"type\":\"command\",\"command\":\"# {marker}\"}}]}}]}}}}"
        );
        let v: Value = serde_json::from_str(&old_settings).unwrap();
        assert!(
            has_any_managed_claude_event(&v),
            "should detect partial install"
        );
        assert!(
            !has_all_managed_claude_events(&v),
            "should not report as fully installed"
        );
    }

    #[test]
    fn session_start_hook_has_matcher() {
        let bridge = fake_bridge_path();
        let result =
            render_claude_integration(&bridge, None, None, Path::new("settings.json")).unwrap();
        let v: Value = serde_json::from_str(&result).unwrap();
        let arr = v["hooks"]["SessionStart"].as_array().unwrap();
        let group = arr.iter().find(|g| is_sessionhub_hook_group(g)).unwrap();
        assert_eq!(group["matcher"], "startup|resume|clear|compact");
    }

    #[test]
    fn render_integration_uses_script_file_commands() {
        let bridge = fake_bridge_path();
        let result =
            render_claude_integration(&bridge, None, None, Path::new("settings.json")).unwrap();
        // Node 主軌：command 欄以 node 執行 .cjs 腳本
        assert!(result.contains("node "));
        assert!(result.contains("on-session-start.cjs"));
        assert!(result.contains("on-post-tool-use.cjs"));
        assert!(result.contains("on-permission-request.cjs"));
    }

    #[test]
    fn managed_events_reject_legacy_bridge_directory() {
        let old_path = fake_bridge_path();
        let new_path = old_path
            .parent()
            .expect("bridge parent")
            .join("locked-v1")
            .join("claude.jsonl");
        let content = render_claude_integration(&old_path, None, None, Path::new("settings.json"))
            .expect("legacy config");
        let root: Value = serde_json::from_str(&content).expect("parse legacy config");
        assert!(!managed_claude_events_use_bridge_path(&root, &new_path));
        let updated =
            render_claude_integration(&new_path, None, Some(&content), Path::new("settings.json"))
                .expect("updated config");
        let root: Value = serde_json::from_str(&updated).expect("parse updated config");
        assert!(managed_claude_events_use_bridge_path(&root, &new_path));
    }

    #[test]
    fn notification_and_permission_request_hooks_have_expected_matchers() {
        let bridge = fake_bridge_path();
        let result =
            render_claude_integration(&bridge, None, None, Path::new("settings.json")).unwrap();
        let v: Value = serde_json::from_str(&result).unwrap();

        let notification = v["hooks"]["Notification"]
            .as_array()
            .unwrap()
            .iter()
            .find(|group| is_sessionhub_hook_group(group))
            .unwrap();
        assert_eq!(notification["matcher"], "permission_prompt");

        let permission_request = v["hooks"]["PermissionRequest"]
            .as_array()
            .unwrap()
            .iter()
            .find(|group| is_sessionhub_hook_group(group))
            .unwrap();
        assert!(permission_request.get("matcher").is_none());
    }

    #[test]
    fn uninstall_preserves_user_permission_request_hook() {
        let bridge = fake_bridge_path();
        let existing = r#"{"hooks":{"PermissionRequest":[{"hooks":[{"type":"command","command":"node user-hook.cjs"}]}]}}"#;
        let installed =
            render_claude_integration(&bridge, None, Some(existing), Path::new("settings.json"))
                .unwrap();
        let removed =
            remove_claude_integration_from_content(&installed, Path::new("settings.json")).unwrap();
        let v: Value = serde_json::from_str(&removed).unwrap();
        let hooks = v["hooks"]["PermissionRequest"].as_array().unwrap();

        assert_eq!(hooks.len(), 1);
        assert_eq!(hooks[0]["hooks"][0]["command"], "node user-hook.cjs");
    }

    #[test]
    fn hook_script_version_detects_outdated_install() {
        let root = std::env::temp_dir().join(format!(
            "sessionhub-claude-hook-version-{}",
            std::process::id()
        ));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join(".version"), "3").unwrap();
        let root_string = root.to_string_lossy().to_string();
        assert!(!hook_scripts_are_current(Some(&root_string)));

        fs::write(root.join(".version"), HOOK_SCRIPT_VERSION).unwrap();
        assert!(hook_scripts_are_current(Some(&root_string)));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn render_integration_uses_home_relative_scripts_without_command_windows() {
        let bridge = fake_bridge_path();
        let result =
            render_claude_integration(&bridge, None, None, Path::new("settings.json")).unwrap();
        let v: Value = serde_json::from_str(&result).unwrap();
        for event in CLAUDE_MANAGED_EVENTS {
            let arr = v["hooks"][event].as_array().unwrap();
            let group = arr.iter().find(|g| is_sessionhub_hook_group(g)).unwrap();
            let hooks = group["hooks"].as_array().unwrap();
            let hook = &hooks[0];
            let command = hook.get("command").and_then(Value::as_str).unwrap_or("");
            assert!(
                command.starts_with(r#"node "$HOME/.claude/hooks/"#),
                "command should use the default home-relative script for event {event}, got: {command}"
            );
            assert!(
                command.ends_with(&format!(
                    ".cjs\" --bridge-path '{}' --provider claude # {SESSIONHUB_HOOK_COMMAND_MARKER}",
                    bridge.display()
                )),
                "command should preserve the absolute bridge path and marker for event {event}, got: {command}"
            );
            assert!(
                hook.get("commandWindows").is_none(),
                "commandWindows (ps1) should be removed for event {event}"
            );
        }
    }
}
