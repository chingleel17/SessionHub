# Design

## Context

- 動機見 proposal.md。行為規格見 `specs/herdr-openspec-panel` 與 `specs/herdr-integration-installer`。
- Herdr 內建 mod（含 `tabs`）與內建版面為唯讀，每次啟動整包覆蓋；Files／Changes 按鈕寫死在內建 `tabs` mod 中，無法從外部加入新按鈕。
- 舊版安裝器以 Herdr 的 `layouts/main.json` 產生 `layouts/sessionhub.json`。使用者採用的 SessionHub 版面已有 `spaces-compact`、`agents-claude-mode` 與 `sessionhub-dracula`；新版直接從內嵌的 SessionHub 範本產生版面以保留這些設定。
- Herdr mod 可用的能力：`exec`（可帶 `on` 指定機器）、`hc`、`readTextFile`、`watchFolder`、`focused`、`spaces`、`layout`、`run`、`props`；`gpui-base` 提供 `TextView.markdown`。沒有列目錄 API。
- 外部參考：runkids/skillshare 的 Herdr mod 以「同一 mod 的 toggle 角色區塊 + 獨立 column 面板」方式加入按鈕與面板，不 fork 內建 `tabs`。

## Goals / Non-Goals

**Goals:**

- 單一 mod `sessionhub-openspec` 同時提供切換按鈕與面板，以 `props.role` 區分。
- 純邏輯（狀態判定、排序、預設 artifact、Markdown 前處理、檔案變動判斷）與 Herdr API 分離，可用 `bun test` 測試。
- 版面轉換維持「失敗不寫任何檔案」與「只動 SessionHub 擁有的檔案」的既有保證。

**Non-Goals:**

- 除了切換 task 勾選標記之外，不在面板內編輯 artifact 內容；propose/apply/archive 只提供指令供複製，由使用者自行貼上執行。
- 不支援 archived changes、specs 瀏覽與搜尋。
- 不改動 SessionHub 主程式前端，也不讓主程式與 mod 共用程式碼（兩者執行環境不同）。

## Decisions

### D1：按鈕與面板採 skillshare 模式，不 fork 內建 tabs

- 版面把原分頁列區塊包進 `tabs-row`（row，沿用原區塊的高度，設 `resizable: false`，避免 toggle 與分頁列之間出現可拖曳分隔線），左側插入 `openspec-toggle` 區塊（`props.role = "toggle"`，固定寬度約 112px），原分頁列改為 `size: { weight: 1 }`，其餘屬性保留。
- 按鈕放左側，因為 Windows 在 `titlebar: "none"` 時，視窗控制鈕畫在 `tabs` 區塊最右端。
- 面板為顯示分頁內容的工作區 row（目前為 `work-body`）的最後一個子節點：`{ id: "openspec-panel", type: "column", hidden: true, size: { px: 400 }, min: 360, max: 720, children: [{ id: "openspec", type: "block", content: { mod: "sessionhub-openspec" } }] }`。
- 開關使用 `run("layout.toggle", { id: "openspec-panel" })` 與 `layout.hide`；隱藏狀態屬於版面，跨 space 與重啟都保留。
- 不放進 Files／Changes 的 `panel-body` stack：內建 `tabs` 會依 space 還原該 stack，會把我們的面板關掉。
- 替代方案：fork `tabs` 成自有 mod，按鈕可放在 Files 旁，但需長期追 Herdr 對 tabs 的更新，已與使用者確認不採用。

### D2：版面轉換的定位方式

