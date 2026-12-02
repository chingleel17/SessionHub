# Proposal

> **狀態：暫緩（2026-12-02）**
>
> - 決定：這些設定只做在 Herdr app 的 Settings 內，不做在 SessionHub 設定頁。
> - 暫緩原因：Herdr 的 Settings 分類寫死在 `frame/settings/main.js`，而且 `frame/` 每次啟動都會被重寫，目前沒有開放給 mod 擴充的介面。
> - 重啟條件：Herdr 開放 mod 新增設定分類後，再依該介面重寫本 change。
> - 相關：OpenSpec 面板「依 space 記憶開關」已在 `add-openspec-snapshot-feed` 完成，使用分頁列的按鈕切換，沒有集中的設定畫面。
> - 先前在 SessionHub 設定頁的實作已移出工作區，備份在 `git stash`（訊息：`backup: add-herdr-layout-settings 在 SessionHub 設定頁的實作`）。

## Why

SessionHub 安裝的 sessionhub 版面目前只能整份套用：OpenSpec 按鈕、狀態列額度、側邊欄寬度與各區間距都固定。Herdr 本身沒有 mod 設定介面，使用者想調整就得手改版面 JSON，而且下次按「更新」時會被範本蓋回。把這些選項放進 SessionHub 設定頁，由安裝器依設定產生版面，才能安全地自訂並保留。

## What Changes

- SessionHub「設定 → Herdr 整合」新增「版面選項」區塊，可調整：
  - 是否顯示 OpenSpec 按鈕與面板。
  - 是否顯示狀態列，以及狀態列是否顯示額度。
  - 側邊欄寬度、spaces 與 agents 兩區的高度比例。
  - 工作區內距與區塊間距、終端機內距。
- 提供「恢復預設」，預設值等於內建範本現有數值。
- 整合已安裝時，儲存版面選項即重新產生 sessionhub 版面，Herdr 會即時套用；未安裝時只儲存，安裝時套用。
- 狀態列 mod 支援由版面傳入的「是否顯示額度」設定。
- 不支援調整第三方 mod（`spaces-compact`、`agents-claude-mode`）內部的列高與間距。

## Capabilities

### New Capabilities

- `herdr-layout-settings`: SessionHub 設定頁中的 Herdr 版面選項，涵蓋選項內容、預設與範圍、儲存與套用到 sessionhub 版面的行為。

### Modified Capabilities

（無。版面產生規則由 `add-herdr-openspec-panel` 變更引入的 `herdr-integration-installer` 需求承接；本變更須在其封存後再實作，屆時若需調整該需求再補 delta。）

## Impact

- `src-tauri/src/types/settings.rs`：`AppSettings` 新增 Herdr 版面選項欄位（含預設值與舊設定檔相容），`src/types/index.ts` 同步。
- `src-tauri/src/commands/herdr_integration.rs`：`build_layout` 接收版面選項；儲存設定後若已安裝則重新寫入版面。
- `integrations/herdr/sessionhub-status/`：讀取 `props().showQuota`。
- `src/components/SettingsView.tsx`、`src/App.tsx`、`src/locales/`：設定 UI 與翻譯。
- 相依：`add-herdr-openspec-panel` 須先完成並封存。
