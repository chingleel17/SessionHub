## Purpose

定義 SessionHub 如何增量掃描各 provider 的對話來源，以及何時重建掃描快取以維持清單與來源一致。

## Requirements

### Requirement: Copilot session 增量掃描

系統 SHALL 以 mtime 差異偵測僅掃描有變更的 Copilot session，而非每次全量重掃。

#### Scenario: 增量掃描流程

- **WHEN** filesystem 事件觸發 Copilot session 重新掃描
- **THEN** 系統比對 `session_mtimes`（HashMap<session_id, i64>）與當前 workspace.yaml 的 mtime
- **AND** 僅重新解析 mtime 有變化的 session
- **AND** 移除不再存在的 session（目錄已刪除）

#### Scenario: 全量掃描門檻

- **WHEN** 距離上次全量掃描超過 30 分鐘，或 mtime map 為空
- **THEN** 系統執行完整全量掃描並重建 mtime map

### Requirement: OpenCode cursor-based 增量掃描

系統 SHALL 對受支援的 OpenCode SQLite 來源執行增量清單掃描並對帳，不將 session 清單游標視為訊息或用量索引的游標。

#### Scenario: OpenCode 增量掃描

- **WHEN** OpenCode DB 或 WAL 異動觸發刷新
- **THEN** 系統 SHALL 更新新增及異動的對話，移除已刪除或不再符合封存篩選的項目，並失效受影響的統計與用量快取
- **AND** 同時間戳的更新 SHALL NOT 被略過

#### Scenario: cursor 重置

- **WHEN** 沒有有效游標、切換來源根目錄、格式變更，或資料庫被取代
- **THEN** 系統 SHALL 依目前來源完整掃描並重建對應快取與游標，不混用舊來源結果

### Requirement: ScanCache 記憶體結構

ScanCache SHALL 儲存於 AppState，包含 Copilot 與 OpenCode 各自的 ProviderCache。

#### Scenario: ScanCache 結構

- **WHEN** AppState 初始化
- **THEN** ScanCache 包含：
  - `copilot: Mutex<Option<ProviderCache>>`
  - `opencode: Mutex<Option<ProviderCache>>`
- **AND** ProviderCache 包含：`sessions`、`session_mtimes`、`last_full_scan_at`、`last_cursor`
