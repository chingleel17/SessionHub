# Proposal

## Why

使用者在 Windows Release 版仍感到切換專案、專案內功能分頁及開啟 Provider Bridge 事件監視器時有延遲。只比較 Dev 與 Release 的體感，無法分辨輸入等待、畫面更新、資料讀取或持續事件處理各占多少時間。

## What Changes

- 建立可重跑的本機量測流程，分別記錄首次視覺回應與目標內容可操作的時間。
- 優先測量上述三條路徑，再測側欄工作樹、首頁與消耗分析切換、側欄調寬。
- 使用相同資料和環境比較 Release 與 Dev，分開呈現首次、重複操作及高負載結果。
- 交付基準報告、可核對的時間軸及改善優先順序。先審閱量測結果，再決定是否另開優化變更。

## Capabilities

### New Capabilities

- `interaction-latency`：定義量測情境、取樣方式、判讀準則與結果交付。

### Modified Capabilities

無。這次不改變產品操作行為。

## Impact

涉及 Windows 桌面程式、前端互動、Tauri IPC 與必要的後端診斷。優先使用外部量測，缺少證據時才加可關閉的本機計時。排除常駐遙測、快取策略調整、預載、動畫改版及 UI 框架遷移。
