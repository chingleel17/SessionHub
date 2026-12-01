## ADDED Requirements

### Requirement: OpenCode V2 橋接與刷新退路

系統 SHALL 驗證 Windows OpenCode 2.3.2 的執行期橋接事件，並在沒有事件時維持本機清單刷新能力。

#### Scenario: V2 橋接正常
- **WHEN** V2 載入 SessionHub 安裝的整合並產生 session 更新或活動事件
- **THEN** 系統 SHALL 接收帶有對話識別的標準橋接紀錄，並更新對應清單或活動狀態

#### Scenario: 整合未載入或橋接未收到事件
- **WHEN** 外掛檔案存在但尚未收到執行期事件，或橋接中斷
- **THEN** 系統 SHALL 區分安裝狀態與事件接收狀態，且 DB/WAL 監看與手動刷新 SHALL 仍可更新清單
