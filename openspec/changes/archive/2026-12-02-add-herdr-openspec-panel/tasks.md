# Tasks

## 1. Herdr 執行環境驗證

- [x] 1.1 在 Herdr 內以暫時 mod 驗證 `exec("openspec", ["list", "--json"])` 與 `cmd.exe /d /s /c openspec list --json` 哪一種可在 Windows 取得輸出，將結論寫入 design.md D4 並刪除暫時 mod
- [x] 1.2 驗證在可捲動 `v_flex` 中疊放多個 `TextView.markdown` 與自繪勾選列時的高度與捲動表現，並驗證 `writeTextFile` 在 expected 不符時的回傳／拋錯形式，將結論寫入 design.md D7、D9
- [x] 1.3 驗證點擊 mod 區塊後 `focused()` 是否仍回傳原本的終端機與 agent，將結論寫入 design.md D6（決定是否需要記住最後聚焦的 agent）

## 2. 純邏輯模組

- [x] 2.1 新增 `integrations/herdr/sessionhub-openspec/openspec.js`：解析 `openspec list --json`（含 `root.path` 與 `no_openspec_root` 判定）、依 `lastModified` 排序、依 artifact 與進度決定狀態標籤與 slash command（規則同 Cols），並新增 `tests/herdrOpenspecMod.test.ts` 覆蓋待 propose／可 apply（無 tasks 與 0 task）／進行中／可封存，`bun test` 通過
- [x] 2.2 在 `openspec.js` 加入預設 artifact 選擇（tasks → proposal → design → 無）、判斷變動路徑是否屬於某 change 與面板文字常數，補對應測試並 `bun test` 通過
- [x] 2.3 在 `openspec.js` 加入 tasks.md 區段切分（task 行、markdown 區段、程式碼區塊內不視為 task）與 `toggleTask(source, lineIndex)`（只互換該行標記、保留 CRLF／LF、該行已非 task 時回傳錯誤），補測試覆蓋巢狀縮排、大寫 `[X]`、CRLF 檔案、程式碼區塊與過期行號，`bun test` 通過

## 3. OpenSpec mod 畫面與行為

- [x] 3.1 建立 `mod.json`（`place: none`）與 Lucide `list-checks.svg`，`main.js` 實作 `role: "toggle"` 按鈕：顯示圖示與「OpenSpec」，面板顯示時呈選取狀態，點擊執行 `layout.toggle { id: "openspec-panel" }`；以 `herdr-app check` 檢查 mod 通過
- [x] 3.2 實作面板標頭（專案名稱、關閉按鈕執行 `layout.hide`）與專案解析（聚焦終端機 cwd → space folder，根目錄取 `openspec list --json` 的 `root.path`），涵蓋找不到 OpenSpec 根目錄、找不到 CLI 兩種狀態；在 Herdr 中切換不同專案的終端機確認標頭與狀態正確
- [x] 3.3 實作「列表／檢視」tab 與列表：Cols 樣式列（名稱、進度條、X/Y、狀態標籤、指令按鈕）、首次載入佔位、空狀態；在本專案確認列出 active changes 且不含 archived
- [x] 3.4 實作「檢視」：點選 change 切換到檢視並開啟預設 artifact，proposal／design／tasks chip 切換（不存在者停用），proposal／design 以唯讀 Markdown 佔滿面板並可捲動，tasks 以區段渲染（勾選列 + markdown 區段）；在 Herdr 中點選有／無 tasks.md 的 change 確認行為
- [x] 3.5 實作 task 勾選寫回：點擊勾選框以 `toggleTask` 產生新內容、`writeTextFile(path, next, source)` 寫入、寫入中停用勾選框、內容不符時重讀並提示「檔案已更新，請再試一次」、其他錯誤維持原狀並提示；在 Herdr 中勾選與取消勾選確認檔案只改該行且列表進度更新，並在 agent 修改檔案後點擊舊畫面確認不覆蓋
- [x] 3.6 實作複製指令：點擊以 GPUI 將完整 slash command 複製到剪貼簿，不需聚焦 agent，成功顯示「已複製」約 2 秒，失敗顯示原因；在隔離 Herdr 視窗聚焦未執行 agent 的終端機，點擊按鈕後貼上並確認完整指令
- [x] 3.7 實作生命週期與重新整理：面板可見時才讀取、`watchFolder(openspec/changes)` 變動重讀清單與正在檢視的內容、30 秒保險重讀、專案切換重設、檢視中的 change 消失時切回列表、讀取失敗保留舊資料、標頭重新整理按鈕（讀取中旋轉且不可重入，檢視中一併重讀 artifact）；在 Herdr 中以編輯器勾選 tasks.md 確認進度即時更新、點重新整理確認立即重讀、隱藏面板後無 exec 呼叫
- [x] 3.8 依 OpenSpec 根目錄以記憶體與 `localStorage` 快取成功清單；切回立即顯示並背景驗證、共用同根的進行中讀取、切換同根不重讀。補回歸測試並在隔離 Herdr 視窗驗證切回專案立即顯示

## 4. 安裝器擴充

- [x] 4.1 內嵌兩個 mod 與 `sessionhub-dracula` 主題；以 Herdr 設定資料夾是否存在偵測 Herdr，安裝狀態比對 mod、產出版面、主題與縮圖，不依賴主版面或舊 marker。測試安裝、舊版升級、主題衝突與移除
- [x] 4.2 由內嵌 `integrations/herdr/layouts/sessionhub.json` 產生版面：覆寫本機 `snapshotPath`，套用 `wrap_tabs_block`、`append_openspec_panel` 與縮圖。測試保留自訂 mod、主題、原屬性、各節點只出現一次；狀態列兼容兩種名稱，結構錯誤或 ID 衝突不寫檔
- [x] 4.3 `verify_install` 對每個 mod 執行 `herdr-app check`，失敗訊息帶 mod 名稱；補 `cargo test` 覆蓋無 CLI 時回報未驗證
- [x] 4.4 更新 `integrations/herdr/layouts/sessionhub.svg` 縮圖加入 OpenSpec 按鈕與面板位置，並在 `cargo test` 既有縮圖比對中確認通過

## 5. 整合驗證

- [x] 5.1 執行 `bun run build`、`bun test`、`cd src-tauri && cargo test`、OpenSpec 嚴格驗證與兩個 mod 的 `herdr-app check`；使用隔離 `HERDR_APP_HOME` 實際安裝，確認保留 `spaces-compact`、`agents-claude-mode`、`sessionhub-dracula` 且加入 OpenSpec 節點
- [x] 5.2 從 SessionHub 設定頁對既有安裝按「更新」，確認狀態變為「已安裝」、`herdr-app check` 通過、切換到 sessionhub 版面後按鈕在分頁列最左且視窗控制鈕仍在最右、面板可與 Files／Changes 同時開啟、切換 space 保留開關狀態
