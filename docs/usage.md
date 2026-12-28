# 使用指南

繁體中文 | [English](usage.en.md)

[回到 README](../README.md)

## 初次設定

1. 開啟「設定」，在「啟用的平台」勾選要管理的工具，並確認各平台的資料目錄。
2. 確認「終端程式路徑」。「終端啟動器」可選擇獨立的終端機視窗或 Herdr 分頁；需要時再設定外部編輯器。
3. 在「平台整合管理」安裝 hook，讓 SessionHub 即時更新 session 狀態並發送通知。
4. 依需求開啟「顯示桌面常駐 Quota Overlay」，選擇要顯示的 provider 與版型。

## 支援的 Provider

| Provider | Session 資料來源 | 從 SessionHub 續接 | 額度 |
| --- | --- | --- | --- |
| GitHub Copilot CLI | `~/.copilot/session-state/` | 支援 | 支援 |
| OpenCode | OpenCode 資料目錄 | 支援 | 沒有帳號層級的額度 API，僅提供 session 統計 |
| Codex | Codex 資料目錄 | 支援 | 支援，包含重置券 |
| Claude Code | `~/.claude/` | 支援 | 支援 |
| Antigravity（Google Gemini） | `~/.gemini/` brain roots | 不支援 | 透過本機 language server 查詢 |

各 provider 可在設定頁個別啟用、停用並指定資料目錄。實際可取得的額度資訊會依 provider 版本、登入狀態與本機環境而異。

## 功能

### Session 與專案

- **專案分頁**：依工作目錄分組，支援關鍵字搜尋、標籤、釘選與排序。
- **Session 操作**：開啟終端續接對話、複製續接指令、編輯 `plan.md`、加上備註與標籤，或封存 session。
- **Session 統計**：查看 Token 用量、互動次數、使用的模型、工具呼叫次數與時長。
- **Dashboard**：以看板或清單瀏覽各專案的 session 狀態，並彙總 Token 用量、互動次數與花費。

### Plans & Specs

在專案內瀏覽 OpenSpec 的 active／archived changes、規格與任務進度，以及 `.sisyphus` 計畫。提供 Tree、List、Cols 三種檢視模式。

### 額度

- **系統匣面板**：點擊系統匣圖示，查看各 provider 的使用率、重置時間與更新狀態。
- **桌面 Overlay**：「精簡」以一列圓環顯示使用率，「完整」依 provider 列出各額度視窗、進度條與重置時間；也可顯示等待你處理的 session。
- **Codex 重置券**：查看可用數量與到期時間，並設定到期提醒或到期前自動使用。

![系統匣額度面板](screenshots/quota-tray.png)

### Agents 與 MCP

檢視各平台的同步狀態，並以圖形介面管理 Agents、Skills、Commands 與 MCP Server。

### 介面語言

支援繁體中文與英文。

## Herdr App 整合

偵測到 Herdr App 時，可在設定頁的「Herdr 整合」安裝 `sessionhub` 版面。版面包含兩個 mod，不會修改 Herdr 的主版面：

| Mod | 用途 |
| --- | --- |
| `sessionhub-openspec` | 在側邊面板查看目前專案的 OpenSpec changes 與任務進度，需要 `openspec` CLI |
| `sessionhub-status` | 在狀態列顯示額度、agent 數量與待介入提示，額度資料由 SessionHub 提供 |

側欄的 Spaces、Agents 與底部區塊預設使用 Herdr 內建 mod；在 `sessionhub` 版面改用其他 mod 後，更新整合時會保留選擇與區塊尺寸。

## 資料位置與隱私

SessionHub 主要讀取本機 provider 資料。除 provider 本身需要的額度查詢外，不會將 session 內容上傳至 SessionHub 的自有服務；本專案目前沒有自有雲端後端。

應用程式資料位於 `%APPDATA%\SessionHub\`（Windows）或 `~/Library/Application Support/SessionHub/`（macOS）：

| 檔案 | 內容 |
| --- | --- |
| `settings.json` | 應用程式設定 |
| `metadata.db` | 備註、標籤與快取 |

macOS 的活動快照 `activity-snapshot.json` 優先寫入 App Group 容器（`~/Library/Group Containers/group.com.ching.sessionhub/`）；容器不存在時退回應用程式資料目錄。

請勿在 Issue、截圖或 PR 中貼出 API key、Access Token、session 內容或其他敏感資訊。
