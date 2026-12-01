## MODIFIED Requirements

### Requirement: Platform-Aware 預設啟動工具

系統 SHALL 以 session 的 provider 對應的 CLI resume 指令開啟 session，不提供其他工具選擇。

#### Scenario: 以 provider CLI resume session
- **WHEN** 使用者點擊 SessionCard 或看板卡片的開啟按鈕
- **THEN** 系統以設定的終端機（`terminalPath`，預設 `pwsh`）開啟新終端視窗，工作目錄為 session cwd
- **AND** 在終端中執行該 provider 對應的 resume 指令：
  - `claude` → `claude --resume=<session_id>`
  - `codex` → `codex resume <session_id>`
  - `copilot` → `copilot --resume=<session_id>`
  - `opencode` → `opencode --session <session_id>`
- **AND** 終端以保留模式啟動（pwsh `-NoExit` / cmd `/K`），指令結束後視窗不自動關閉

#### Scenario: 不支援的 provider
- **WHEN** session 的 provider 無對應 resume 指令
- **THEN** 後端回傳錯誤，前端顯示 toast 提示不支援

#### Scenario: cwd 不存在
- **WHEN** session 的 cwd 為空或目錄不存在
- **THEN** 系統顯示 toast 提示（沿用 `toast.cwdMissing`），不開啟終端

#### Scenario: 開啟按鈕標示 provider
- **WHEN** SessionCard 渲染開啟按鈕
- **THEN** 按鈕 tooltip / aria-label SHALL 標明將以該 session 的 provider 工具開啟

#### Scenario: 續接 OpenCode V2 對話
- **WHEN** 使用者透過一般終端或可用的 Herdr launcher 開啟 V2 對話，且目標 CLI 與資料來源匹配
- **THEN** 系統 SHALL 以原始 ID 續接既有對話，複製指令亦使用 `opencode --session <session_id>`

#### Scenario: V2 續接來源不符或 ID 已不存在
- **WHEN** 選定終端不能確認有效 CLI 與所選 V2 資料來源相符，或對話 ID 已不存在
- **THEN** 系統 SHALL 提示使用者檢查 CLI、資料來源或刷新清單，且 SHALL NOT 發出可能開成新對話的啟動指令
