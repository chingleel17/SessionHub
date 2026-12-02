# Spec Delta

## Purpose

讓使用者在 SessionHub 設定頁調整 sessionhub 版面的顯示項目與尺寸，並由安裝器依設定產生版面，使自訂在更新後仍然保留。

## ADDED Requirements

### Requirement: 版面選項設定

SessionHub「設定 → Herdr 整合」SHALL 提供版面選項：OpenSpec 按鈕與面板開關、狀態列開關、狀態列額度開關、側邊欄寬度、spaces 與 agents 高度比例、工作區內距、區塊間距、終端機內距。選項 SHALL 與其他設定一同持久化。

#### Scenario: 顯示版面選項

- **WHEN** 使用者開啟「設定 → Herdr 整合」
- **THEN** 畫面顯示所有版面選項與目前的值

#### Scenario: 舊設定檔沒有版面選項

- **WHEN** 設定檔是在本功能之前建立，沒有任何版面選項
- **THEN** 系統以預設值載入，不顯示錯誤

#### Scenario: 狀態列關閉時額度選項停用

- **WHEN** 狀態列開關為關閉
- **THEN** 額度開關呈停用狀態

### Requirement: 預設值與數值範圍

每個數值選項 SHALL 有預設值與允許範圍，預設值等於內建 sessionhub 範本的現有數值；輸入超出範圍時 SHALL 拒絕儲存並提示允許範圍。

#### Scenario: 恢復預設

- **WHEN** 使用者按「恢復預設」
- **THEN** 所有版面選項回到預設值，並依一般儲存流程套用

#### Scenario: 超出範圍

- **WHEN** 使用者把側邊欄寬度設為範圍以外的值
- **THEN** 系統不儲存該值，並提示允許範圍

### Requirement: 依選項產生版面

安裝器產生 sessionhub 版面時 SHALL 套用版面選項：關閉 OpenSpec 時版面不含 OpenSpec 按鈕與面板；關閉狀態列時版面不含狀態列；額度開關傳給狀態列；尺寸選項寫入對應區塊。範本中其他設定 SHALL 維持不變。

#### Scenario: 關閉 OpenSpec

- **WHEN** OpenSpec 開關為關閉並產生版面
- **THEN** 分頁列沒有 OpenSpec 按鈕，工作區沒有 OpenSpec 面板，分頁列維持原本寬度

#### Scenario: 關閉額度

- **WHEN** 狀態列開啟、額度開關關閉並產生版面
- **THEN** Herdr 狀態列不顯示額度，其他狀態列內容照常顯示

#### Scenario: 調整尺寸

- **WHEN** 使用者把側邊欄寬度改為 300 並產生版面
- **THEN** Herdr 側邊欄寬度為 300px

#### Scenario: 其他範本內容保留

- **WHEN** 依任意選項產生版面
- **THEN** 範本中的主題、spaces 與 agents 使用的 mod 等未列為選項的設定維持不變

### Requirement: 儲存後套用

整合狀態為「已安裝」或「需更新」時，儲存版面選項 SHALL 立即重新產生並寫入 sessionhub 版面；整合未安裝時 SHALL 只儲存選項，於下次安裝時套用。套用失敗時 SHALL 保留已儲存的選項並顯示失敗原因。

#### Scenario: 已安裝時即時套用

- **WHEN** 整合已安裝，使用者儲存版面選項
- **THEN** sessionhub 版面依新選項重寫，Herdr 視窗套用新版面

#### Scenario: 未安裝時只儲存

- **WHEN** 整合未安裝，使用者儲存版面選項
- **THEN** 選項被儲存，Herdr 設定資料夾不被寫入

#### Scenario: 套用失敗

- **WHEN** 重新產生版面失敗
- **THEN** 選項仍被儲存，畫面顯示失敗原因，整合狀態維持原值

### Requirement: 安裝狀態反映版面選項

整合狀態判斷 SHALL 以目前版面選項產生的版面為比對基準，已安裝的版面與之不同時狀態為「需更新」。

#### Scenario: 選項改變但套用失敗

- **WHEN** 版面選項已改變，但已安裝的版面仍是舊選項產生的結果
- **THEN** 整合狀態為「需更新」
