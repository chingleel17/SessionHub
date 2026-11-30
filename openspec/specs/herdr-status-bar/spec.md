# herdr-status-bar Specification

## Purpose

定義 Herdr 狀態列 mod（`integrations/herdr/sessionhub-status`）如何讀取 SessionHub 活動快照，並以與額度 overlay 一致的方式即時顯示各平台額度用量。

## Requirements

### Requirement: 狀態列讀取 SessionHub 活動快照

Herdr 狀態列 mod SHALL 從 layout 設定的 `snapshotPath` 讀取 SessionHub 活動快照，並在 Windows 路徑使用反斜線時仍可正確讀取。

#### Scenario: 由 layout 設定取得快照路徑

- **WHEN** layout 的狀態列 block 以 props 提供 `snapshotPath`
- **THEN** mod 讀取該路徑的快照並顯示額度

#### Scenario: Windows 反斜線路徑

- **WHEN** `snapshotPath` 為 `C:\...\activity-snapshot.json` 形式
- **THEN** mod 仍可成功讀取快照

### Requirement: 額度顯示與 overlay 精簡模式一致

狀態列 SHALL 以與 SessionHub 額度 overlay 精簡模式相同的規則呈現各平台額度：顯示已用比例、平台縮寫與平台色，以及依用量分級著色的進度圓環。

#### Scenario: 顯示各平台已用量

- **WHEN** 快照有效且包含平台額度
- **THEN** 每個平台依 SessionHub 平台順序顯示縮寫、進度圓環與 `windows[0]` 的已用百分比
- **AND** 不顯示方案或時間窗名稱

#### Scenario: 依用量分級著色

- **WHEN** 已用比例達 50%
- **THEN** 圓環與百分比以警告色顯示
- **AND** 達 80% 時改以危險色顯示

#### Scenario: 無資料或過期

- **WHEN** 快照無法讀取、格式不符或不含任何平台額度
- **THEN** 狀態列以灰色顯示「無資料」
- **AND** 快照超過有效期限時顯示「未更新」

### Requirement: 快照變動時即時更新

狀態列 SHALL 在 SessionHub 寫入快照後立即更新，而非僅依固定間隔輪詢；並在沒有任何變動時定期重讀以判斷過期。

#### Scenario: 快照寫入後更新

- **WHEN** SessionHub 寫入新的活動快照
- **THEN** 狀態列在數秒內反映新資料

#### Scenario: 同資料夾其他檔案變動

- **WHEN** 快照所在資料夾內其他檔案（例如資料庫）變動
- **THEN** mod 不因此重讀快照

#### Scenario: App 已結束

- **WHEN** SessionHub 結束後快照不再更新
- **THEN** 狀態列在保險計時觸發後顯示「未更新」
