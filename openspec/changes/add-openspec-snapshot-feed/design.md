# Design

## Context

- 動機見 proposal.md，行為見兩份 delta spec。
- SessionHub 現況：`openspec_scan.rs` 可掃描單一專案（`scan_openspec_section_internal`、`parse_task_progress`）；`watcher.rs` 只監看「目前檢視中」的專案；`activity_snapshot.rs` 提供原子寫入與節流、心跳模式（最小間隔 2 秒、心跳 30 秒、有效期 120 秒），寫入路徑由 `snapshot_file_path()` 決定。
- 釘選專案存在 `AppSettings.pinned_projects`；session 列表（含 cwd 與更新時間）在後端快取／SQLite 中可取得。
- Herdr 面板（`add-herdr-openspec-panel`）現況：`openspec list --json` 取列表、`readTextFile` 讀 artifact、`watchFolder` 監看、依根目錄快取（記憶體 + localStorage）。狀態列 mod 已示範以 props 傳入快照路徑並監看資料夾的讀法。

## Goals / Non-Goals

**Goals:**

- SessionHub 開著時，面板切換專案不啟動任何外部程式。
- 快照產生與讀取端比對邏輯都是純函式，可分別以 `cargo test`、`bun test` 驗證。

**Non-Goals:**

- 不把 artifact 全文放進快照，也不經 SessionHub 寫回 tasks（勾選仍由面板直接寫檔）。
- 不提供網路 API 或 IPC 通道；只用檔案。
- 不支援遠端機器 space 的快照。

## Decisions

### D1：快照格式

```json
{
  "version": 1,
  "generatedAt": "2026-12-02T08:00:00Z",
  "validitySecs": 120,
  "projects": [
    { "root": "D:/ching/SourceCode/tool/session_hub",
      "changes": [ { "name": "x", "completedTasks": 3, "totalTasks": 5,
                     "hasProposal": true, "hasDesign": false, "hasTasks": true,
                     "lastModified": "2026-12-02T07:59:00Z" } ] } ]
}
```

- `root` 一律正斜線，讀取端比對前再做大小寫與斜線正規化（沿用面板既有的路徑正規化函式）。
- 欄位命名對齊 `openspec list --json` 的 `completedTasks`／`totalTasks`／`lastModified`，讓面板兩種來源共用同一個解析後結構。

### D2：專案挑選

- 來源：`pinned_projects` + session 列表中 7 天內有更新的 cwd，向上解析為含 `openspec/` 的根目錄（與 CLI 的 nearest root 規則一致：從 cwd 往上找第一個含 `openspec/` 的資料夾）。
- 去重後上限 20 個；先放釘選，再依最近 session 更新時間排序補足。
- 專案集合在 session 列表重新整理或設定變更時重算；集合變動才重建監看。

### D3：產生與監看

- 每個專案以既有掃描只取 active changes 的摘要；tasks 計數使用與 OpenSpec CLI 相同的規則（`- [x]`／`- [ ]` 行，大小寫 x 皆算完成）。實作時以本 repo 的 change 對照 CLI 輸出建立測試，若現有 `parse_task_progress` 規則不同，以 CLI 為準調整並確認不影響 SessionHub 既有畫面。
- 監看：每個納入專案的 `openspec/changes/` 一個遞迴監看（`notify`），事件經去抖（約 500ms）只重掃該專案，再交給節流寫入（最小間隔 1 秒）。
- 心跳：30 秒刷新 `generatedAt`；有效期 120 秒，與活動快照一致。
- 寫入：重用 `write_snapshot_atomic` 的同目錄暫存檔 + rename 做法，檔名 `openspec-snapshot.json`，目錄與活動快照相同。

### D4：面板讀取

- 安裝器在 `openspec` 面板區塊的 props 加入 `snapshotPath`（與狀態列相同的正斜線路徑）。
- 面板啟動時讀快照並 `watchFolder(快照目錄)`，只在快照檔變動時重讀（沿用 `isSnapshotChange` 判斷）。
- 解析專案：以聚焦 cwd 對快照 `root` 做前綴比對，取最長者；命中且未過期 → 來源 `sessionhub`，直接用其 changes；否則走既有 CLI 流程（含根目錄快取）。
- 快照命中時仍以 `watchFolder(<root>/openspec/changes)` 監看正在檢視的 artifact，以便內容即時更新；列表改由快照驅動，不再因 changes 事件重跑 CLI。
- `on` 不為 null（遠端機器）時一律走 CLI。

### D5：來源標示

- 標頭專案名稱旁顯示小型標籤「SessionHub」或「本機掃描」；文字放純邏輯模組常數。

## Risks / Trade-offs

- [SessionHub 與 CLI 的 tasks 計數規則不一致，兩種來源顯示不同進度] → D3 以對照測試鎖定一致。
- [監看 20 個專案的資源成本] → 只監看 `openspec/changes/`、上限 20、集合不變不重建。
- [快照含完整專案路徑] → 僅寫在使用者本機 App 資料夾，與不含路徑的活動快照分檔，規格獨立。
- [SessionHub 剛結束到過期前的 120 秒內，面板仍以舊快照顯示] → 檔案仍由面板直接監看 artifact；列表最多落後到過期後改走 CLI。可接受。

## Migration Plan

- 新增檔案與新 props，舊版面板忽略 `snapshotPath`；安裝器更新版面後新面板才使用快照。
- 回復：刪除快照檔不影響任何功能，面板自動退回 CLI。
