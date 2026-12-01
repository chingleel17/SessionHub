## 1. 快照讀取修正

- [x] 1.1 以 `props()` 取得 layout block 的 `snapshotPath`（`init` 參數在 layout block 為 null）
- [x] 1.2 讀檔前將路徑反斜線轉為正斜線

## 2. 顯示與 overlay 一致

- [x] 2.1 各平台取 `windows[0]` 的已用比例，依 SessionHub 平台順序排序
- [x] 2.2 顯示平台縮寫與平台色，不顯示方案或時間窗名稱
- [x] 2.3 以 `PathBuilder` 繪製進度圓環，用量 ≥ 50% 橘色、≥ 80% 紅色，百分比同色
- [x] 2.4 無資料與過期時改以灰色精簡文字呈現

## 3. 檔案變動驅動更新

- [x] 3.1 以 `watchFolder` 監看快照資料夾，比對變動路徑（去除 Windows `\?\` 前綴）僅在快照檔變動時重讀
- [x] 3.2 保留 30 秒保險計時，讓 App 結束後仍能顯示過期

## 4. 驗證

- [x] 4.1 `herdr-app check` 通過
- [x] 4.2 以 `herdr-app shot` 確認狀態列顯示與 overlay 一致
- [x] 4.3 寫入測試快照後 1.2 秒內狀態列即更新
