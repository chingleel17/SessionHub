# herdr-openspec-panel Specification

## Purpose

讓使用者在 Herdr 視窗內直接查看目前專案的 OpenSpec active changes、閱讀其 artifact 內容，並複製下一步的 OpenSpec 指令，不必切換回 SessionHub。

## Requirements

### Requirement: OpenSpec 切換按鈕

sessionhub 版面 SHALL 在分頁列最左側顯示文字為「OpenSpec」並帶有清單勾選圖示的按鈕，點擊時切換 OpenSpec 面板的顯示與隱藏；面板顯示時按鈕呈選取狀態。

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

- **WHEN** OpenSpec 面板顯示中，使用者切換到另一個 space
- **THEN** OpenSpec 面板維持顯示，內容改為新 space 對應的專案

#### Scenario: 不遮擋視窗控制按鈕

- **WHEN** 視窗在 Windows 上以無系統標題列方式顯示
- **THEN** 最小化、最大化與關閉按鈕仍位於分頁列最右側

### Requirement: 依聚焦終端機決定專案

OpenSpec 面板 SHALL 以目前聚焦終端機的資料夾（沒有時改用 space 的資料夾）往上最近的 OpenSpec 根目錄作為讀取的專案，判定方式與 OpenSpec CLI 一致，並在面板標頭顯示該根目錄的資料夾名稱。

#### Scenario: 聚焦終端機位於專案子資料夾

- **WHEN** 聚焦終端機的資料夾是某 OpenSpec 專案的子資料夾
- **THEN** 面板讀取該專案根目錄下的 OpenSpec changes

#### Scenario: 找不到 OpenSpec 根目錄

- **WHEN** 聚焦終端機的資料夾往上都找不到 OpenSpec 根目錄
- **THEN** 面板顯示「此資料夾沒有 OpenSpec」的空狀態，並提示聚焦位於 OpenSpec 專案內的終端機

#### Scenario: 找不到 OpenSpec CLI

- **WHEN** 系統無法執行 `openspec` 指令
- **THEN** 面板顯示需要安裝 OpenSpec CLI 的錯誤訊息，不顯示空白列表

### Requirement: 面板 tab 切換列表與檢視

OpenSpec 面板頂部 SHALL 提供「列表」與「檢視」兩個 tab，分別顯示 active changes 列表與單一 change 的 artifact 內容；尚未選取 change 時「檢視」tab 停用。

#### Scenario: 預設顯示列表

- **WHEN** 使用者第一次開啟 OpenSpec 面板
- **THEN** 面板顯示「列表」tab，「檢視」tab 為停用狀態

#### Scenario: 手動切回列表

- **WHEN** 使用者在「檢視」tab 時點擊「列表」
- **THEN** 面板顯示列表，並保留先前選取的 change 與 artifact，再點「檢視」可回到原內容

### Requirement: 列出 active changes

「列表」tab SHALL 列出專案中所有未封存的 OpenSpec changes，每列顯示 change 名稱、tasks 完成進度條與「完成數/總數」、狀態標籤，以及對應的 OpenSpec 指令按鈕；不顯示已封存的 changes 與 specs。

#### Scenario: 顯示 change 列

- **WHEN** 專案有 active changes
- **THEN** 每個 change 顯示一列，包含名稱、進度條、狀態標籤與指令按鈕

#### Scenario: 沒有 active changes

- **WHEN** 專案有 OpenSpec 但沒有任何 active change
- **THEN** 列表顯示「目前沒有進行中的 change」

### Requirement: 狀態標籤與對應指令

每個 change 的狀態標籤與指令 SHALL 依其 artifact 與 tasks 進度決定，規則與 SessionHub Plans & Specs 的 Cols 模式一致。

#### Scenario: 尚未建立 proposal

- **WHEN** change 沒有 proposal.md
- **THEN** 標籤為「待 propose」，指令為 `/opsx:propose <change-name>`

#### Scenario: 有 proposal 但沒有 tasks

- **WHEN** change 有 proposal.md，但沒有 tasks.md 或 tasks.md 沒有任何 task
- **THEN** 標籤為「可 apply」，指令為 `/opsx:apply <change-name>`

