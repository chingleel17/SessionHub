## ADDED Requirements

### Requirement: OpenCode V2 來源操作限制

系統 SHALL 保持 OpenCode V2 來源唯讀；既有 V1 與其他 provider 操作及 SessionHub 本機標籤、備註不受影響。

#### Scenario: 操作 V2 來源
- **WHEN** 使用者對 V2 對話嘗試封存、解除封存或刪除
- **THEN** 介面 SHALL 標示操作不可用，後端也 SHALL 拒絕寫入來源

#### Scenario: 混合來源批次清理
- **WHEN** 批次刪除空對話的範圍同時包含 V2 與其他來源
- **THEN** 系統 SHALL 跳過 V2 對話並回報跳過情形，且只將實際成功刪除的項目列入刪除計數
