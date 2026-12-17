# Spec Delta

## MODIFIED Requirements

### Requirement: 統計週期切換排版

系統 SHALL 在首頁標題區右側提供上下兩組等寬分段控制器，每組皆為左右等寬兩段，兩排左右邊界及中線對齊。

#### Scenario: 週期切換按鈕位置
- **WHEN** 使用者在 Dashboard 頁面
- **THEN** 上排由左至右為「看板／清單」，正下方為「本週／本月」，兩排使用相同高度、圓角與選取樣式，保留小間距
- **AND** 空間足夠時控制器位於統計卡片右側，空間不足時整組置於卡片上方靠右，不拆分、不遮擋

#### Scenario: 切換統計週期
- **WHEN** 使用者點擊「本週」或「本月」
- **THEN** 系統重新計算並更新 token 用量與互動次數統計，保留視圖選擇
- **AND** 選中的週期按鈕以藍底白字標示

### Requirement: Dashboard 視圖模式切換

系統 SHALL 提供看板（Kanban）及清單兩種視圖，視圖下方的 Analytics Panel 獨立於切換控制器。

#### Scenario: 顯示視圖切換按鈕
- **WHEN** 使用者在 Dashboard 頁面
- **THEN** 標題區的上排控制器以藍底白字標示目前視圖，兩排皆可鍵盤操作並提供各自的群組名稱與選取狀態

#### Scenario: Analytics Panel 不受視圖切換影響
- **WHEN** 使用者切換清單或看板
- **THEN** 保留統計週期，Analytics Panel 保持顯示，不因切換視圖重置或重新查詢
