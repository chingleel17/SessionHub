# Usage guide

[繁體中文](usage.md) | English

[Back to README](../README.en.md)

## Initial setup

1. Open Settings, select the tools you want to manage under "Enabled platforms", and check each platform's data directory.
2. Check "Terminal path". "Terminal launcher" lets you choose between a separate terminal window and a Herdr tab. Set an external editor if you need one.
3. Install hooks under "Provider integration" so SessionHub can update session status live and send notifications.
4. If you want the overlay, turn on "Show desktop quota overlay", then choose its providers and style.

## Supported providers

| Provider | Session data source | Resume from SessionHub | Quota |
| --- | --- | --- | --- |
| GitHub Copilot CLI | `~/.copilot/session-state/` | Yes | Yes |
| OpenCode | OpenCode data directory | Yes | No account-level quota API; session statistics only |
| Codex | Codex data directory | Yes | Yes, including reset credits |
| Claude Code | `~/.claude/` | Yes | Yes |
| Antigravity (Google Gemini) | `~/.gemini/` brain roots | No | Queried through the local language server |

You can enable or disable each provider and set its data directory in Settings. Available quota details depend on the provider version, sign-in status, and local environment.

## Features

### Sessions and projects

- **Project tabs**: Group sessions by working directory, with keyword search, tags, pinning, and sorting.
- **Session actions**: Resume a conversation in a terminal, copy the resume command, edit `plan.md`, add notes and tags, or archive a session.
- **Session statistics**: See token usage, interaction counts, models used, tool call counts, and duration.
- **Dashboard**: Browse session status by project as a board or list, with totals for token usage, interactions, and spending.

### Plans & Specs

Browse a project's active and archived OpenSpec changes, specs, and task progress, along with `.sisyphus` plans. Tree, List, and Cols views are available.

### Quotas

- **Tray panel**: Click the system tray icon to see each provider's usage, reset times, and update status.
- **Desktop overlay**: "Compact" shows usage as a row of rings; "Full" lists each provider's quota windows, progress bars, and reset times. It can also show sessions waiting for your input.
- **Codex reset credits**: See how many are available and when they expire, and set up expiry reminders or automatic use before they expire.

![Tray quota panel](screenshots/quota-tray.png)

### Agents and MCP

Check each platform's sync status and manage Agents, Skills, Commands, and MCP servers through the GUI.

### Interface language

Available in Traditional Chinese and English.

## Herdr App integration

When Herdr App is detected, you can install the `sessionhub` layout under "Herdr integration" in Settings. It includes two mods and leaves your Herdr main layout unchanged:

| Mod | Purpose |
| --- | --- |
| `sessionhub-openspec` | Shows the current project's OpenSpec changes and task progress in a side panel; requires the `openspec` CLI |
| `sessionhub-status` | Shows quotas, agent counts, and sessions needing attention in the status bar; SessionHub supplies the quota data |

The Spaces, Agents, and footer blocks in the sidebar use Herdr's built-in mods by default. If you switch them to other mods in the `sessionhub` layout, updates keep your choice and block sizes.

## Data locations and privacy

SessionHub primarily reads local provider data. Apart from quota queries required by the providers themselves, session content is not uploaded to a SessionHub-operated service; the project currently has no cloud backend of its own.

App data is stored in `%APPDATA%\SessionHub\` (Windows) or `~/Library/Application Support/SessionHub/` (macOS):

| File | Contents |
| --- | --- |
| `settings.json` | App settings |
| `metadata.db` | Notes, tags, and cache |

On macOS, the activity snapshot `activity-snapshot.json` is written to the App Group container (`~/Library/Group Containers/group.com.ching.sessionhub/`) when available, with the app data directory as a fallback.

Do not post API keys, access tokens, session content, or other sensitive information in issues, screenshots, or pull requests.