- 分頁列：唯一一個 `content.mod == "tabs"` 的區塊。
- 工作區：唯一一個 `content.tab` 存在的區塊，其父節點即為插入面板的 row。
- 每次安裝都從 `include_str!` 內嵌的 `integrations/herdr/layouts/sessionhub.json` 重新產生；不讀 `layouts/main.json` 或合併已安裝的版面。範本與主題原始檔均唯讀。
- 範本保留對 `spaces-compact` 與 `agents-claude-mode` 的參照；這兩個自訂 mod 仍由 Herdr 使用者管理，安裝器只會安裝 SessionHub 的兩個 mod。
- 狀態列定位接受 `sessionhub-status` 或 `workspace-status`，合計必須剛好一個；輸出一律設定 `sessionhub-status`，覆寫範本的 `snapshotPath`。
- 任何區塊數量不符、工作區不是 row，或範本已存在 `tabs-row`、`openspec-toggle`、`openspec-panel`、`openspec` 任一 ID，均在寫檔前回報錯誤。
- `build_layout` 串接狀態列、分頁列、工作區轉換與縮圖設定；測試涵蓋範本的自訂 mod、主題、快照路徑及衝突。

### D3：安裝器的多 mod 結構

- 以 `MANAGED_MODS: [(mod 名稱, &[(檔名, 內容)])]` 取代單一 `MOD_FILES`；`IntegrationPaths` 改持有各 mod 資料夾。
- Herdr 設定資料夾存在即可偵測，不要求 `layouts/main.json`。狀態列 mod 或 sessionhub 版面不存在 →「未安裝」；有舊整合但兩個 mod、產出版面、主題或縮圖不符目前版本 →「需更新」。版面與主題比對 JSON 內容；舊 `.sessionhub-install.json` 不參與判斷，成功更新後移除，無須產生新版標記。
- 主題安裝至 `themes/sessionhub-dracula.json`。尚無檔案就寫入；若 JSON 內容相同則沿用。遇到同名但內容不同的主題，安裝或更新在寫任何檔案前回報衝突，移除也保留該主題；只刪除與內嵌主題一致的檔案。
- `verify_install` 對每個 mod 資料夾各跑一次 `herdr-app check`，任一失敗即回報失敗並帶上 mod 名稱。
- 移除時刪除兩個 mod 資料夾、版面、縮圖與符合上述所有權條件的主題。

### D4：資料讀取

- 起點資料夾：沿用內建 changes mod 的做法，取聚焦終端機的 cwd（無則 space folder）；`on` 參數沿用 space 的機器，遠端機器也能運作。
- 專案根目錄與 change 清單：以起點資料夾為 cwd 執行 `openspec list --json`，根目錄直接採用回傳的 `root.path`（CLI 會往上找最近的 OpenSpec 根目錄，已實測子資料夾 `src-tauri` 回傳 repo 根目錄）。不另用 `git rev-parse`，避免 git root 與 OpenSpec root 不一致時讀錯路徑。
- 取 `changes[]` 的 `name`、`completedTasks`、`totalTasks`、`lastModified`，依 `lastModified` 由新到舊排序。
  - Windows 上，已安裝的 OpenSpec 可在 `pwsh` 中直接執行，因為 PowerShell 會解析 npm 提供的 shim；Herdr `exec` 直接啟動程式、不經 shell，不會將裸指令 `openspec` 解析為 `.cmd` shim。以 Herdr App 0.1.18 的隔離視窗執行暫時 mod 實測：`exec("openspec", ["list", "--json"])` 拒絕並回報 `cannot run openspec: program not found`；`exec("cmd.exe", ["/d", "/s", "/c", "openspec", "list", "--json"])` 結束碼為 0、stderr 為空，且 stdout 為含正確 `root.path` 的 JSON。Windows 使用 `cmd.exe`，其他平台直接執行 `openspec`。
  - 選用 CLI 而非自行列目錄，是為了讓 tasks 計數與 OpenSpec 本身一致。
- artifact 是否存在：以 `readTextFile` 讀 `<root.path>/openspec/changes/<name>/{proposal,design,tasks}.md`，回傳 null 視為不存在；列表只需判斷存在，內容僅在「檢視」時讀取所選檔案。
- 判斷「沒有 OpenSpec」：輸出為合法 JSON、`root` 為 null 且 `status[]` 含 `code: "no_openspec_root"`（實測結束碼為 1，因此不能只看結束碼判斷 CLI 失敗）。輸出無法解析為 JSON 或指令無法執行時，才顯示需要安裝 OpenSpec CLI 的提示。

