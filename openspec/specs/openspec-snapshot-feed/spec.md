# openspec-snapshot-feed Specification

## Purpose

讓 SessionHub 執行時把常用專案的 OpenSpec 進度摘要提供給 App 外部的顯示面（例如 Herdr OpenSpec 面板），使其不必各自執行 OpenSpec CLI 掃描。

## Requirements

### Requirement: 快照納入的專案

系統 SHALL 將釘選專案，以及近 7 天內有 session 活動的專案中，專案根目錄含有 `openspec/` 資料夾者納入 OpenSpec 快照；納入的專案數量 SHALL 有上限，超過時優先保留釘選專案，其餘依最近活動時間排序。

#### Scenario: 釘選專案有 OpenSpec

- **WHEN** 某釘選專案的根目錄含有 `openspec/`
- **THEN** 快照包含該專案

#### Scenario: 專案沒有 OpenSpec

- **WHEN** 某近期活動專案的根目錄沒有 `openspec/`
- **THEN** 快照不包含該專案

#### Scenario: 超過數量上限

- **WHEN** 符合條件的專案數超過上限
- **THEN** 快照包含全部釘選專案，剩餘名額依最近 session 活動時間由新到舊補足

### Requirement: 快照內容

快照 SHALL 包含格式版本、產生時間、有效期限，以及每個納入專案的根目錄與其所有未封存 change；每個 change 包含名稱、tasks 完成數與總數、proposal／design／tasks 是否存在、最後修改時間。快照 SHALL NOT 包含 artifact 全文。

#### Scenario: change 內容

- **WHEN** 專案有一個 tasks 完成 3 項、共 5 項且沒有 design.md 的 change
- **THEN** 快照中該 change 的完成數為 3、總數為 5，design 標記為不存在

#### Scenario: 已封存的 change

- **WHEN** 專案的 change 已移至 archive
- **THEN** 快照不包含該 change

#### Scenario: tasks 計數與 OpenSpec CLI 一致

- **WHEN** 對同一個 change 分別讀取快照與執行 `openspec list --json`
- **THEN** 兩者的完成數與總數相同

### Requirement: 快照寫入位置

快照 SHALL 以原子方式寫入 SessionHub App 資料夾下的 `openspec-snapshot.json`，與活動快照分開存放；讀取端不會讀到寫入一半的內容。

#### Scenario: 原子寫入

- **WHEN** 讀取端在 SessionHub 寫入期間讀取快照
- **THEN** 讀到的是完整的前一版或新版內容

### Requirement: 快照更新與過期

SessionHub 執行期間 SHALL 監看納入專案的 `openspec/changes/`，變動後在節流間隔內更新快照；沒有變動時 SHALL 定期刷新產生時間。讀取端 SHALL 將產生時間超過有效期限的快照視為過期。

#### Scenario: change 檔案變動

- **WHEN** 納入專案的某個 tasks.md 被勾選並存檔
- **THEN** 快照在數秒內反映新的完成數

#### Scenario: 納入專案改變

- **WHEN** 使用者釘選一個含 OpenSpec 的新專案
- **THEN** 下一次快照包含該專案，並開始監看其 changes

#### Scenario: SessionHub 結束

- **WHEN** SessionHub 結束且超過有效期限
- **THEN** 讀取端判定快照過期
