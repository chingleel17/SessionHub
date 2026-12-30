pub mod activity_snapshot;
pub mod agents_config;
pub mod analytics;
pub mod herdr_integration;
pub mod mcp_config;
pub mod notifications;
pub(crate) mod openspec_snapshot;
pub mod path_remaps;
pub mod plan;
pub mod project_worktrees;
pub mod provider;
pub mod session_todos;
pub mod sessions;
pub mod settings;
pub mod tools;

pub(crate) use activity_snapshot::*;
pub(crate) use agents_config::*;
pub(crate) use analytics::*;
pub(crate) use herdr_integration::*;
pub(crate) use mcp_config::*;
pub(crate) use notifications::*;
pub(crate) use path_remaps::*;
pub(crate) use plan::*;
pub(crate) use project_worktrees::*;
pub(crate) use provider::*;
pub(crate) use session_todos::*;
pub(crate) use sessions::*;
pub(crate) use settings::*;
pub(crate) use tools::*;

pub mod quota;
pub(crate) use quota::*;

use crate::settings::{
    default_antigravity_root, default_claude_root, default_codex_root, default_hook_scripts_root,
    default_opencode_root,
};
use crate::types::{
    default_enabled_providers, default_enabled_providers_all, AppSettings, WatcherState,
};
use crate::watcher::restart_session_watcher_internal;

use self::settings::get_settings_internal;

pub(super) fn restart_provider_watchers_after_integration_change(
    app: &tauri::AppHandle,
    watcher_state: &WatcherState,
    copilot_root_override: Option<&str>,
    codex_root_override: Option<&str>,
) -> Result<(), String> {
    let settings = get_settings_internal().unwrap_or_else(|_| AppSettings {
        copilot_root: copilot_root_override.unwrap_or_default().to_string(),
        opencode_root: default_opencode_root()
            .map(|path| path.to_string_lossy().to_string())
            .unwrap_or_default(),
        codex_root: codex_root_override.map(str::to_string).unwrap_or_else(|| {
            default_codex_root()
                .map(|path| path.to_string_lossy().to_string())
                .unwrap_or_default()
        }),
        claude_root: default_claude_root()
            .map(|path| path.to_string_lossy().to_string())
            .unwrap_or_default(),
        antigravity_root: default_antigravity_root()
            .map(|path| path.to_string_lossy().to_string())
            .unwrap_or_default(),
        hook_scripts_path: default_hook_scripts_root()
            .map(|path| path.to_string_lossy().to_string())
            .unwrap_or_default(),
        claude_quota_reset_day: 1,
        minimize_to_tray: false,
        launch_on_startup: false,
        start_minimized_on_startup: true,
        terminal_path: None,
        terminal_launcher: Some(crate::settings::TERMINAL_LAUNCHER_SHELL.to_string()),
        external_editor_path: None,
        show_archived: false,
        pinned_projects: Vec::new(),
        expanded_worktree_groups: Vec::new(),
        manual_projects: Vec::new(),
        hidden_projects: Vec::new(),
        enabled_providers: default_enabled_providers(),
        provider_integrations: Vec::new(),
        default_launcher: None,
        enable_intervention_notification: true,
        enable_session_end_notification: false,
        show_status_bar: true,
        analytics_refresh_interval: 30,
        analytics_panel_collapsed: false,
        enable_quota_monitoring: true,
        quota_enabled_providers: default_enabled_providers_all(),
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
    });

    let copilot_root = copilot_root_override.unwrap_or(settings.copilot_root.as_str());
    restart_session_watcher_internal(
        app,
        watcher_state,
        Some(copilot_root),
        Some(settings.opencode_root.as_str()),
        Some(settings.codex_root.as_str()),
        Some(settings.claude_root.as_str()),
        &settings.enabled_providers,
    )
}
