## 1. mod 拆出可測試模組

- [x] 1.1 新增 `integrations/herdr/sessionhub-status/quota.js`，移入 `buildQuota`、`toneOf`、`isSnapshotChange`（含 `\\?\` 前綴處理）、`toForwardSlashes` 與平台常數；`main.js` 改由 `./quota.js` 匯入，只保留畫面與 Herdr API；驗證 `herdr-app check` 通過且實機狀態列顯示不變
- [x] 1.2 新增 `tests/herdrStatusMod.test.ts`，涵蓋有效快照、過期、無資料、格式錯誤、平台排序、未知平台縮寫、用量上下限、50%／80% 色階門檻、`isSnapshotChange` 對 `\\?\`、大小寫、反斜線與無關檔案的判斷；驗證 `bun test tests/herdrStatusMod.test.ts` 通過（CI 的 `bun test` 步驟會一併執行）
- [x] 1.3 在同一測試檔加入靜態檢查：`mod.json` 可解析、`main.js` 與 `quota.js` 只匯入 `herdr`、`gpui-kit`、`gpui-base` 或相對路徑；驗證測試通過，並故意加入不允許的匯入時測試失敗
- [x] 1.4 新增版面縮圖 `integrations/herdr/layouts/sessionhub.svg`（仿 Herdr 主版面並在底部畫出額度狀態列）；驗證 SVG 可在瀏覽器開啟

## 2. Rust 安裝模組

- [x] 2.1 新增 `src-tauri/src/commands/herdr_integration.rs`，以 `include_str!` 嵌入 mod 三個檔案與縮圖，定義狀態列舉與回傳型別（`#[serde(rename_all = "camelCase")]`）；驗證 `cargo build` 通過
- [x] 2.2 實作 Herdr 設定資料夾解析（`HERDR_APP_HOME` → `XDG_CONFIG_HOME/herdr-app` → 家目錄 `.config/herdr-app`），抽成接收環境值的純函式；驗證單元測試涵蓋三種情況
- [x] 2.3 實作版面轉換：遞迴尋找唯一的 `workspace-status` 區塊，改為 `sessionhub-status`、設定 `props.snapshotPath`（正斜線）、根節點加 `preview`，保留其他欄位；驗證單元測試涵蓋成功、找到 0 個、找到 2 個、既有 props 保留
- [x] 2.4 實作 `get_herdr_integration_status_internal(herdr_home)`，依 design 的判斷表回傳狀態；驗證單元測試以暫存資料夾涵蓋未偵測到、未安裝、已安裝、mod 內容不同、縮圖不同、缺標記檔、主版面雜湊變動
- [x] 2.5 實作 `install_herdr_integration_internal(herdr_home, snapshot_path)`：先在記憶體準備好所有檔案，成功才寫入 mod、縮圖、版面與 `.sessionhub-install.json`；驗證單元測試確認安裝後狀態為已安裝、主版面與其他 mod 檔案內容不變、主版面無法辨識時不寫入任何檔案、對既有安裝可覆寫更新
- [x] 2.6 實作 `uninstall_herdr_integration_internal(herdr_home)`，只刪除 mod 資料夾、`sessionhub.json`、`sessionhub.svg`；驗證單元測試確認其他檔案保留、移除後狀態為未安裝
- [x] 2.7 實作 `herdr-app` 尋找（PATH → Windows 預設安裝路徑）、安裝後 `herdr-app check` 驗證（passed／failed／skipped）與 `switch_herdr_layout`，Windows 加 `CREATE_NO_WINDOW`；驗證 CLI 輸出解析與找不到 CLI 時回報 skipped 的單元測試通過
- [x] 2.8 新增四個 `#[tauri::command]`（只解析路徑後委派 `_internal`），在 `commands/mod.rs` 與 `invoke_handler![]` 登記；驗證 `cargo test`、`cargo clippy --all-targets --all-features`、`cargo fmt -- --check` 通過

## 3. 設定頁 UI

- [x] 3.1 `src/types/index.ts` 新增 `HerdrIntegrationStatus` 與安裝結果型別，與 Rust 欄位一致；驗證 `bun run build` 型別檢查通過
- [x] 3.2 `App.tsx` 新增狀態查詢（React Query）與安裝、移除、切換版面的 mutation，成功後 invalidate，錯誤以 `showToast` 回報，驗證結果為 failed／skipped 時顯示對應提示；驗證 `bun run build` 通過
- [x] 3.3 `SettingsView` 新增「Herdr 整合」卡片，沿用平台整合卡片樣式，依狀態顯示安裝／更新／移除／切換版面，更新時提示會依目前主版面重新產生；驗證 `bun run lint` 通過，並在 `bun run tauri dev` 中確認四種狀態的按鈕正確
- [x] 3.4 新增 zh-TW 與 en-US 翻譯鍵，JSX 不含寫死的文字；驗證兩種語系切換後卡片文字皆正確

## 4. 移除舊安裝方式與整合驗證

- [x] 4.1 刪除 `scripts/install-herdr-status.mjs`，搜尋 repo 確認沒有其他引用；驗證 `git grep install-herdr-status` 無結果
- [x] 4.2 實機整合驗證：在本機 Herdr 由設定頁移除後重新安裝，確認 Herdr 設定畫面出現 sessionhub 縮圖、切換版面後狀態列顯示額度、`herdr-app check` 回報通過；再修改 `layouts/main.json` 的空白字元確認卡片變為需更新，按更新後恢復已安裝

## Workflow follow-up

- 2.8 的 Rust 測試、Clippy 與全庫格式檢查皆已通過。
- 4.2 已由使用者完成實機整合驗證，包含 Herdr 設定頁縮圖。
- 完成並通過審查後執行 `openspec archive add-herdr-integration-installer`，確認主規格 `herdr-integration-installer` 已建立
