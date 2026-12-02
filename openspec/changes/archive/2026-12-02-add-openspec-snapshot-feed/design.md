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

- 三個 active change 的既有計數與 CLI 相符（0/12、0/9、0/18），但 CLI 也接受 `1)`、`[]`、`[ x ]` 等格式，並排除緊接 `(` 或 `[` 的非空白連結標籤。快照與 Herdr 即時進度採用 CLI 的計數規則（含圍欄內的列，只有 `x`／`X` 算完成）；SessionHub 既有進度顯示與 Herdr 可互動任務列維持原本規則。
- 快照計數與面板的勾選操作都以 change 根目錄的 `tasks.md` 為來源，對齊內建 `spec-driven` schema；CLI 的自訂 schema 可設定其他追蹤檔案或 glob，這些額外檔案不在快照計數範圍。
- 監看：每個納入專案的 `openspec/changes/` 一個遞迴監看（`notify`），事件經去抖（約 500ms）只重掃該專案，再交給節流寫入（最小間隔 1 秒）。
- 心跳：30 秒刷新 `generatedAt`；有效期 120 秒，與活動快照一致。
- 寫入：重用 `write_snapshot_atomic` 的同目錄暫存檔 + rename 做法，檔名 `openspec-snapshot.json`，目錄與活動快照相同。

### D4：面板讀取

- 安裝器在 `openspec` 面板區塊的 props 加入 `snapshotPath`（與狀態列相同的正斜線路徑）。
- 面板啟動時讀快照並 `watchFolder(快照目錄)`，只在快照檔變動時重讀（沿用 `isSnapshotChange` 判斷）。
- 解析專案：以聚焦 cwd 對快照 `root` 做前綴比對，取最長者；命中且未過期 → 來源 `sessionhub`，直接用其 changes；否則走既有 CLI 流程（含根目錄快取）。
- 快照命中時仍以 `watchFolder(<root>/openspec/changes)` 監看正在檢視的 artifact，以便內容即時更新；列表改由快照驅動，不再因 changes 事件重跑 CLI。
- `on` 不為 null（遠端機器）時一律走 CLI。
- 面板隱藏時取消快照監看，與既有「隱藏時不讀取」一致；開關改為依 space 記憶後（D6），沒開面板的 space 完全不讀快照也不跑 CLI。
- 快照解析失敗或 `version` 不是 1 → 視同沒有快照，走 CLI，不顯示錯誤。
- 過期判斷不能只靠檔案事件：命中快照時以 `generatedAt + validitySecs` 排定一次重新判斷，到期仍未更新就切到 CLI（保留目前列表）。
- 快照沒有 change 資料夾路徑，面板以 `<root>/openspec/changes/<name>` 組出 `directory`，與 CLI 來源共用後續流程。
- 快照來源下勾選 task 成功後，以寫入後的內容重新計算該 change 的完成數與總數並更新列表（沿用面板既有的 task 解析），不跑 CLI；稍後的快照更新會覆蓋為相同數值。
- 快照來源下的手動重新整理：重讀快照檔與檢視中的 artifact；重讀後不再命中才走 CLI。

### D5：來源標示

- 標頭專案名稱旁顯示小型標籤「SessionHub」或「本機掃描」；文字放純邏輯模組常數。

### D6：面板開關依 space 記憶

- 現況：`openspec-panel` 是獨立欄位，以 `layout.toggle` 切換，版面節點的 `hidden` 為全域狀態，切 space 時沿用，等於一開全開、一關全關。
- 做法比照 Herdr 內建 `tabs` mod 的 `syncPanel`：
  - 由 `role: "toggle"` 的實例負責記憶（它常駐分頁列，面板隱藏時仍會 render；面板實例隱藏時不執行）。
  - mod 的 `localStorage` 存 `{ [spaceId]: boolean }`；每次 render 比對目前 space 與 `openspec-panel` 的 `hidden`。
  - 切換到另一個 space：有記錄就套用（`layout.show`／`layout.hide`），沒記錄視為隱藏。
  - 啟動後第一次看到目前 space 且沒記錄：不改變顯示，只記錄目前狀態（升級時不突然關掉使用者正開著的面板）。
  - 套用後約 1 秒內，若版面尚未反映目標狀態，不把舊狀態記成使用者選擇（與內建相同的 pending 處理）。
  - 其餘情況下 `hidden` 改變（按鈕、面板關閉按鈕、指令）都記錄為目前 space 的狀態。
- 只用 `layout.show`／`layout.hide`／`layout.toggle` 操作 `openspec-panel`，不碰內建 `panel` 欄位與 `tabs` mod 的記錄，兩者互不影響。
- 已刪除的 space 記錄不清理（每筆只有一個布林值，與內建行為一致）。
- 記憶邏輯（給定記錄、目前 space、目前 hidden、pending → 該做的動作與新記錄）抽成 `openspec.js` 的純函式，以 `bun test` 驗證。
- 此項與 SessionHub 快照無相依，可先於快照工作實作。

## Risks / Trade-offs

- [SessionHub 與 CLI 的 tasks 計數規則不一致，兩種來源顯示不同進度] → D3 以對照測試鎖定一致。
- [監看 20 個專案的資源成本] → 只監看 `openspec/changes/`、上限 20、集合不變不重建。
- [快照含完整專案路徑] → 僅寫在使用者本機 App 資料夾，與不含路徑的活動快照分檔，規格獨立。
- [SessionHub 剛結束到過期前的 120 秒內，面板仍以舊快照顯示] → 檔案仍由面板直接監看 artifact；列表最多落後到過期後改走 CLI。可接受。

## Migration Plan

- 新增檔案與新 props，舊版面板忽略 `snapshotPath`；安裝器更新版面後新面板才使用快照。
- 依 space 記憶的開關：升級後各 space 尚無記錄，啟動時的目前 space 沿用版面狀態，其他 space 第一次切入時為隱藏。
- 回復：刪除快照檔不影響任何功能，面板自動退回 CLI。
