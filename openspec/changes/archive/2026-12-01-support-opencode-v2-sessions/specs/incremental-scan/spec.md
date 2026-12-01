## MODIFIED Requirements

### Requirement: OpenCode cursor-based 增量掃描

系統 SHALL 對受支援的 OpenCode SQLite 來源執行增量清單掃描並對帳，不將 session 清單游標視為訊息或用量索引的游標。

#### Scenario: OpenCode 增量掃描
- **WHEN** OpenCode DB 或 WAL 異動觸發刷新
- **THEN** 系統 SHALL 更新新增及異動的對話，移除已刪除或不再符合封存篩選的項目，並失效受影響的統計與用量快取
- **AND** 同時間戳的更新 SHALL NOT 被略過

#### Scenario: cursor 重置
- **WHEN** 沒有有效游標、切換來源根目錄、格式變更，或資料庫被取代
- **THEN** 系統 SHALL 依目前來源完整掃描並重建對應快取與游標，不混用舊來源結果
