# Spec Delta

## ADDED Requirements

### Requirement: 優先使用 SessionHub 快照

OpenSpec 面板 SHALL 在聚焦終端機的資料夾位於某個 SessionHub 快照專案根目錄之內，且快照未過期時，直接以快照提供 change 列表，不執行 OpenSpec CLI；artifact 內容仍直接讀取檔案。

#### Scenario: 快照命中

- **WHEN** SessionHub 執行中，聚焦終端機位於快照內某專案的子資料夾
- **THEN** 面板以快照顯示該專案的 change 列表，且未執行 OpenSpec CLI

#### Scenario: 快照更新

- **WHEN** 面板顯示快照資料時 SessionHub 更新了快照
- **THEN** 面板列表在快照更新後即時反映新內容

#### Scenario: 多層根目錄

- **WHEN** 聚焦資料夾同時位於兩個快照專案根目錄之內（巢狀）
- **THEN** 面板採用路徑最深的那個專案

### Requirement: 無法使用快照時退回本機掃描

OpenSpec 面板 SHALL 在快照不存在、已過期、未包含該專案，或 space 位於遠端機器時，改用既有的 OpenSpec CLI 掃描與面板快取取得資料。

#### Scenario: SessionHub 未執行

- **WHEN** 快照檔不存在或已過期
- **THEN** 面板以 OpenSpec CLI 掃描取得列表

#### Scenario: 專案不在快照內

- **WHEN** 聚焦資料夾不屬於任何快照專案
- **THEN** 面板以 OpenSpec CLI 掃描取得列表

#### Scenario: 快照過期時切換來源

- **WHEN** 面板正以快照顯示，快照變為過期
- **THEN** 面板改以 OpenSpec CLI 重新讀取，期間保留目前列表

### Requirement: 顯示資料來源

OpenSpec 面板標頭 SHALL 標示目前列表的資料來源為「SessionHub」或「本機掃描」。

#### Scenario: 來源標示

- **WHEN** 面板以快照顯示列表
- **THEN** 標頭顯示資料來源為 SessionHub
