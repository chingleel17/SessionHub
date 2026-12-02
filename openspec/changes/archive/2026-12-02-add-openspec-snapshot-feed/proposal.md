# Proposal

## Why

Herdr 的 OpenSpec 面板每次切換到未快取的專案都要執行一次 `cmd.exe /c openspec list`，每次都會啟動 Node，多專案頻繁切換時負擔明顯。SessionHub 本身已有 OpenSpec 掃描與檔案監看，在它開著時把結果提供給面板，就能讓面板幾乎不必自己掃描；SessionHub 沒開時面板再退回自己的掃描與快取。

## What Changes

- SessionHub 執行時，為「釘選專案」與「近 7 天有 session 活動的專案」中含有 `openspec/` 的專案，產生 OpenSpec 摘要快照（每個 active change 的名稱、tasks 進度、artifact 是否存在、最後修改時間），原子寫入 App 資料夾下的獨立檔案 `openspec-snapshot.json`。
- SessionHub 監看這些專案的 `openspec/changes/`，變動後節流更新快照；無變動時定期刷新產生時間，讓讀取端判斷是否過期。
- Herdr OpenSpec 面板改為優先讀取快照：
  - 以聚焦終端機資料夾比對快照中的專案根目錄，命中且未過期時直接使用，不執行 CLI。
  - 監看快照檔，SessionHub 更新後即時反映。
  - 未命中、快照過期、SessionHub 未執行或遠端機器的 space 時，退回既有的 CLI 掃描與面板快取。
- 面板標頭顯示目前資料來源（SessionHub 或本機掃描）。
- OpenSpec 面板的開關改為依 space 記憶，與 Herdr 內建 Files／Changes 面板一致：有用 OpenSpec 的專案開著，沒用的專案保持關閉，不再一開全開、一關全關；也讓沒開面板的 space 不讀快照、不跑 CLI。

## Capabilities

### New Capabilities

- `openspec-snapshot-feed`: SessionHub 產生並維護 OpenSpec 摘要快照，涵蓋納入哪些專案、快照內容、更新與過期規則及檔案位置。

### Modified Capabilities

- `herdr-openspec-panel`: 新增「優先使用 SessionHub 快照、無法使用時退回本機掃描」的資料來源需求與資料來源顯示；修改「OpenSpec 切換按鈕」，開關狀態由全域改為依 space 記憶。此 capability 由 `add-herdr-openspec-panel` 建立，該變更已封存。

## Impact

- 新增 `src-tauri/src/commands/openspec_snapshot.rs`（或併入既有模組）：專案挑選、摘要產生、原子寫入、監看與節流；重用 `openspec_scan.rs` 的掃描與 tasks 進度解析。
- `src-tauri/src/lib.rs`：啟動與結束時啟停快照工作。
- `integrations/herdr/sessionhub-openspec/`：讀取與監看快照、根目錄比對、退回邏輯；切換按鈕依 space 記憶開關（`main.js` toggle 角色 + `openspec.js` 純函式）；安裝器需把快照路徑以 props 傳給面板（`herdr_integration.rs`）。
- 快照檔含專案完整路徑，存放於使用者本機 App 資料夾，與活動快照分開，不影響 `activity-snapshot-feed` 的「不含完整路徑」限制。
- 相依：`add-herdr-openspec-panel`（已封存）。
