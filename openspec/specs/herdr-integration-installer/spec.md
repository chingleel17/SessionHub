# herdr-integration-installer Specification

## Purpose

讓沒有原始碼的使用者也能在 SessionHub App 內偵測、安裝、更新與移除 Herdr 整合（狀態列 mod、sessionhub 版面與縮圖），並驗證安裝結果可正常載入。

## Requirements

### Requirement: 偵測 Herdr 整合狀態

系統 SHALL 偵測 Herdr 設定資料夾與 SessionHub 整合的安裝狀態，並回報為「未偵測到 Herdr」、「未安裝」、「已安裝」或「需更新」其中之一。Herdr 設定資料夾依 `HERDR_APP_HOME`、`XDG_CONFIG_HOME/herdr-app`、使用者家目錄下 `.config/herdr-app` 的順序決定。SessionHub 的 mod 包含狀態列 mod 與 OpenSpec 面板 mod。

#### Scenario: 未偵測到 Herdr

- **WHEN** Herdr 設定資料夾不存在（不要求 `layouts/main.json`）
- **THEN** 狀態為「未偵測到 Herdr」，安裝操作不可用

#### Scenario: 尚未安裝

- **WHEN** 偵測到 Herdr，但 SessionHub 狀態列 mod 資料夾或 sessionhub 版面不存在
- **THEN** 狀態為「未安裝」

#### Scenario: 已安裝且為最新

- **WHEN** 所有 SessionHub 內建 mod、縮圖與 App 內建版本一致，主題符合內嵌主題，且已安裝版面與目前範本合併保留自訂區塊的結果一致
- **THEN** 狀態為「已安裝」
- **AND** 只新增第三方版面區塊或包裝群組不會讓狀態變成「需更新」

#### Scenario: 需更新

- **WHEN** 既有整合的 mod、縮圖、主題或版面缺少所需內容，或內容與目前版本不符
- **THEN** 狀態為「需更新」
- **AND** 舊版安裝標記與 `layouts/main.json` 不影響比對結果

#### Scenario: 狀態讀取失敗顯示原因

- **WHEN** 讀取 Herdr 整合狀態失敗
- **THEN** 設定頁顯示翻譯後的狀態讀取失敗提示，並在後端有回傳原因時顯示該訊息

### Requirement: 安裝與更新 Herdr 整合

系統 SHALL 在使用者觸發安裝或更新時，安裝內建的 `sessionhub-status`、`sessionhub-openspec`、縮圖及 `sessionhub-dracula` 主題，並從內嵌的 SessionHub 版面範本產生 sessionhub 版面。系統 SHALL 保留範本的主題與其他 mod 設定，設定唯一狀態列的本機活動快照路徑，在唯一分頁列的左側加入 OpenSpec 切換按鈕，在工作區右側加入預設隱藏的 OpenSpec 面板，並設定版面縮圖。既有版面中的自訂子區塊 SHALL 依內建父區塊的 ID 合併，保留自訂子區塊的內容及位置；若自訂群組包住內建子區塊，且新版範本仍可在同一父區塊中依原順序容納這些區塊，SHALL 保留群組及其子區塊尺寸。側欄的 Spaces、Agents 與底部區塊 SHALL 預設使用 Herdr 內建 mod，更新時 SHALL 保留使用者在這些區塊選用的 mod 與尺寸；舊版由 SessionHub 提供的側欄區塊 SHALL 改用內建 mod，並移除 `sessionhub-spaces`。

#### Scenario: 首次安裝

- **WHEN** 狀態為「未安裝」且使用者按下安裝
- **THEN** Herdr 設定資料夾中出現 SessionHub 狀態列與 OpenSpec 面板 mod、sessionhub 版面、縮圖與 `sessionhub-dracula` 主題
- **AND** 狀態變為「已安裝」

#### Scenario: 更新既有安裝

- **WHEN** 狀態為「需更新」且使用者按下更新
- **THEN** 各 mod、縮圖與主題符合 App 內建版本，sessionhub 版面使用新版內嵌範本並保留可合併的自訂區塊
- **AND** 狀態變為「已安裝」

#### Scenario: 保留第三方 mod 的版面區塊

