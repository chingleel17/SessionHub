# SessionHub

> One desktop window for the sessions, spec progress, and quotas scattered across your AI coding tools.

[繁體中文](README.md) | English

<p>
  <a href="https://github.com/chingleel17/SessionHub/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/chingleel17/SessionHub/ci.yml?branch=main&style=for-the-badge&label=CI" alt="CI status"></a>
  <a href="https://github.com/chingleel17/SessionHub/releases"><img src="https://img.shields.io/github/v/release/chingleel17/SessionHub?style=for-the-badge&color=7c3aed" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS-475569?style=for-the-badge" alt="Platform Windows, macOS">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-16a34a?style=for-the-badge" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/stack-Tauri%202%20%2B%20React%2019%20%2B%20Rust-f97316?style=for-the-badge" alt="Tauri 2, React 19, Rust">
</p>

## Why I built this

SessionHub started as a way to read specs. I develop with [OpenSpec](https://github.com/Fission-AI/OpenSpec), and without a separate tool, checking which specs exist and how far along each change is inside VS Code was a pain.

Then came another problem. Whenever a system update or an unexpected crash restarted my computer mid-task, I had to track down the session I was in, open a terminal again, and pick the conversation back up.

Quotas were no better. With several platforms in use, finding out how much was left, when it would reset, or whether I had any reset credits meant opening each platform's app or running its commands.

So I put it all in one tool: one place to read specs, get back to sessions, and keep an eye on quotas. Managing agent and MCP settings came later.

## What it solves

| Before | With SessionHub |
| --- | --- |
| Opening files one by one in an editor to check specs and progress | Browse OpenSpec changes, specs, and task completion by project |
| Hunting for sessions and reopening terminals after a restart | See local sessions from every platform by project, and resume one in a terminal with a click |
| Not knowing what a conversation consumed | Check each session's token usage, models, and tool call counts |
| Opening different apps or running commands to check quotas | See usage, reset times, and Codex reset credits from a desktop overlay or the system tray |
| Editing each platform's agent config files separately | Manage Agents, Skills, Commands, and MCP servers in one interface |

SessionHub supports GitHub Copilot CLI, OpenCode, Codex, Claude Code, and Antigravity. Available features vary by platform; see [Supported providers](docs/usage.en.md#supported-providers).

## See it in action

### See how far along your specs are

Task completion is visible for every change. Open one to read its proposal, design, and tasks.

![Plans and Specs](./docs/screenshots/plans-and-specs.png)

### Find and resume a session

The Dashboard groups sessions from every platform by project. Open a terminal from here to return to the original conversation.

![SessionHub Dashboard](./docs/screenshots/dashboard.png)

### Keep quotas in view

The overlay stays on your desktop, so you don't have to switch windows. The compact version is for quick checks; the full version lists each platform's quota windows and reset times.

![Compact quota overlay](./docs/screenshots/quota-overlay-mini.png)

![Full quota overlay](./docs/screenshots/quota-overlay-full.png)

### Use it inside Herdr App

If you use Herdr App, install the integration from SessionHub's settings to see OpenSpec progress and quotas directly in Herdr. See [Herdr App integration](docs/usage.en.md#herdr-app-integration).

## Getting started

Download the latest version from [Releases](../../releases):

- **Windows 10/11 x64**: Download the `.msi` or `-setup.exe` and follow the setup wizard.
- **macOS (Apple Silicon)**: Download the `.dmg`. The app is ad-hoc signed, so right-click it and choose Open the first time you launch it.

Open Settings, enable the platforms you use, and return to the Dashboard to see your local sessions. For other settings, see the [usage guide](docs/usage.en.md#initial-setup).

## Data and privacy

Session data is read from your computer, and notes and settings are stored there too. SessionHub has no cloud backend of its own and does not upload session content; it does contact each platform's service to check quotas. See the [usage guide](docs/usage.en.md#data-locations-and-privacy) for where data is stored.

## Learn more

- [Usage guide](docs/usage.en.md): initial setup, platform support, full feature list, and Herdr App integration
- [Contributing guide](CONTRIBUTING.md) (Traditional Chinese): development environment, tech stack, building from source, and PR process
- [Changelog](CHANGELOG.md) (Traditional Chinese): additions, changes, and fixes in each version
- [Security policy](SECURITY.md) (Traditional Chinese): how to report vulnerabilities privately

Found a problem or want a feature? [Open an issue](../../issues/new/choose).

## License

This project is licensed under the [MIT License](LICENSE). Third-party providers, CLIs, and icon assets remain subject to their respective licenses.
