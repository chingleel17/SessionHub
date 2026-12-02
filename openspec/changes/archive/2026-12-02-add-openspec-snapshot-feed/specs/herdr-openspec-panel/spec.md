# Spec Delta

## MODIFIED Requirements

### Requirement: OpenSpec 切換按鈕

sessionhub 版面 SHALL 在分頁列最左側顯示文字為「OpenSpec」並帶有清單勾選圖示的按鈕，點擊時切換 OpenSpec 面板的顯示與隱藏；面板顯示時按鈕呈選取狀態。面板的開關狀態 SHALL 依 space 分別記憶，行為與 Herdr 內建 Files／Changes 面板一致：在某個 space 開啟或關閉不影響其他 space，切換 space 時套用該 space 上次的狀態，從未開啟過的 space 預設為隱藏；記憶內容在 Herdr 重新啟動後仍保留。

#### Scenario: 開啟面板

- **WHEN** OpenSpec 面板隱藏時使用者點擊 OpenSpec 按鈕
- **THEN** 工作區右側出現 OpenSpec 面板
- **AND** 按鈕呈選取狀態

#### Scenario: 關閉面板

- **WHEN** OpenSpec 面板顯示時使用者點擊 OpenSpec 按鈕或面板上的關閉按鈕
- **THEN** OpenSpec 面板隱藏，按鈕回到一般狀態

#### Scenario: 與 Files／Changes 面板並存

- **WHEN** Files 或 Changes 面板已開啟時使用者開啟 OpenSpec 面板
- **THEN** 兩個面板同時顯示，原本的面板不被關閉

#### Scenario: 切換 space 保留開關狀態

- **WHEN** OpenSpec 面板顯示中，使用者切換到另一個上次也開著 OpenSpec 面板的 space
- **THEN** OpenSpec 面板維持顯示，內容改為新 space 對應的專案

#### Scenario: 各 space 獨立開關

- **WHEN** 使用者在 space A 開啟 OpenSpec 面板後，切換到從未開啟過 OpenSpec 面板的 space B
- **THEN** space B 的 OpenSpec 面板為隱藏
- **AND** 切回 space A 時 OpenSpec 面板重新顯示，內容為 space A 對應的專案

#### Scenario: 在一個 space 關閉不影響其他 space

- **WHEN** space A 與 space B 都開啟了 OpenSpec 面板，使用者在 space B 以按鈕或面板關閉按鈕關閉它
- **THEN** 切回 space A 時 OpenSpec 面板仍為顯示

#### Scenario: 重新啟動後保留

- **WHEN** 使用者在 space A 開啟、space B 關閉 OpenSpec 面板後重新啟動 Herdr
- **THEN** 切到 space A 時面板顯示，切到 space B 時面板隱藏

#### Scenario: 尚無記錄時沿用目前狀態

- **WHEN** Herdr 啟動時目前 space 沒有任何 OpenSpec 面板開關記錄（例如剛更新到此版本）
- **THEN** 面板維持啟動時版面的顯示狀態，並記錄為該 space 的狀態

#### Scenario: 與 Files／Changes 的記憶互不影響

- **WHEN** 使用者在某 space 開啟 OpenSpec 面板但關閉 Changes 面板
- **THEN** 切走再切回該 space 時，OpenSpec 面板顯示且 Changes 面板隱藏

#### Scenario: 不遮擋視窗控制按鈕

- **WHEN** 視窗在 Windows 上以無系統標題列方式顯示
- **THEN** 最小化、最大化與關閉按鈕仍位於分頁列最右側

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

#### Scenario: 面板隱藏時不讀取快照

- **WHEN** 目前 space 的 OpenSpec 面板為隱藏
- **THEN** 面板不讀取也不監看快照檔，再次顯示時重新讀取

#### Scenario: 以快照顯示時勾選 task

- **WHEN** 面板以快照顯示列表時，使用者在面板勾選 task 並寫入成功
- **THEN** 列表中該 change 的進度與狀態標籤立即依寫入後的 tasks.md 更新，不等待快照更新，也不執行 OpenSpec CLI

#### Scenario: 以快照顯示時手動重新整理

- **WHEN** 面板以快照顯示列表時使用者點擊重新整理
- **THEN** 面板重新讀取快照檔與正在檢視的 artifact；若重新讀取後已無法使用快照，改以 OpenSpec CLI 讀取

### Requirement: 無法使用快照時退回本機掃描

OpenSpec 面板 SHALL 在快照不存在、無法解析、格式版本不支援、已過期、未包含該專案，或 space 位於遠端機器時，改用既有的 OpenSpec CLI 掃描與面板快取取得資料。

#### Scenario: SessionHub 未執行

- **WHEN** 快照檔不存在或已過期
- **THEN** 面板以 OpenSpec CLI 掃描取得列表

#### Scenario: 專案不在快照內

- **WHEN** 聚焦資料夾不屬於任何快照專案
- **THEN** 面板以 OpenSpec CLI 掃描取得列表

#### Scenario: 快照無法辨識

- **WHEN** 快照檔內容不是有效 JSON，或格式版本不是面板支援的版本
- **THEN** 面板以 OpenSpec CLI 掃描取得列表，不顯示錯誤

#### Scenario: 快照過期時切換來源

- **WHEN** 面板正以快照顯示，快照變為過期（即使快照檔沒有再被修改）
- **THEN** 面板改以 OpenSpec CLI 重新讀取，期間保留目前列表

### Requirement: 顯示資料來源

OpenSpec 面板標頭 SHALL 標示目前列表的資料來源為「SessionHub」或「本機掃描」。

#### Scenario: 來源標示

- **WHEN** 面板以快照顯示列表
- **THEN** 標頭顯示資料來源為 SessionHub