#### Scenario: tasks 進行中

- **WHEN** tasks 完成數小於總數
- **THEN** 標籤為「進行中 X/Y」（X 為完成數、Y 為總數），指令為 `/opsx:apply <change-name>`

#### Scenario: tasks 全部完成

- **WHEN** tasks 總數大於 0 且完成數等於總數
- **THEN** 標籤為「可封存」，指令為 `/opsx:archive <change-name>`

### Requirement: 點選 change 開啟檢視

使用者點選列表中的 change 時，面板 SHALL 切換到「檢視」tab 並顯示該 change 的 tasks.md；沒有 tasks.md 時改顯示 proposal.md；兩者都沒有時顯示 design.md 或空狀態。

#### Scenario: change 有 tasks.md

- **WHEN** 使用者點選有 tasks.md 的 change
- **THEN** 面板切換到「檢視」並顯示 tasks.md 內容

#### Scenario: change 沒有 tasks.md

- **WHEN** 使用者點選沒有 tasks.md 但有 proposal.md 的 change
- **THEN** 面板切換到「檢視」並顯示 proposal.md 內容

### Requirement: 檢視 artifact 內容

「檢視」tab SHALL 在頂部顯示 change 名稱與 proposal、design、tasks 三個 artifact 切換按鈕（只有存在的 artifact 可點），下方以 Markdown 格式渲染所選 artifact，內容區佔滿面板其餘空間並可捲動，tasks 的勾選項目需能辨識完成與未完成。

#### Scenario: 切換 artifact

- **WHEN** 使用者在「檢視」點擊 design
- **THEN** 內容區改為顯示 design.md，design 按鈕呈選取狀態

#### Scenario: artifact 不存在

- **WHEN** change 沒有 design.md
- **THEN** design 按鈕為停用狀態

#### Scenario: 顯示任務勾選狀態

- **WHEN** 顯示的 tasks.md 含有 `- [ ]` 與 `- [x]` 項目
- **THEN** 每個 task 前方顯示勾選框，使用者可從畫面分辨每個 task 是否完成

#### Scenario: proposal 與 design 為唯讀

- **WHEN** 顯示的是 proposal.md 或 design.md
- **THEN** 內容以唯讀 Markdown 呈現，不提供勾選

### Requirement: 在面板勾選 task

檢視 tasks.md 時，使用者 SHALL 能點擊 task 的勾選框切換完成狀態，系統只改寫該 task 行的勾選標記並存回檔案；若檔案在讀取後已被其他程式修改，系統 SHALL 拒絕寫入、重新讀取並提示使用者，不得覆蓋他人的變更。

#### Scenario: 勾選成功

- **WHEN** 使用者點擊未完成 task 的勾選框，且檔案自讀取後未被修改
- **THEN** tasks.md 中該行由 `- [ ]` 改為 `- [x]`，其他內容逐字不變
- **AND** 勾選框呈完成狀態，列表中該 change 的進度與狀態標籤隨之更新

#### Scenario: 取消勾選

- **WHEN** 使用者點擊已完成 task 的勾選框
- **THEN** tasks.md 中該行改回 `- [ ]`

#### Scenario: 檔案已被外部修改

- **WHEN** 使用者點擊勾選框時，tasks.md 已在讀取後被 agent 或編輯器修改
- **THEN** 系統不寫入檔案，重新讀取並顯示最新內容
- **AND** 面板提示「檔案已更新，請再試一次」

#### Scenario: 寫入中不可重複操作

- **WHEN** 某個勾選的寫入尚未完成
- **THEN** 該 tasks.md 的勾選框暫時不可點擊，直到寫入完成或失敗

#### Scenario: 寫入失敗

- **WHEN** 寫入因權限或其他錯誤失敗
- **THEN** 勾選框維持原狀態，面板顯示失敗原因

### Requirement: 手動重新整理

OpenSpec 面板標頭 SHALL 提供重新整理按鈕，點擊時立即重新讀取 change 列表，若正在檢視 artifact 也一併重新讀取；讀取進行中按鈕顯示進行中狀態且不可重複觸發。

