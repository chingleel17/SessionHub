# SessionHub

> 把散落在各個 AI coding 工具裡的 session、規格進度與額度，集中到一個桌面視窗。

繁體中文 | [English](README.en.md)

<p>
  <a href="https://github.com/chingleel17/SessionHub/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/chingleel17/SessionHub/ci.yml?branch=main&style=for-the-badge&label=CI" alt="CI status"></a>
  <a href="https://github.com/chingleel17/SessionHub/releases"><img src="https://img.shields.io/github/v/release/chingleel17/SessionHub?style=for-the-badge&color=7c3aed" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS-475569?style=for-the-badge" alt="Platform Windows, macOS">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-16a34a?style=for-the-badge" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/stack-Tauri%202%20%2B%20React%2019%20%2B%20Rust-f97316?style=for-the-badge" alt="Tauri 2, React 19, Rust">
</p>

## 為什麼做這個專案

SessionHub 一開始只是為了看規格。我用 [OpenSpec](https://github.com/Fission-AI/OpenSpec) 開發，但沒有其他工具時，要在 VS Code 裡看有哪些規格、每個變更做到哪裡，非常不方便。

後來又遇到另一個麻煩：開發到一半，電腦更新重啟或系統意外中斷，我就得先找到原本的 session，再重新開終端機把對話接回來。

額度也是。同時使用好幾個平台時，想知道還剩多少、什麼時候重置、有沒有重置券，就得分別打開各平台的 App 或下指令查詢。

所以我把這些資訊放進同一個工具：在一個地方看規格、找回 session、掌握額度，後來也加入 agent 與 MCP 設定的管理。

## 解決了什麼

| 以前 | 有了 SessionHub |
| --- | --- |
| 在編輯器裡逐一開檔案看規格與進度 | 依專案瀏覽 OpenSpec 變更、規格與任務完成度 |
| 電腦重啟後自己找 session、開終端機復原 | 依專案列出各平台在本機的 session，按一下就開啟終端機續接 |
| 不清楚一次對話用了多少資源 | 查看每個 session 的 Token 用量、模型與工具呼叫次數 |
| 打開不同 App 或下指令查額度 | 從桌面 Overlay 或系統匣查看使用率、重置時間與 Codex 重置券 |
| 分別修改各平台的 agent 設定檔 | 在同一個介面管理 Agents、Skills、Commands 與 MCP Server |

支援 GitHub Copilot CLI、OpenCode、Codex、Claude Code 與 Antigravity。各平台可用的功能不同，請見[支援的 Provider](docs/usage.md#支援的-provider)。

## 實際用起來

### 看規格做到哪裡

每個變更的任務完成度一目了然，點開就能閱讀 proposal、design 與 tasks。

![Plans and Specs](./docs/screenshots/plans-and-specs.png)

### 找回並續接 session

Dashboard 依專案整理所有平台的 session，從這裡就能開啟終端機，回到原本的對話。

![SessionHub Dashboard](./docs/screenshots/dashboard.png)

### 隨時看到額度

Overlay 常駐在桌面上，不必切換視窗。精簡版適合快速確認，完整版會列出各平台的額度視窗與重置時間。

![Compact quota overlay](./docs/screenshots/quota-overlay-mini.png)

![Full quota overlay](./docs/screenshots/quota-overlay-full.png)

### 在 Herdr App 裡也能看

如果你使用 Herdr App，可以從 SessionHub 的設定頁安裝整合，直接在 Herdr 裡查看 OpenSpec 進度與額度。詳見 [Herdr App 整合](docs/usage.md#herdr-app-整合)。

## 開始使用

從 [Releases](../../releases) 下載最新版本：

- **Windows 10／11 x64**：下載 `.msi` 或 `-setup.exe`，依安裝精靈完成安裝。
- **macOS（Apple Silicon）**：下載 `.dmg`。App 採 ad-hoc 簽章，首次開啟時請按右鍵並選擇「打開」。

開啟後先到「設定」啟用你使用的平台，回到 Dashboard 就能看到本機的 session。其他設定請見[使用指南](docs/usage.md#初次設定)。

## 資料與隱私

Session 資料從本機讀取，備註與設定也存在本機。SessionHub 沒有自己的雲端後端，不會上傳 session 內容；查詢額度時會連線到各平台的服務。資料存放位置請見[使用指南](docs/usage.md#資料位置與隱私)。

## 了解更多

- [使用指南](docs/usage.md)：初次設定、各平台支援範圍、完整功能與 Herdr App 整合
- [貢獻指南](CONTRIBUTING.md)：開發環境、技術棧、從原始碼建置與 PR 流程
- [變更紀錄](CHANGELOG.md)：各版本的新增、調整與修正
- [安全性政策](SECURITY.md)：私下回報安全漏洞

遇到問題或有想要的功能，歡迎[開 Issue](../../issues/new/choose)。

## 授權

本專案以 [MIT License](LICENSE) 授權。第三方 provider、CLI 與圖示資源仍受其各自授權條款約束。