- **WHEN** 使用者在 sessionhub 版面的自訂橫列中並排顯示 `agent-resume` 與 SessionHub 狀態列，並更新整合
- **THEN** 自訂橫列、`agent-resume` 區塊及原有的子區塊尺寸維持不變
- **AND** SessionHub 狀態列依新版範本更新，`agent-resume` 的檔案維持不變

#### Scenario: 自訂群組無法與新版版面合併

- **WHEN** 既有版面有重複的節點 ID，或自訂群組包住新版範本已移動或不再相鄰的內建區塊
- **THEN** 更新失敗並回報衝突，不寫入任何整合檔案

#### Scenario: 主版面無法辨識狀態列

- **WHEN** 內嵌範本中 `sessionhub-status` 與 `workspace-status` 區塊合計不是剛好一個
- **THEN** 安裝失敗並回報原因，不寫入任何檔案

#### Scenario: 範本無法辨識分頁列或工作區

- **WHEN** 內嵌範本中的分頁列區塊或顯示分頁內容的工作區區塊不是剛好一個
- **THEN** 安裝失敗並回報原因，不寫入任何檔案

#### Scenario: 節點名稱衝突

- **WHEN** 內嵌範本中已存在與 OpenSpec 按鈕或面板相同 ID 的節點
- **THEN** 安裝失敗並回報衝突的 ID，不寫入任何檔案

#### Scenario: 帶入本機快照路徑

- **WHEN** 系統產生 sessionhub 版面
- **THEN** 版面中的快照路徑指向本機 SessionHub 的活動快照檔

#### Scenario: 加入 OpenSpec 按鈕與面板

- **WHEN** 系統產生 sessionhub 版面
- **THEN** 分頁列左側有 OpenSpec 切換按鈕，分頁列本身保留原有設定並佔滿其餘寬度
- **AND** 工作區右側有一個預設隱藏、可調整寬度的 OpenSpec 面板，位於 Files／Changes 面板之外
- **AND** 按鈕與面板各只出現一次

#### Scenario: 保留使用者選用的側欄 mod

- **WHEN** 使用者將 sessionhub 版面的 Spaces、Agents 或底部區塊改用其他 mod，並更新整合
- **THEN** 該區塊的 mod 設定與尺寸維持不變

#### Scenario: 更新仍使用舊版側欄的版面

- **WHEN** 既有版面的側欄使用 `sessionhub-spaces` 或由 `sessionhub-status` 繪製的底部，且使用者更新整合
- **THEN** 這些區塊改用 Herdr 內建 mod
- **AND** `sessionhub-spaces` 資料夾被移除

### Requirement: 只異動 SessionHub 擁有的檔案

系統 SHALL 在安裝、更新與移除時，只異動 SessionHub 內建 mod 的資料夾、sessionhub 版面與縮圖，以及內容符合內嵌版本的 `sessionhub-dracula` 主題。系統 SHALL 保留 Herdr 主版面及其他 mod、版面與主題，包括使用者原有的 `spaces-compact`。

#### Scenario: 安裝不影響主版面

- **WHEN** 使用者安裝或更新 Herdr 整合
- **THEN** Herdr 主版面與其他 mod、版面、主題的內容維持不變

#### Scenario: 同名主題內容不同

- **WHEN** Herdr 已有內容不同的 `sessionhub-dracula` 主題
- **THEN** 安裝或更新回報衝突且不寫入任何檔案
- **AND** 移除整合時保留該主題

#### Scenario: 移除整合

- **WHEN** 使用者按下移除
- **THEN** SessionHub 狀態列與 OpenSpec 面板 mod、舊版的 `sessionhub-spaces`、sessionhub 版面與縮圖被刪除；同名主題只有內容符合內嵌版本時才刪除
- **AND** 狀態變為「未安裝」

### Requirement: 驗證安裝結果

系統 SHALL 在安裝或更新完成後，若系統中可執行 Herdr 的 App 指令，則驗證已安裝的每個 SessionHub mod 都可正常載入，並回報驗證結果；無法執行驗證時 SHALL 告知使用者未驗證，而非視為失敗。

#### Scenario: 驗證通過

- **WHEN** 安裝完成且 Herdr App 指令可用、所有 SessionHub mod 載入成功
- **THEN** 系統回報安裝成功

#### Scenario: 驗證失敗

- **WHEN** 安裝完成但任一 SessionHub mod 載入失敗
- **THEN** 系統回報驗證失敗與錯誤訊息，並指出是哪個 mod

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
