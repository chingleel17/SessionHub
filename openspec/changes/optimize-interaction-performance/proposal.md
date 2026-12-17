# Proposal

## Why

既有 Windows 診斷版在大量資料下的專案切換與開啟 P95 為 62.2–87.9ms，一般資料為 21.5–30.3ms。這是繪製前代理值，無法據此斷言單一主因。第一階段先降低程式碼審查已確認的重複工作。

## What Changes

- 限縮 Session TODO 查詢至目前畫面需要的資料。
- 隔離 Provider Bridge 紀錄與狀態列更新，保留背景收件。
- 取消計算隱藏筆數時的重複排序，維持既有搜尋語意。
- 各項分別記錄工作量和操作時間，未經使用者安排不開啟桌面測試視窗。

## Capabilities

### New Capabilities

- `interaction-workload`：限制導覽、篩選及事件更新時的工作範圍。

### Modified Capabilities

無。沿用既有 TODO 顯示、Bridge 批次與篩選規則。

## Impact

涉及 App、ProjectView、狀態列、事件監視器及相關測試。暫不改動 UI 框架、分頁保留策略、後端資料格式或規格預載時機。
