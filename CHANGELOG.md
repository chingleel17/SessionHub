# Changelog

本專案的所有重要變更都記錄在此檔案。

格式依循 [Keep a Changelog](https://keepachangelog.com/zh-TW/1.1.0/)，版本號依循 [Semantic Versioning](https://semver.org/lang/zh-TW/)。

每個版本的變更分為以下類別（沒有內容的類別可省略）：

- **新增**：全新的功能
- **調整**：既有功能的行為變更、重構或體驗改進
- **修正**：錯誤修復
- **移除**：被拿掉的功能

## [Unreleased]

### 新增

- MCP server 編輯表單新增「驗證方式」（Bearer Token、API Key），環境變數改為逐列編輯並可貼上 `.env` 內容
- 可為 token、header 與環境變數選擇存放位置，避免寫入設定檔：OpenCode 以及 Claude、Codex 的 HTTP server 存到 `~/.secrets`，其餘改為引用環境變數
- 專案選取器新增「新增專案」，可選擇資料夾並直接開啟，尚無 session 的專案也能查看 Plans & Specs
- 專案選取器可搜尋與手動隱藏專案，並預設隱藏暫存目錄、worktree 存放目錄與已刪除目錄
- 側欄收折時，滑鼠停留於專案圖示（或按 `→`）會顯示 worktree 選單
- 活動快照（`activity-snapshot.json`）的各平台用量新增 `fetchedAt`，外部工具可判斷用量是否過舊

### 調整

- Herdr 整合的側欄（Spaces、Agents 與底部）改用 Herdr 內建 mod，更新時保留使用者選用的 mod 與區塊尺寸
- Worktree 清單改由 Git 取得，新建立但尚無 session 的 worktree 也會顯示

### 修正

- 專案頁捲動時，session 卡片不再從固定標頭上方的縫隙露出
- 側欄收折時不再顯示 worktree 箭頭與子列；目前位於 worktree 時改為標示其父專案，展開後還原原本的群組狀態

### 移除

- Herdr 整合不再附帶 `sessionhub-spaces`，更新時會移除舊版安裝的檔案

## [0.1.11] - 2026-11-30

### 新增

- macOS（Apple Silicon）正式支援：選單列 template 圖示（以空心／半實／實心表示用量等級）、隨系統外觀切換的多外觀 Dock 圖示、Liquid Glass 選單列面板並跟隨深淺色模式，release 同步提供 `.dmg`
- 額度 overlay 與活動快照：overlay 顯示處理中 session 狀態燈（合併 hook 事件與 herdr 偵測），overlay 與 widget 共用 activity-snapshot.json；macOS 上 overlay 可顯示於其他 App 的全螢幕 Space
- Token 用量分析重構：新增事件帳本索引、趨勢圖表、工作階段明細，以及全域消耗分析工作區與模型價格管理
- 同步 OpenAI 官方模型價格，可更新既有用量估算並支援 Fast 模式別名費用
- Codex 重置券：到期彙總、每日提醒與到期前自動使用，並指定最早到期的可用券；新增手動重置額度消耗指令與二次確認
- Quota 快照保留並顯示 Claude、Copilot 與 Codex 方案資訊
- Plans & Specs Explorer 新增來源分層（Sisyphus／OpenSpec），三種檢視模式皆可獨立展開收折；OpenSpec change 顯示 proposal／design／tasks 以外的 md 檔
- 檢視器與側邊欄專案列表改用自訂右鍵選單（複製、全選、複製路徑、以預設程式開啟、釘選、開啟專案目錄等）
- Agents 支援子專案技能探索與手動刷新快取
- MCP 新增 server 時可選擇目標平台，支援 OpenCode v1／v2、JSONC 與 Copilot 專案設定路徑
- Herdr 狀態列 mod 與安裝腳本，於 Herdr 狀態列顯示 SessionHub 額度、agent 數量與待介入提示
- 相容 OpenCode 2.0 plugin 格式與事件

### 調整

- OpenSpec、AGENTS.md 與 Skills 改為分層載入：優先呈現根目錄資料，再於背景補齊子目錄與全域資料
- 工作階段統計與工具可用性檢查移至背景執行，用量 API 與更新流程加入逾時處理，避免阻塞 IPC
- 改善跨 CLI 介入通知與工作狀態同步
- provider bridge 檔定期清理，只保留近 3 天記錄
- OpenCode OpenAI 憑證改為優先從 opencode.db 讀取，macOS 上 Claude 憑證改從 Keychain 讀取
- 統一 Explorer 三種模式的字體層級、內距與 hover 樣式

### 修正

- 恢復 session 清單重新整理，並同步 OpenCode session 改名
- 修正 session 快取殘留、冷啟動快取專案路徑與名稱錯誤，以及掃描逾時時無限等待的問題
- 修正個別專案 OpenSpec 持續載入、Plan 掃描阻塞與目錄連結循環問題
- 修正 quota overlay 右側內容被裁切，並移除外圍陰影
- 修正多個執行緒同時處理 bridge 事件造成燈號倒退
- 修正系統匣面板提示被裁切，並將動態額度視窗標籤依語系本地化
- 修正 MCP 設定檔開啟與 opencode.json 含註解時的解析問題；編輯或改名已停用的 Codex／OpenCode server 時保留停用旗標
- 修正 provider 更新提醒的誤判
- 修正 ContentViewer 渲染 OpenSpec tasks.md 時重複出現核取方塊

### 相依套件

- tauri 2.11.5 → 2.12.7；tauri-plugin-dialog 2.7.3 → 2.8.4、tauri-plugin-notification 2.4.0 → 2.8.1、tauri-plugin-opener 2.5.5 → 2.7.3、tauri-plugin-single-instance 2.4.4 → 2.5.5、tauri-plugin-autostart 2.5.1 → 2.7.0、tauri-plugin-window-state 2.4.1 → 2.5.0
- rusqlite 0.40.2 → 0.43.0、notify 8.2.0 → 9.0.0、ureq 3.4.0 → 3.5.2、sha2 0.10.9 → 0.11.1
- @tauri-apps/api 2.11.1 → 2.12.2 等前端 Tauri 套件；新增 recharts
- happy-dom 升級至 21.0.4，修補安全性漏洞（GHSA-834v-8h66-3h79）

## [0.1.10] - 2026-09-09

### 新增

- AGENTS.md、技能與指令顯示字元數與 Token 估算：後端新增 token_estimator 模組，支援中英混雜內容（CJK 1 字約 1 token、英文約 4 字 1 token），樹狀檢視、列表檢視與內容預覽皆呈現
- MCP HTTP server 連線測試功能，並強化 MCP server 編輯器：Header 逐列編輯與顯示/隱藏值切換、複製設定到其他工具、自訂 JSON 自動解析
- 側邊欄專案選擇器，可從未加入導覽的專案直接開啟或釘選；側邊欄支援拖曳重排，釘選區與開啟區各自排序並可將開啟項目拖曳至釘選區
- 系統匣配額面板顯示重置的確切日期時間，並加入 15 秒輪詢與即時重抓

### 調整

- 設定頁改以 provider 根目錄可用性整合各項操作，不可用時一併停用整合、quota 與安裝/移除動作；低頻選項收進「進階設定」收折區
- 新增共用的 provider 顯示順序，統一套用於整合、quota、MCP 與 Agents 等介面
- 系統匣圖示改為雙擊開啟主視窗、單擊切換 mini panel
- CLI 專屬資源（skills/commands）僅在全域範圍顯示，專案範圍自動過濾
- 主視窗最小寬度由 1280 調整為 1067，並修正工作區與狀態列的彈性佈局溢位
- 建立共用 Modal 容器元件，統一遮罩與 dialog 語意，遷移 EditDialog、Skills 預覽並新增 TagEditDialog
- 看板欄寬限制最小值，雙擊分隔線可重置為平均寬度，拖曳時維持總寬度

### 修正

- 釘選改以工作目錄作為專案身分，切換 git 分支後不再失效；同時去除重複項目並遷移舊格式設定
- 修正 session 中繼資料儲存後的快取不同步與增量掃描覆蓋問題
- MCP 連線測試改為驗證 JSON-RPC 回應，不再僅依 HTTP 狀態碼判定成功，避免誤填一般網頁端點時顯示連線正常
- dev build 不再註冊開機自動啟動，避免與正式版同時登記且手動移除後被寫回
- 修正 herdr 啟動模式下 tab 建立後看不到畫面的問題，並在 server 未執行時自動啟動並等待就緒
- Windows 下 CLI 程序啟動加入 CREATE_NO_WINDOW 旗標，避免主控台視窗閃爍
- Agents 載入狀態改用 isFetching，避免快取命中時仍顯示載入中

### 相依套件

- tauri-plugin-dialog 2.7.2 → 2.7.3、tauri-plugin-notification 2.3.3 → 2.4.0、tauri-plugin-opener 2.5.4 → 2.5.5、tauri-plugin-single-instance 2.4.3 → 2.4.4
- @tauri-apps/plugin-dialog 2.7.2 → 2.7.3

## [0.1.9] - 2026-08-19

### 新增

- herdr 終端啟動器：設定可選擇以系統 shell 或 herdr tab 開啟終端機，session 與工具終端改由統一的 launch_terminal 啟動並記錄 tab 對應，聚焦時自動切換至對應的 herdr tab
- Quota Overlay 新增 topmost 看門執行緒，定期重申視窗 Z-order，避免被其他視窗覆蓋

### 調整

- 設定頁顯示各工具目錄的偵測狀態與 herdr 可用性，終端機相關文字改為 i18n 翻譯

## [0.1.8] - 2026-07-17

### 調整

- 重製 Session 統計面板：以摘要列、模型明細與工具呼叫三區呈現；模型明細顯示輸入／輸出 Token 與可用成本，多模型提供合計列，工具呼叫預設顯示前五項並可展開
- Analytics 分頁移至 Agents 後方，控制列改為水平排列，快速日期範圍擴充為近一週、本週、近一個月與本月，並改善趨勢圖與圖例按鈕互動
- 側欄收折改為共用 DOM 與平滑過渡，修正收折過程中的圖示漂移、即時狀態綠點消失、釘選項目與已開啟項目的對齊問題
- 更新按鈕、下拉選單與 checkbox 的 hover／active 回饋，並改善 provider 標籤與 quota overlay 的視覺呈現

## [0.1.7] - 2026-07-16

### 調整

- 側欄收折展開改為平滑過渡動畫，收折按鈕改為固定位置（不再隨展開/收折移動），收折狀態下 icon 對齊一致，並修正收折後導覽區塊跑版、重新整理／版本號位置錯亂與版本號被截斷的問題
- Session 卡片與各處 provider 標籤的圖示改為可辨識的縮寫樣式，修正原本近乎空白的顯示問題
- 設定頁 quota 監控卡片的「立即刷新」改為圖示按鈕，與 Dashboard、系統匣面板一致
- 按鈕、下拉選單、checkbox 全面補上 hover／active 過渡動畫；primary、danger 按鈕的 hover 改為同色系加深，避免白字在淺色底上不易辨識
- 桌面 Quota Overlay 預設改為精簡版型（圓環一列）、預設不透明度調降為 30%，且首次啟用時預設定位於主螢幕右下角

## [0.1.6] - 2026-07-12

首個公開發布版本。SessionHub 是一個 Windows 桌面應用程式，統一管理多家 AI coding 工具的 sessions、用量配額與 hook 整合。

### 新增

- 多 provider session 管理：支援 GitHub Copilot CLI、OpenCode、Codex、Claude Code、Antigravity (Google Gemini) 五種 provider 的 session 掃描、搜尋、標籤、封存與刪除
- 用量配額監控（quota）：底部狀態列 SVG 圓環即時顯示、Dashboard 依模型群組（Gemini / Claude & GPT）分組顯示、系統匣 quota widget
- Hook 整合管理：一鍵安裝／偵測／解除安裝各 provider 的 SessionHub 事件橋接 hook，驅動即時狀態更新
- MCP 設定管理介面：GUI 檢視與編輯多平台 MCP server 設定
- Agents 設定管理：AGENTS.md / CLAUDE.md 雙檔源狀態徽章、Skills 與 Commands 瀏覽、設定搜尋
- Plans & Specs 瀏覽：檢視專案內 OpenSpec 變更（含 archive）與規格節點
- Session 統計分析：token 用量、工具呼叫、互動次數等圖表（SQLite 快取）
- 通知：agent 等待介入通知、session 結束通知
- 多語系介面（繁體中文／English）
- Minimal UI 設計系統：統一 design token、玻璃浮層、Linear 式分頁、自訂 scrollbar、`prefers-reduced-motion` 支援

[Unreleased]: https://github.com/chingleel17/SessionHub/compare/v0.1.11...HEAD
[0.1.11]: https://github.com/chingleel17/SessionHub/compare/v0.1.10...v0.1.11
[0.1.10]: https://github.com/chingleel17/SessionHub/compare/v0.1.9...v0.1.10
[0.1.9]: https://github.com/chingleel17/SessionHub/compare/v0.1.8...v0.1.9
[0.1.8]: https://github.com/chingleel17/SessionHub/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/chingleel17/SessionHub/releases/tag/v0.1.7
[0.1.6]: https://github.com/chingleel17/SessionHub/releases/tag/v0.1.6
