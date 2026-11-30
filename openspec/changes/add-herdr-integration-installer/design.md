## Context

- `herdr-status-bar` mod 已存在於 `integrations/herdr/sessionhub-status/`（`main.js`、`mod.json`），目前由 `scripts/install-herdr-status.mjs` 複製到 Herdr 設定資料夾，並從 `layouts/main.json` 產生 `layouts/sessionhub.json`
- Herdr 規則：`layouts/<name>.json` 是一整個視窗；根節點的 `preview` 欄位指定設定畫面的縮圖；隱藏檔（`.` 開頭）不觸發 mod 重新載入；Herdr 自己的版面與 mod 每次啟動都會被覆蓋，自訂的不會
- Herdr 提供 `herdr-app check <mod 資料夾>` 驗證 mod 能否載入，`herdr-app do layout.switch '{"name":"..."}'` 切換版面。`herdr-app` 在 Windows 預設安裝於 `%LOCALAPPDATA%\Programs\herdr-app\`
- 設定頁已有「平台整合管理」卡片（安裝狀態 badge、安裝／更新／移除按鈕），可沿用其樣式與互動
- 活動快照路徑已由 `activity_snapshot::snapshot_file_path()` 決定（macOS 可能在 App Group container）
- 前端測試用 `bun test`（`tests/*.test.ts`），Rust 測試用 `cargo test`，兩者都在 CI 執行

## Goals / Non-Goals

**Goals:**
- App 內完成偵測、安裝、更新、移除、切換版面，行為見 `specs/herdr-integration-installer/spec.md`
- mod 的資料處理邏輯、版面產生、狀態偵測都有自動化測試

**Non-Goals:**
- 不做 Herdr 主版面變動時的自動更新，只顯示「需更新」由使用者決定
- 不支援安裝其他自訂 mod，也不做 symlink／junction 掛載

## Decisions

### 1. mod 與縮圖以 `include_str!` 打包進執行檔

`integrations/herdr/sessionhub-status/{main.js,quota.js,mod.json}` 與 `integrations/herdr/layouts/sessionhub.svg` 在編譯時嵌入 Rust。repo 裡的檔案仍是唯一來源，開發時改了 mod 重新編譯即可。

- 替代方案：Tauri `resources` 打包成外部檔案。需處理各平台資源路徑，且檔案很小，不值得。

### 2. 用安裝標記檔判斷「需更新」

安裝時在 mod 資料夾寫入隱藏檔 `.sessionhub-install.json`，內容為主版面 `main.json` 的 SHA-256（沿用既有 `sha2`）。狀態判斷：

| 條件 | 狀態 |
|---|---|
| 沒有 Herdr 設定資料夾或 `layouts/main.json` | 未偵測到 Herdr |
| mod 資料夾或 `layouts/sessionhub.json` 不存在 | 未安裝 |
| mod 任一檔案內容與內建不同、縮圖不同、標記檔不存在，或 `main.json` 雜湊與標記不同 | 需更新 |
| 其他 | 已安裝 |

mod 檔案直接比對內容，不另存版本號，避免改了 mod 卻忘記升版。用隱藏檔是因為 Herdr 不會因它重新載入 mod。舊腳本裝的沒有標記檔，會被判為「需更新」，按一次更新即可轉為 App 管理。

- 替代方案：在 `sessionhub.json` 根節點加自訂欄位記錄版本。Herdr 未說明是否允許未知欄位，有風險。

### 3. 版面產生邏輯移到 Rust

沿用腳本的規則：遞迴找出 `content.mod == "workspace-status"` 的區塊，必須剛好一個，否則失敗；改為 `sessionhub-status`，`props.snapshotPath` 設為快照路徑（統一正斜線），根節點加 `"preview": "layouts/sessionhub.svg"`。用 `serde_json::Value` 操作，保留主版面其他所有欄位。

所有檔案先在記憶體中準備好（含版面轉換），確認沒有錯誤後才寫入，避免主版面無法辨識時留下半套安裝。

### 4. 內部函式接收 Herdr 資料夾路徑，方便測試

依專案慣例，Tauri command 只負責解析 Herdr 資料夾與快照路徑，再呼叫 `_internal` 函式。`_internal` 函式接收 `herdr_home: &Path` 與 `snapshot_path: &Path`，測試時傳入暫存資料夾。新模組放在 `src-tauri/src/commands/herdr_integration.rs`，與其他 command 模組一致，commands：

- `get_herdr_integration_status` → `HerdrIntegrationStatus { state, herdrHome, cliAvailable }`
- `install_herdr_integration` → 安裝或更新（同一個動作，都是覆寫成內建版本）並回傳驗證結果 `{ verified: "passed" | "failed" | "skipped", message }`
- `uninstall_herdr_integration`
- `switch_herdr_layout`

### 5. 驗證與切換版面透過 `herdr-app` CLI

先在 PATH 找 `herdr-app`，找不到時退回 Windows 預設安裝路徑。安裝後執行 `herdr-app check <mod 資料夾>`，結束碼為 0 視為通過；找不到 CLI 時回報「未驗證」（skipped）。Windows 上加 `CREATE_NO_WINDOW`，避免跳出主控台。

### 6. mod 拆出純邏輯模組 `quota.js`

`main.js` 依賴 Herdr 執行環境才有的 `herdr`、`gpui-kit` 模組，無法在 bun 中匯入。把不依賴 Herdr 的部分移到同資料夾的 `quota.js`（Herdr 支援 mod 內 `./xxx.js` 相對匯入）：`buildQuota`、`toneOf`、`isSnapshotChange`（含 `\\?\` 前綴處理）、`toForwardSlashes` 與常數。`main.js` 只保留畫面與 Herdr API 呼叫。

測試分兩層：
- `tests/herdrStatusMod.test.ts`（bun）：`quota.js` 的各種快照情境；並以靜態檢查確認 `mod.json` 可解析、`main.js` 只匯入 `herdr`、`gpui-kit`、`gpui-base` 或相對路徑
- Rust 單元測試：版面轉換、狀態判斷、安裝／更新／移除只動自己的檔案、主版面無法辨識時不寫入

`herdr-app check` 屬於安裝時的執行期驗證，不放進自動化測試，因為 CI 沒有安裝 Herdr。

### 7. 前端

`SettingsView` 新增「Herdr 整合」卡片，沿用平台整合卡片的 badge 與按鈕樣式。依狀態顯示安裝／更新／移除／切換版面按鈕。更新時提示「會依目前的 Herdr 主版面重新產生 sessionhub 版面」。所有 invoke 集中在 `App.tsx`，以 React Query 查詢狀態，操作後 invalidate。

## Risks / Trade-offs

- [Herdr 改了主版面的狀態列 mod 名稱或結構] → 安裝時找不到唯一的 `workspace-status` 區塊會明確失敗並回報，不會產生壞掉的版面
- [Herdr 的 `props()`、`readTextFile`、`watchFolder` 行為改變] → 安裝後的 `herdr-app check` 只能驗證載入，無法驗證資料讀取；以 `quota.js` 測試覆蓋邏輯，執行期問題仍需實機確認
- [使用者手動改過 `sessionhub.json`] → 更新會覆寫，UI 更新前提示；Herdr 的版面點擊狀態存在 `layouts/.state/`，不受影響
- [macOS 的 Herdr 設定路徑可能不同] → 依 `HERDR_APP_HOME`、`XDG_CONFIG_HOME` 順序判斷，與 Herdr 文件一致；找不到就顯示「未偵測到 Herdr」

## Migration Plan

- 移除 `scripts/install-herdr-status.mjs`。之前用腳本裝的使用者，卡片會顯示「需更新」（沒有標記檔），按更新即可
- 回退：移除整合會刪掉 SessionHub 擁有的三項，Herdr 自動回到其他版面
