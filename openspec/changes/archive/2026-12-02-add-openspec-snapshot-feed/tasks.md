# Tasks

## 1. 前置確認

- [x] 1.1 以 `openspec list --json` 對照本 repo 各 change 驗證 `parse_task_progress` 計數規則；不一致時在 design.md D3 記錄調整方式

## 2. OpenSpec 面板依 space 記憶開關（不相依快照，可先做）

- [x] 2.1 在 `openspec.js` 新增依 space 記憶開關的純函式（輸入記錄、目前 space、面板 hidden、pending；輸出要執行的 show／hide 與新記錄），補 `bun test` 覆蓋：切到無記錄 space 為隱藏、切回已開啟 space 為顯示、在一個 space 關閉不影響其他 space、啟動時無記錄沿用目前狀態、pending 期間不誤記
- [x] 2.2 `main.js` 的 toggle 角色接上純函式與 mod `localStorage`，按鈕與面板關閉按鈕的開關都會被記錄；以 `herdr-app check` 通過，並在隔離 Herdr 視窗驗證 A 開 B 關、切換後各自維持、重新啟動後保留，且不影響內建 Files／Changes 面板的記憶

## 3. SessionHub 快照產生

- [x] 3.1 實作專案挑選純函式（釘選 + 7 天內 session cwd → 向上找含 `openspec/` 的根目錄、去重、上限 20、排序），補 `cargo test` 覆蓋無 OpenSpec 排除、巢狀 cwd、上限與排序
- [x] 3.2 實作摘要產生（只含 active changes、計數與 CLI 一致、artifact 存在旗標、正斜線 root）與快照序列化，補 `cargo test` 覆蓋封存排除、缺 design、計數對照 CLI 結果
- [x] 3.3 實作監看、去抖、節流寫入與 30 秒心跳，重用原子寫入，於 `lib.rs` 啟停；專案集合變動才重建監看。補 `cargo test` 覆蓋原子寫入與節流，並在開發版確認勾選 tasks.md 後數秒內快照更新

## 4. Herdr 面板讀取快照

- [x] 4.1 安裝器在 `openspec` 區塊 props 加入 `snapshotPath`，補 `cargo test` 確認產生的版面含正確路徑
- [x] 4.2 面板純邏輯新增快照解析（無效 JSON 與不支援版本視為無快照）、過期判斷與下次到期時間、最長前綴根目錄比對、由 root 與 change 名稱組出 directory，補 `bun test` 覆蓋過期、未命中、巢狀、大小寫與斜線差異、無效快照
- [x] 4.3 面板接上快照讀取與監看：面板隱藏時不讀不監看、命中時不執行 CLI、未命中／過期／無效／遠端退回 CLI、到期計時切換來源並保留列表、快照來源下勾選 task 後以寫入內容更新進度、手動重新整理重讀快照、標頭來源標籤；以 `herdr-app check` 通過，並在隔離 Herdr 視窗驗證 SessionHub 開啟與關閉兩種情況

## 5. 整合驗證

- [x] 5.1 執行 `bun run build`、`bun test`、`cd src-tauri && cargo test` 全部通過
- [x] 5.2 在正式環境以 SessionHub 開啟狀態於多個專案間切換，確認面板顯示「SessionHub」來源且即時切換；關閉 SessionHub 超過 2 分鐘後確認改為「本機掃描」且仍正常顯示
- [x] 5.3 在正式環境確認有 OpenSpec 的 space 開著面板、沒有 OpenSpec 的 space 關著，來回切換各自維持
