# Proposal

## Why

SessionHub 的側欄、統計與操作區需要更清楚的視覺層級。以使用者確認的 [C2 概念圖](c2.png) 為基準，在 Windows 保留既有操作習慣，採用 macOS 風格的低飽和表面、克制的陰影和明確選取狀態。

## What Changes

- 統一深淺主題的文字、材質、互動狀態與間距，涵蓋側欄、標題列、首頁、專案頁、代理人、設定、對話框及選單。
- 首頁採淡色統計卡片、輕量看板與右上角兩排等寬切換器，保留現有資料與操作。
- 延續 Worktree 的收折、調寬與名稱比例，為父專案加入柔和彩色字母圖示。
- 同步專案內 `sessionhub-minimal-ui` 技能及其兩份參考文件。

## Capabilities

### New Capabilities

- `c2-visual-design`：跨頁視覺層級、側欄材質、首頁控制器與雙主題驗收。

### Modified Capabilities

- `app-theme`：允許側欄與應用程式標題列使用輕微毛玻璃。
- `dashboard`：定義兩組分段控制器的順序、對齊與窄版位置。

## Impact

前端主題、共用樣式與元件，以及專案設計規範。以包含 `group-sidebar-worktrees` 的版本為基礎。概念圖只定義視覺；其中的數字、文案、視窗紅黃綠按鈕及省略的功能不作為產品需求。
