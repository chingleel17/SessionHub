# Design

## Context

- 動機見 proposal.md，行為見 `specs/herdr-layout-settings/spec.md`。
- 依 `add-herdr-openspec-panel`，安裝器以內嵌的 `integrations/herdr/layouts/sessionhub.json` 為範本，在安裝時套用轉換（snapshotPath、OpenSpec toggle 與面板、preview），狀態判斷比對「範本產生結果」與已安裝版面。
- Herdr 沒有 mod 設定 UI；mod 只能讀 `props()` 與 `settings()`。版面檔變更時 Herdr 熱重載。
- `spaces-compact`、`agents-claude-mode` 為第三方 mod，不讀任何間距參數。

## Goals / Non-Goals

**Goals:**

- 版面選項是 `build_layout` 的純輸入，產生結果可由 `cargo test` 完整驗證。
- 舊設定檔零遷移成本：缺欄位即用預設。

**Non-Goals:**

- 不調整第三方 mod 內部的列高、間距與字級；也不 fork 它們。
- 不提供任意 JSON 編輯或多組版面設定檔。
- 不改 Herdr 主版面與其他版面。

## Decisions

### D1：設定結構

`AppSettings` 新增巢狀物件 `herdrLayout`（Rust `HerdrLayoutOptions`，`#[serde(default)]`）：

| 欄位 | 型別 | 預設 | 範圍 | 對應版面位置 |
|------|------|------|------|------|
| `showOpenspec` | bool | true | — | 是否插入 `tabs-row`/toggle 與 `openspec-panel` |
| `showStatusBar` | bool | true | — | 是否保留 `status` 區塊 |
| `showQuota` | bool | true | — | `status` 區塊 `props.showQuota` |
| `sidebarWidth` | u32 | 268 | 200–480 | `sidebar.size.px` |
| `spacesWeight` / `agentsWeight` | u32 | 1 / 1 | 1–5 | `spaces`／`agents` 的 `size.weight` |
| `workPadding` | u32 | 4 | 0–24 | `work-body.padding` |
| `workGap` | u32 | 8 | 0–24 | `work-body.gap` |
| `terminalPadding` | [u32; 2] | [7, 8] | 0–32 | 根節點 `terminal_padding` |

- 預設值取自範本目前數值；若之後範本改值，預設值同步修改並以測試鎖定兩者一致。
- 範圍檢查放在 Rust 端（`validate()`），前端只做輸入提示；儲存設定時驗證失敗回傳 `Err`。

### D2：產生流程

- `build_layout(template, snapshot_path, options)`：先依既有規則轉換，再依選項套用：
  - `showOpenspec = false` 時跳過 OpenSpec 轉換，分頁列維持原節點。
  - `showStatusBar = false` 時移除 `status` 區塊（其餘轉換不再要求剛好一個狀態列）。
  - 數值選項以節點 ID 定位（`sidebar`、`spaces`、`agents`、`work-body`），找不到 ID 時回傳錯誤，不寫檔。
- 狀態判斷 `integration_state` 改以 `build_layout(..., 目前選項)` 的結果比對。
- `showOpenspec = false` 時仍安裝 OpenSpec mod 檔案，避免開關切換時反覆增刪 mod 與驗證；狀態判斷照常比對 mod 檔案。

### D3：儲存後套用

- 前端儲存設定沿用既有 `save_settings`；儲存成功後，若整合狀態為已安裝／需更新，App.tsx 再呼叫新 command `apply_herdr_layout_options`（委派 `_internal`），只重寫版面檔，不重寫 mod、主題與縮圖。
- 失敗時以 toast 顯示原因，並讓整合狀態查詢重新整理（會顯示「需更新」）。
- 替代方案：在 `save_settings` 內直接寫版面。會讓一般設定儲存耦合 Herdr 檔案寫入、失敗語意混亂，不採用。

### D4：狀態列額度開關

- `sessionhub-status/main.js` 讀 `props()?.showQuota`，`false` 時不渲染額度區塊、不啟動快照讀取迴圈；未提供時視為 true（相容舊版面）。純判斷放 `quota.js` 並以 `bun test` 覆蓋。

### D5：設定 UI

- 「Herdr 整合」卡片內新增可折疊的「版面選項」區塊：三個開關、數值輸入（含單位 px 與範圍提示）、spaces/agents 比例以兩個數字輸入表示、「恢復預設」按鈕。
- 狀態列關閉時額度開關停用；整合未偵測到 Herdr 時整個區塊停用並說明。
- 文字全部走 `t()`，元件為純顯示，invoke 集中於 App.tsx。

## Risks / Trade-offs

- [範本日後移除或改名 `sidebar` 等節點 ID] → 產生時找不到 ID 即報錯不寫檔，並有 `cargo test` 以內嵌範本跑全部選項組合。
- [使用者期待能調整 spaces/agents 列內間距] → UI 與文件明示僅支援區塊層級尺寸；列內間距需日後 fork 第三方 mod，另案評估。
- [儲存設定與套用版面分兩步，中間失敗] → 設定已存、狀態顯示「需更新」，使用者可在同頁按更新重試。

## Migration Plan

- 舊設定檔載入時 `herdrLayout` 取預設值，產生的版面與現行完全相同，因此升級後狀態維持「已安裝」。
- 回復：降版後舊版忽略 `herdrLayout` 欄位；按更新即回到範本預設版面。
