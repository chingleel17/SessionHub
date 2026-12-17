# Spec Delta

## MODIFIED Requirements

### Requirement: Glassmorphism 專用 token 與限用範圍

系統 SHALL 將毛玻璃限制於浮層、側欄及應用程式內的標題列。

#### Scenario: Glass token 與適用元件
- **WHEN** 渲染 Modal、Dropdown、Floating Panel 或 Context Menu
- **THEN** 可沿用 `--glass-blur`（20px）與 `--glass-bg`（淺色 `rgba(255,255,255,0.7)`、深色 `rgba(23,26,33,0.7)`）；卡片及整頁背景不可玻璃化

#### Scenario: 導覽區材質
- **WHEN** 顯示側欄及應用程式標題列
- **THEN** 使用低飽和、比浮層更輕的毛玻璃材質；無法模糊時改用同主題的不透明底色，文字與焦點仍清晰