### D5：自動更新與生命週期

- 只有面板區塊在版面中可見時才啟動讀取迴圈；`render` 時偵測可見性，從隱藏變顯示時重新讀取，隱藏時取消 watch。
- `watchFolder(<root>/openspec/changes)` 有變動即重讀清單，若變動路徑屬於正在檢視的 change 則同步重讀內容；另以 30 秒保險計時重讀，與 `sessionhub-status` 相同。
- 專案切換（聚焦終端機或 space 改變導致根目錄不同）時重設選取並重新讀取。
- 依機器與 CLI 回傳的 OpenSpec 根目錄快取最近 32 筆成功清單（含任務進度及 artifact 是否存在），同時保留在記憶體與 mod 的 `localStorage`；最多記住 128 個已解析的工作目錄對應。Windows 路徑統一斜線與大小寫，遠端不同機器的同名路徑分開儲存。不快取 artifact 原文、錯誤或找不到根目錄的結果；儲存失敗時仍可使用記憶體快取。
- 切回已知專案時，在 render 立即顯示快取，再背景驗證；重載 mod 後也可從 `localStorage` 立即顯示。切換至同一已知根目錄不重跑 CLI、不重設選取；未知工作目錄仍由 CLI 解析最近根目錄，避免跳過巢狀專案。已知同一根的並行讀取共用同一個 Promise；檔案監看事件仍可要求補跑。
- 讀取失敗時保留上次成功資料並顯示錯誤；首次讀取前顯示佔位列。
- 標頭的重新整理按鈕與自動更新共用同一個 `reload()`：以 `loading` 旗標防止重入，讀取中按鈕圖示旋轉且不可點；在「檢視」tab 時同時重讀目前 artifact。重新整理不重建 watch，只有 watch 失效（被回收或拋錯）時才在下一輪重新建立。

### D6：複製指令

- 點擊按鈕時，用 GPUI 事件 context 的 `cx.write_to_clipboard(command)` 複製完整 slash command（含 change 名稱）。按鈕不受 agent 焦點影響；成功時顯示「已複製」約 2 秒，失敗時顯示原因。
- 原先的直接送出在隔離視窗可送達，但會等待終端機輸入就緒。使用者實測後決定改為即時複製，並自行決定貼在哪裡。
- 第 1 組焦點驗證紀錄：Herdr App 0.1.18 隔離視窗中，點擊 mod 按鈕前、事件當下及 250ms 後，`focused()` 都回傳相同的 space、pane、`terminal: "t2"` 與 `agent: "t2"`。此結果保留供參考，剪貼簿操作不依賴它。

### D7：Markdown 呈現