#### Scenario: 重新整理列表

- **WHEN** 使用者在「列表」tab 點擊重新整理
- **THEN** 系統重新讀取 change 列表並更新畫面

#### Scenario: 重新整理檢視中的內容

- **WHEN** 使用者在「檢視」tab 點擊重新整理
- **THEN** 系統重新讀取 change 列表與目前顯示的 artifact

#### Scenario: 讀取中不可重複觸發

- **WHEN** 重新整理尚未完成時使用者再次點擊
- **THEN** 不會啟動第二次讀取，按鈕持續顯示進行中狀態

### Requirement: 複製指令

change 列的指令按鈕 SHALL 在點擊時立即將該列的完整 OpenSpec 指令（含 change 名稱）複製到剪貼簿。按鈕 SHALL 保持可用，不依賴是否有聚焦的 agent。

#### Scenario: 成功複製

- **WHEN** 使用者點擊某列的指令按鈕
- **THEN** 剪貼簿包含該列的完整 slash command
- **AND** 面板顯示「已複製」約 2 秒

#### Scenario: 沒有聚焦的 agent

- **WHEN** 聚焦終端機沒有執行 agent，或沒有聚焦任何終端機
- **THEN** 指令按鈕仍可用，點擊可複製完整指令

#### Scenario: 複製失敗

- **WHEN** 寫入剪貼簿失敗
- **THEN** 面板顯示失敗原因，change 列表維持不變

### Requirement: 自動更新與讀取時機

OpenSpec 面板 SHALL 只在顯示時讀取資料：開啟面板或切換專案時讀取一次，之後在 `openspec/changes/` 內容變動時自動更新列表與正在檢視的 artifact；面板隱藏時停止讀取與監看。

#### Scenario: 檔案變動自動更新

- **WHEN** 面板顯示中，agent 勾選了 tasks.md 的 task
- **THEN** 列表的進度與狀態標籤更新，若正在檢視該 tasks.md 則內容同步更新

#### Scenario: 面板隱藏時不讀取

- **WHEN** OpenSpec 面板隱藏
- **THEN** 面板不執行任何讀取或監看，再次開啟時重新讀取

#### Scenario: 正在檢視的 change 被封存

- **WHEN** 使用者正在檢視的 change 被封存或刪除
- **THEN** 面板切回「列表」tab，「檢視」tab 回到停用狀態

#### Scenario: 讀取失敗保留既有資料

- **WHEN** 已顯示過列表後，某次重新讀取失敗
- **THEN** 面板保留上次成功的列表，並在旁顯示錯誤訊息，下次變動時重試

### Requirement: 載入狀態

OpenSpec 面板首次讀取專案時 SHALL 顯示與 change 列形狀相同的載入佔位，讀取完成後替換為實際內容，不得在讀取完成前顯示「沒有 change」。

#### Scenario: 首次載入

- **WHEN** 面板開啟且資料尚未讀取完成
- **THEN** 列表區顯示 change 列形狀的佔位

### Requirement: 依 OpenSpec 根目錄快取清單

OpenSpec 面板 SHALL 將每個已解析的專案最近一次成功取得的清單快取於記憶體和 mod 的 `localStorage`，以機器及 OpenSpec 根目錄區隔。切回已知專案 SHALL 立即顯示快取並在背景重新驗證。

#### Scenario: 切回有快取的專案

- **WHEN** 使用者切回已有成功清單的專案，或重載 mod 後開啟該專案
- **THEN** 面板立即顯示快取的清單與進度，背景讀取成功後才更新畫面
- **AND** 背景讀取失敗時仍顯示快取並提示錯誤

#### Scenario: 切換終端機但根目錄相同

- **WHEN** 切到已解析為同一個 OpenSpec 根目錄的另一個終端機
- **THEN** 保持目前的清單與檢視，不因切換而重跑 OpenSpec CLI

#### Scenario: 同一根目錄正在讀取

- **WHEN** 已知根目錄的讀取尚未完成，面板再次請求同一根目錄
- **THEN** 共用進行中的讀取，不平行啟動第二次 CLI
