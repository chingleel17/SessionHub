# Proposal

## Why

既有 Windows 診斷版在大量資料下的專案切換與開啟 P95 為 62.2–87.9ms，一般資料為 21.5–30.3ms。這是繪製前代理值，無法據此斷言單一主因。第一階段先降低程式碼審查已確認的重複工作；第二階段處理切換專案時不必要的規格掃描，以及無關狀態造成的卡片與事件列重繪。

## What Changes

- 限縮 Session TODO 查詢至目前畫面需要的資料。
- 隔離 Provider Bridge 紀錄與狀態列更新，保留背景收件。
- 取消計算隱藏筆數時的重複排序，維持既有搜尋語意。
- 第二階段：Plans & Specs 改為進入該分頁才掃描；在其他分頁時只將快取標記為過期，並避免掃描途中的檔案變更被舊結果蓋掉。
- 第二階段：Session 卡片與 Bridge 事件列只在自身資料改變時重繪。
- 各項分別記錄工作量和操作時間，未經使用者安排不開啟桌面測試視窗。

## Capabilities

### New Capabilities

- `interaction-workload`：限制導覽、篩選及事件更新時的工作範圍。

### Modified Capabilities

無。沿用既有 TODO 顯示、Bridge 批次與篩選規則。

## Impact

涉及 App、ProjectView、SessionCard、狀態列、事件監視器及相關測試。規格不再於進入專案時預載，首次開啟 Plans & Specs 時才開始等待掃描。暫不改動 UI 框架、分頁保留策略、後端資料格式或檔案監聽範圍。
