## Purpose

讓使用者不必先從 Dashboard 尋找專案，即可由 Sidebar 的低干擾入口查看目前尚未出現在導覽中的已偵測專案，或手動選擇資料夾，並選擇開啟或釘選。

## Requirements

### Requirement: 專案分隔線提供單一新增入口

Sidebar SHALL 在 Dashboard 下方的主要專案分隔線提供單一 `+ New` 入口；入口 SHALL 使用與分隔線相近的低對比色彩及與分支標籤相同層級的文字尺寸，不得另占一列或在每個專案區段重複顯示。

#### Scenario: 展開狀態顯示新增入口

- **WHEN** Sidebar 處於展開狀態
- **THEN** Dashboard 下方的分隔線尾端 SHALL 顯示低對比 `+ New` 按鈕
- **AND** 按鈕與分隔線共用同一列，不增加明顯垂直高度

#### Scenario: 同時存在釘選與已開啟區段

- **WHEN** Sidebar 同時顯示釘選專案與已開啟未釘選專案，因而出現多條區段分隔線
- **THEN** 專案選擇入口 SHALL 只出現在 Dashboard 下方的第一條主要分隔線
- **AND** 已開啟區段原有的全部關閉操作 SHALL 維持不變

#### Scenario: 收折狀態顯示入口

- **WHEN** Sidebar 處於收折狀態
- **THEN** 入口 SHALL 以緊湊 `+` icon 保持可用
- **AND** accessible name 與 tooltip SHALL 使用在地化的新增專案文案

### Requirement: Modal 僅列出可加入的已偵測專案

啟用新增入口後，系統 SHALL 開啟 modal，列出目前已偵測且同時不在釘選清單與已開啟清單中的專案。每筆候選 SHALL 顯示專案名稱，並在資料存在時顯示分支與路徑。

#### Scenario: 顯示候選專案

- **WHEN** 已偵測專案中存在尚未釘選且尚未開啟的項目
- **THEN** modal SHALL 列出所有符合條件且未隱藏的候選專案
- **AND** 不得列出任何已釘選或已開啟的專案
- **AND** 沒有 Session 的工作樹與手動加入的專案 SHALL 標示尚無 Session

#### Scenario: 沒有候選專案

- **WHEN** 所有已偵測專案都已釘選或開啟，或目前沒有已偵測專案
- **THEN** modal SHALL 顯示在地化空狀態
- **AND** 不顯示無效的專案 action

#### Scenario: 候選項目超出可視高度

- **WHEN** 候選專案數量超出 modal 可視高度
- **THEN** 清單區 SHALL 可在 modal 內捲動
- **AND** dialog 不得超出應用程式可視邊界

### Requirement: 搜尋候選專案

modal SHALL 提供搜尋欄，依專案名稱、分支與路徑即時篩選，不分大小寫與路徑分隔符；以空白分隔的多個關鍵字須全部符合。

#### Scenario: 輸入關鍵字

- **WHEN** 使用者輸入關鍵字
- **THEN** 清單 SHALL 只顯示符合的專案；沒有結果時顯示對應的空狀態

### Requirement: 隱藏不需要的候選專案

modal SHALL 預設隱藏位於系統暫存目錄或 worktree 存放目錄（`.worktree`、`.worktrees`、`.claude/worktrees`）、目錄已不存在，或使用者手動隱藏的專案，並提供切換以顯示這些專案及其原因。隱藏 SHALL 只影響候選清單，不刪除 Session，也不影響已釘選或已開啟的專案。

#### Scenario: 暫存或已刪除的目錄

- **WHEN** 候選專案位於系統暫存目錄，或開啟 modal 時其目錄已不存在
- **THEN** 該專案 SHALL 預設不顯示；目錄恢復後 SHALL 重新顯示

#### Scenario: Worktree 存放目錄

- **WHEN** 候選專案位於 worktree 存放目錄之下
- **THEN** 該專案 SHALL 預設不顯示，顯示已隱藏的專案後仍可開啟
- **AND** 側欄的工作樹群組與彈出選單 SHALL 不受影響

#### Scenario: 手動隱藏與取消

- **WHEN** 使用者對候選專案選擇隱藏
- **THEN** 該專案 SHALL 從清單移除並保存設定，重啟後維持隱藏
- **AND** 使用者顯示已隱藏的專案後 SHALL 可取消隱藏

### Requirement: 手動選擇專案資料夾

modal SHALL 提供「新增專案」操作以選擇資料夾，讓沒有 Session 的專案也能加入導覽。系統 SHALL 記住加入的資料夾，重啟後仍可釘選顯示或從候選清單選取。

#### Scenario: 選擇尚未加入的資料夾

- **WHEN** 使用者選擇 Git 儲存庫、其子目錄或一般資料夾
- **THEN** 系統 SHALL 將該專案加入已開啟區段、切換至該專案並關閉 modal；該專案先前若被手動隱藏則取消隱藏
- **AND** Git 儲存庫的子目錄 SHALL 對應到所屬的工作樹根目錄

#### Scenario: 資料夾已在導覽中

- **WHEN** 使用者選擇的專案已開啟，或其群組已釘選
- **THEN** 系統 SHALL 切換至該專案並關閉 modal，不產生重複項目

#### Scenario: 取消或無法讀取

- **WHEN** 使用者取消選擇，或資料夾無法讀取
- **THEN** 導覽狀態 SHALL 維持不變；無法讀取時 SHALL 顯示錯誤提示

### Requirement: 候選專案可選擇開啟或釘選

每個候選專案 SHALL 提供「開啟」與「釘選」操作，分別加入已開啟區段或釘選區段；任一操作成功後 SHALL 關閉 modal，且不得產生重複項目。

#### Scenario: 開啟候選專案

- **WHEN** 使用者對候選專案選擇「開啟」
- **THEN** 專案 SHALL 加入已開啟未釘選清單
- **AND** active view SHALL 切換至該專案
- **AND** modal SHALL 關閉

#### Scenario: 釘選候選專案

- **WHEN** 使用者對候選專案選擇「釘選」
- **THEN** 專案 SHALL 加入釘選順序末端並保存設定
- **AND** modal SHALL 關閉
- **AND** 專案不得同時重複顯示於未釘選清單

#### Scenario: 關閉 modal 不變更 Sidebar

- **WHEN** 使用者按下關閉按鈕、Escape 或啟用 backdrop 關閉行為
- **THEN** modal SHALL 關閉
- **AND** 釘選、已開啟及 active view 狀態 SHALL 維持不變

### Requirement: 專案選擇 modal 維持可及性與視覺一致性

專案選擇 modal SHALL 使用既有 SessionHub dialog 視覺語言、design token 與在地化文案，並提供 dialog semantics、初始焦點、鍵盤操作及關閉後焦點回復。

#### Scenario: 以鍵盤開啟與關閉

- **WHEN** 使用者以鍵盤啟用 `+ New` 並於 modal 內操作
- **THEN** 焦點 SHALL 移入 dialog 的可操作內容
- **AND** Escape 關閉後焦點 SHALL 回到原新增入口

#### Scenario: 雙主題顯示

- **WHEN** 應用程式使用淺色或深色主題
- **THEN** modal、候選列、次要資訊、hover、focus 與 action SHALL 保持可辨識對比
