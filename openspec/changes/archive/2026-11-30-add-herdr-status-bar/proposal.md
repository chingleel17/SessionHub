## Why

c50f825 已新增 Herdr 狀態列 mod（`integrations/herdr/sessionhub-status`），但未建立規格，且實際使用時狀態列永遠顯示「無資料」：layout block 的 props 無法由 `init` 參數取得，Windows 反斜線路徑也無法以 `readTextFile` 讀取。另外顯示方式與 SessionHub 額度 overlay 不一致（顯示剩餘量、列出方案名稱、無進度圓環），且每 15 秒輪詢一次快照，更新延遲明顯。

## What Changes

- 修正快照路徑讀取：改以 Herdr 的 `props()` 取得 layout 設定的 `snapshotPath`，並在讀檔前將反斜線轉為正斜線
- 顯示邏輯與 overlay 精簡模式一致：各平台取 `windows[0]` 顯示「已用」比例，僅顯示平台縮寫（CC / CX / CP 等）與平台色，加上依用量分級著色的進度圓環
- 更新機制改為檔案變動驅動：以 `watchFolder` 監看快照所在資料夾，快照檔寫入後立即重讀；同資料夾其他檔案的變動不觸發重讀；保留 30 秒保險計時以判斷快照過期

不在此變更範圍：由 SessionHub App 內安裝／更新 Herdr 整合（另立變更）。

## Capabilities

### New Capabilities

- `herdr-status-bar`: Herdr 狀態列 mod 讀取 SessionHub 活動快照並顯示各平台額度用量

### Modified Capabilities

無。

## Impact

- `integrations/herdr/sessionhub-status/main.js`
- 不影響 SessionHub App 本體與快照格式（`activity-snapshot-feed`）