- proposal.md、design.md：整份以 `TextView.markdown` 唯讀顯示，`scrollable(true)`、`selectable(true)`。
- tasks.md：因為要可點擊勾選，不能整份交給 TextView。純邏輯模組把檔案切成區段序列：
  - `task` 區段：符合 `^\s*- \[( |x|X)\] ` 的行，記錄行號、縮排、是否完成、其餘文字。以 gpui 自繪成「勾選框 + 文字」的列，文字仍用小型 `TextView.markdown` 渲染行內格式（粗體、code）。
  - `markdown` 區段：連續的非 task 行（標題、說明、`## Workflow follow-up` 的一般條列），各自以 `TextView.markdown` 顯示。
  - 程式碼區塊（``` 圍起的範圍）內的 `- [ ]` 不視為 task。
- 整個檢視區用一個可捲動的 `v_flex` 承載所有區段。
- Herdr App 0.1.18 實測：使用 `gpui-base` 的 `TextView.markdown(...).scrollable(false)`，將段落與自繪勾選列包為 `.flex_none()` 子節點，放入 `.flex_1().min_h(0).overflow_y_scroll()` 的 `v_flex`。21 個交錯區段自然換行且不重疊；內容高 1858.4px、視口高 758.4px，捲至末列時 `ScrollHandle` 的垂直位移為 1100px。保留完整 Markdown 渲染。

### D9：task 勾選寫回

- 讀取 tasks.md 時保留完整原文 `source` 作為版本基準。
- 點擊勾選框時，純函式 `toggleTask(source, lineIndex)` 只把該行的 `[ ]`／`[x]` 互換並回傳新全文；若該行已不是 task（基準已過期），回傳錯誤。保留原本的換行字元（CRLF／LF）與其他行逐字不變。
- 以 `writeTextFile(path, next, source)` 寫入，Herdr 只在檔案內容仍等於 `source` 時才寫入，等同 compare-and-swap：
  - 成功：Herdr App 0.1.18 實測 Promise resolve 為 `null`，重新讀取確認寫入內容保留 CRLF。以 `next` 作為新基準並更新畫面，列表進度由檔案監看觸發重讀（不另外樂觀改進度，避免與 CLI 計數不一致）。
  - 內容不符而被拒：實測 Promise reject 為 `Error`，沒有 `code`，`message` 含 `The file changed outside Herdr. Reload before saving; your draft is still here.`，且既有內容逐字不變。辨識 `The file changed outside Herdr.` 後重讀檔案、顯示「檔案已更新，請再試一次」。
  - 其他錯誤：維持原狀並顯示錯誤。
- 寫入期間以 `writing` 旗標停用該檔所有勾選框，避免連點產生以舊基準寫入的競爭。
- Herdr App 0.1.18 的 `writeTextFile(path, text, expected)` 沒有機器選項；遠端檔案可透過 `readTextFile(path, { on })` 檢視，勾選停用並顯示說明，避免對同名的本機路徑寫入。`checking()` 為 true（`herdr-app check` 執行中）時不寫檔。
- 替代方案：用 `exec` 呼叫 PowerShell 改檔，沒有 compare-and-swap 保證且跨平台差，不採用。

### D8：圖示與文字

- 按鈕圖示使用 Lucide `list-checks`（ISC 授權，與 Herdr 內建 Files／Changes 同一套），放在 mod 資料夾內並由安裝器一併寫入。
- 面板文字（tab 名稱、狀態標籤、提示）集中在純邏輯模組的常數物件，狀態標籤與 SessionHub Cols 相同。

## Risks / Trade-offs

- [內嵌範本與 Herdr 版面格式不相容] → 更新範本並重跑測試；定位失敗會報錯且不寫檔。
- [`openspec` CLI 未安裝或不在 Herdr 的 PATH] → 面板顯示明確的安裝提示；Windows 依 D4 用 `cmd.exe` 執行 `.cmd` shim。
- [按鈕在分頁列最左，而非 Files 旁] → 已與使用者確認接受。
- [mod 與 SessionHub 前端各有一份狀態判定邏輯] → 規則簡單且已有規格約束；兩份測試各自覆蓋相同案例表。
- [使用者勾選時 agent 同時在改 tasks.md] → `writeTextFile` 的 expected 比對保證不覆蓋，被拒時重讀；最壞情況是使用者要再點一次。
- [tasks.md 超過 1 MiB 讀取上限] → 實務上不會發生；讀到 null 但列表顯示有 tasks 時顯示「檔案過大無法顯示」。

## Migration Plan

- 舊版整合依實際檔案比對判定「需更新」，不依賴舊 marker。新版會從 SessionHub 範本重建版面並保留範本的自訂樣式；相同的已安裝主題可直接沿用，內容不同則先處理主題衝突再更新。
- 降版前可先用新版移除整合。舊版安裝器從 Herdr 主版面重建，且不認得 OpenSpec mod 或內嵌主題。
