# Proposal

## Why

在 Herdr 裡用 agent 推進 OpenSpec change 時，要查看目前有哪些 active changes、進度到哪、下一步該下什麼指令，都得切回 SessionHub 的 Plans & Specs 頁面。在 Herdr 內提供一個精簡的 OpenSpec 面板，就能不離開工作視窗完成「看進度 → 讀 tasks → 複製下一步指令」。

## What Changes

- 新增 Herdr mod `sessionhub-openspec`，由 SessionHub 安裝器一併安裝，包含兩個角色：
  - 分頁列上的「OpenSpec」切換按鈕（Lucide `list-checks` 圖示），位於分頁列最左側。
  - 工作區右側獨立的 OpenSpec 面板，與 Files／Changes 面板互不干擾，可同時開啟。
- 面板頂部以 tab 切換「列表」與「檢視」：
  - 列表：以 SessionHub Cols 樣式列出目前專案的 active changes（名稱、進度條、狀態標籤與對應的 OpenSpec slash command）。
  - 檢視：點選 change 後自動切換到檢視並開啟 tasks.md（沒有 tasks.md 時開啟 proposal.md），可再切換 proposal／design／tasks，Markdown 內容佔滿面板。
- 檢視 tasks.md 時可直接點勾選框切換 task 完成狀態並存回檔案；檔案已被 agent 或編輯器改過時拒絕寫入並重讀，不覆蓋他人變更。
- 點擊狀態標籤旁的指令按鈕，會將完整的 slash command 複製到剪貼簿並顯示短暫提示，不需要聚焦 agent。
- 面板依聚焦終端機的資料夾決定專案，資料夾內容變動時自動更新，標頭另有重新整理按鈕可手動重讀；面板隱藏時不讀取任何資料。
- 安裝器以內嵌 SessionHub 版面為範本加入 OpenSpec 按鈕、面板與本機快照路徑，並管理配套的 `sessionhub-dracula` 主題；移除整合時一併移除兩個 mod。
- 範圍僅限 active changes，不顯示 archived changes 與 specs。

## Capabilities

### New Capabilities

- `herdr-openspec-panel`: Herdr 視窗內的 OpenSpec 面板，涵蓋切換按鈕、active changes 列表、artifact 內容檢視、task 勾選、指令複製、自動更新與手動重新整理行為。

### Modified Capabilities

- `herdr-integration-installer`: 安裝內容從單一狀態列 mod 擴充為狀態列 mod 加 OpenSpec 面板 mod，產生的 sessionhub 版面需加入 OpenSpec 切換按鈕與面板節點，狀態偵測與移除需涵蓋新 mod。

## Impact

- 新增 `integrations/herdr/sessionhub-openspec/`（`mod.json`、`main.js`、純邏輯模組、圖示）與對應的 `tests/` 前端單元測試。
- `src-tauri/src/commands/herdr_integration.rs`：內嵌新 mod 檔案、擴充版面轉換、狀態偵測與移除邏輯，並補 `cargo test`。
- 執行期相依：面板會在使用者電腦上執行 `openspec` CLI（需已安裝），讀取專案資料夾內的 `openspec/changes/` 檔案，並在使用者勾選時寫回 tasks.md；透過 Herdr 的 GPUI API 將指令複製到系統剪貼簿。
- 不影響 SessionHub 主程式前端與 Herdr 主版面；使用者暫存區中的 `integrations/herdr/layouts/sessionhub.json` 與 themes 不在本次修改範圍。
