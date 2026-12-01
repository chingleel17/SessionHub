## Purpose

定義 SessionHub 如何從 OpenCode 本機 SQLite 資料庫取得對話與專案資訊，以及如何回退至舊版 JSON 儲存。

## Requirements

### Requirement: SessionHub 支援從 OpenCode SQLite storage 讀取 session

系統 SHALL 從 `opencode.db` 離線讀取 OpenCode V1 與 Windows OpenCode 2.3.2 的 session 與 project 資訊，無須啟動 OpenCode 服務；V2 來源 SHALL 以唯讀方式存取。

#### Scenario: 最新 session 僅存在於資料庫
- **WHEN** 受支援的 OpenCode 資料庫存在 session，且沒有對應的舊 JSON 檔
- **THEN** SessionHub SHALL 顯示該 session 的原始 ID、標題、時間與封存狀態，並按既有規則篩選

#### Scenario: project 與 session 透過 DB 關聯
- **WHEN** SessionHub 讀取 OpenCode session
- **THEN** 系統 SHALL 保留對話的工作目錄，並以關聯專案補充 worktree 資訊

#### Scenario: V2 與舊資料共存

- **WHEN** 選定來源包含完整的 V2 結構與舊資料
- **THEN** 系統 SHALL 以 V2 為準，不合併或重複列出舊資料，即使 V2 清單為空

### Requirement: OpenCode DB 不可用時退回舊 JSON storage

系統 SHALL 保留舊 JSON 來源支援，並將讀取錯誤或不受支援的結構與成功讀取的空清單區分。

#### Scenario: DB 缺失
- **WHEN** `opencode.db` 不存在，或未辨識到完整 SQLite 格式但存在可用舊 JSON 且沒有 V2 結構跡象
- **THEN** 系統 SHALL 退回舊 JSON 掃描，不因此讓其他 provider 的查詢失敗

#### Scenario: V2 結構不完整或讀取失敗

- **WHEN** 可辨識的 V2 來源缺少必要欄位、無法讀取，或 SQLite 結構未知且無可用舊 JSON
- **THEN** 系統 SHALL 回報可重試的來源錯誤，保留該來源最後一次成功的結果，不誤報空清單或影響其他 provider
