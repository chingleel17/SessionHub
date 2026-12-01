# herdr-integration-installer Specification

## Purpose

讓沒有原始碼的使用者也能在 SessionHub App 內偵測、安裝、更新與移除 Herdr 整合（狀態列 mod、sessionhub 版面與縮圖），並驗證安裝結果可正常載入。

## Requirements

### Requirement: 偵測 Herdr 整合狀態

系統 SHALL 偵測 Herdr 設定資料夾與 SessionHub 整合的安裝狀態，並回報為「未偵測到 Herdr」、「未安裝」、「已安裝」或「需更新」其中之一。Herdr 設定資料夾依 `HERDR_APP_HOME`、`XDG_CONFIG_HOME/herdr-app`、使用者家目錄下 `.config/herdr-app` 的順序決定。

#### Scenario: 未偵測到 Herdr

- **WHEN** Herdr 設定資料夾不存在，或其中沒有主版面檔案
- **THEN** 狀態為「未偵測到 Herdr」，安裝操作不可用

#### Scenario: 尚未安裝

- **WHEN** 偵測到 Herdr，但 SessionHub 的 mod 或版面不存在
- **THEN** 狀態為「未安裝」

#### Scenario: 已安裝且為最新

- **WHEN** 已安裝的 mod 檔案與 App 內建版本一致，且 Herdr 主版面自安裝後未變動
- **THEN** 狀態為「已安裝」

#### Scenario: 需更新

- **WHEN** 已安裝的 mod 檔案與 App 內建版本不同，或 Herdr 主版面在安裝後有變動
- **THEN** 狀態為「需更新」

### Requirement: 安裝與更新 Herdr 整合

系統 SHALL 在使用者觸發安裝或更新時，寫入內建的狀態列 mod 與縮圖，並以使用者目前的 Herdr 主版面為基礎產生 sessionhub 版面：將主版面中唯一的狀態列區塊改為 SessionHub 狀態列，帶入本機活動快照路徑，並設定版面縮圖。

#### Scenario: 首次安裝

- **WHEN** 狀態為「未安裝」且使用者按下安裝
- **THEN** Herdr 設定資料夾中出現 SessionHub 狀態列 mod、sessionhub 版面與縮圖
- **AND** 狀態變為「已安裝」

#### Scenario: 更新既有安裝

- **WHEN** 狀態為「需更新」且使用者按下更新
- **THEN** mod 與縮圖改為 App 內建版本，sessionhub 版面依目前的主版面重新產生
- **AND** 狀態變為「已安裝」

#### Scenario: 主版面無法辨識狀態列

- **WHEN** Herdr 主版面中的狀態列區塊不是剛好一個
- **THEN** 安裝失敗並回報原因，不寫入任何檔案

#### Scenario: 帶入本機快照路徑

- **WHEN** 系統產生 sessionhub 版面
- **THEN** 版面中的快照路徑指向本機 SessionHub 的活動快照檔

### Requirement: 只異動 SessionHub 擁有的檔案

系統 SHALL 在安裝、更新與移除時，只建立、覆寫或刪除 SessionHub 狀態列 mod 資料夾、sessionhub 版面檔與其縮圖，不得修改 Herdr 主版面或其他 mod 與版面。

#### Scenario: 安裝不影響主版面

- **WHEN** 使用者安裝或更新 Herdr 整合
- **THEN** Herdr 主版面與其他 mod、版面的內容維持不變

#### Scenario: 移除整合

- **WHEN** 使用者按下移除
- **THEN** SessionHub 狀態列 mod、sessionhub 版面與縮圖被刪除，其他檔案維持不變
- **AND** 狀態變為「未安裝」

### Requirement: 驗證安裝結果

系統 SHALL 在安裝或更新完成後，若系統中可執行 Herdr 的 App 指令，則驗證已安裝的 mod 可正常載入，並回報驗證結果；無法執行驗證時 SHALL 告知使用者未驗證，而非視為失敗。

#### Scenario: 驗證通過

- **WHEN** 安裝完成且 Herdr App 指令可用、mod 載入成功
- **THEN** 系統回報安裝成功

#### Scenario: 驗證失敗

- **WHEN** 安裝完成但 mod 載入失敗
- **THEN** 系統回報驗證失敗與錯誤訊息

#### Scenario: 無法驗證

- **WHEN** 安裝完成但系統中找不到 Herdr App 指令
- **THEN** 系統回報安裝完成但未驗證

### Requirement: 切換至 sessionhub 版面

系統 SHALL 在整合已安裝且 Herdr 執行中時，提供切換 Herdr 目前視窗至 sessionhub 版面的操作。

#### Scenario: 切換版面

- **WHEN** 狀態為「已安裝」或「需更新」且使用者按下切換版面
- **THEN** Herdr 視窗改為顯示 sessionhub 版面

#### Scenario: Herdr 未執行

- **WHEN** 使用者按下切換版面但 Herdr 未執行或指令失敗
- **THEN** 系統顯示錯誤提示，不改變安裝狀態
