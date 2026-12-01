# Proposal

## Why

Windows 實測 OpenCode 2.3.2 可在 Herdr 回報狀態並以 `--session` 續接對話，但 SessionHub 的掃描器預期舊資料表，會漏掉 V2 對話。使用者不應為了升級 OpenCode 而失去 SessionHub 的對話清單與續接能力。

## What Changes

- 支援 V2.3.2 的離線清單、增量刷新、內容搜尋、統計與既有用量彙整，保留 V1 SQLite 與舊 JSON 相容性。
- 統一 OpenCode 續接指令；當已知 CLI 版本或設定來源不符時，避免開成新對話。
- V2 的來源資料維持唯讀；封存、解除封存、刪除與批次清理由後端阻擋並在介面標示，SessionHub 本身的標籤與備註仍可編輯。
- 用實際 V2 產物驗證事件橋接；未能連線時，清單仍透過檔案監看與手動刷新更新。

## Capabilities

### New Capabilities

無。

### Modified Capabilities

- `opencode-db-storage`：辨識 V2 結構並讀取離線對話，區分不可讀與確認為空。
- `incremental-scan`：V2 異動更新、快取隔離與對帳。
- `session-stats`：從 V2 持久化資料讀取統計與使用量。
- `session-content-search`：搜尋 V2 使用者與助理的對話文字。
- `multi-ide-launcher`：統一 OpenCode 續接指令及來源不符行為。
- `session-actions`：V2 來源操作限制。
- `provider-integration`：驗證 V2 橋接可用性及無橋接退路。

## Impact

涵蓋 Rust 的 OpenCode 掃描、監看、統計與使用量、provider 整合、終端啟動與操作限制，以及前端清單、搜尋與相應提示。支援基準為 Windows 的 OpenCode 2.3.2；原地移轉 OpenCode 歷史、新增匯出功能、串接 V2 寫入 API 與改造 Herdr 不在本次範圍。
