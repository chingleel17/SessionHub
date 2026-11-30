## Why

Herdr 狀態列 mod（`herdr-status-bar`）目前只能用 repo 內的 `scripts/install-herdr-status.mjs` 安裝，從安裝檔裝 App 的使用者手上沒有原始碼，無法使用。且這個腳本是一次性複製 Herdr 主版面，之後 Herdr 更新主版面、或 mod 本身更新時都不會同步，也沒有縮圖。另外 mod 目前沒有任何自動化測試，上一版就出現過「永遠顯示無資料」卻沒有被發現的問題。

## What Changes

- 設定頁新增「Herdr 整合」卡片，可偵測 Herdr、安裝、更新、移除 SessionHub 狀態列，並可一鍵切換到 `sessionhub` 版面
- mod 檔案、版面縮圖打包進 App；安裝時由 App 依使用者目前的 Herdr 主版面產生 `sessionhub` 版面（取代原本的狀態列區塊、帶入本機快照路徑、加上縮圖）
- 偵測「需要更新」：已安裝的 mod 與 App 內建版本不同，或 Herdr 主版面在安裝後有變動時，卡片顯示需更新
- 安裝或更新後，若可執行 `herdr-app`，以 `herdr-app check` 驗證 mod 能正常載入，失敗時回報錯誤
- 新增 mod 的自動化測試：把 mod 的資料處理邏輯抽成可獨立測試的模組並以 `bun test` 測試；版面產生、狀態偵測、安裝與移除以 `cargo test` 測試
- 移除 `scripts/install-herdr-status.mjs`，安裝方式統一由 App 提供

## Capabilities

### New Capabilities

- `herdr-integration-installer`: 由 SessionHub App 偵測、安裝、更新、移除 Herdr 整合（mod、版面與縮圖），並驗證安裝結果

### Modified Capabilities

無。`herdr-status-bar` 的顯示與讀取行為不變，只是內部拆出可測試的模組。

## Impact

- **Rust**：新增 Herdr 整合安裝模組與 Tauri commands（偵測狀態、安裝／更新、移除、切換版面），並在 `invoke_handler![]` 登記；沿用既有的 `sha2` 相依套件
- **前端**：`SettingsView` 新增 Herdr 整合卡片；`App.tsx` 新增對應的 invoke 與 mutation；`src/types/index.ts` 新增狀態型別；zh-TW 與 en-US 翻譯
- **integrations/herdr**：`sessionhub-status/main.js` 拆出 `quota.js`；新增版面縮圖 SVG
- **測試**：新增 `tests/herdrStatusMod.test.ts`、Rust 單元測試
- **移除**：`scripts/install-herdr-status.mjs`
- 會寫入使用者的 Herdr 設定資料夾（預設 `~/.config/herdr-app/`），只動 `mods/sessionhub-status/`、`layouts/sessionhub.json`、`layouts/sessionhub.svg`
