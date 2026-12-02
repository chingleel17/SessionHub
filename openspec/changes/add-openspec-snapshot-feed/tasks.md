# Tasks

## 1. 前置確認

- [ ] 1.1 確認 `add-herdr-openspec-panel` 已封存，並以 `openspec list --json` 對照本 repo 各 change 驗證 `parse_task_progress` 計數規則；不一致時在 design.md D3 記錄調整方式

## 2. SessionHub 快照產生

- [ ] 2.1 實作專案挑選純函式（釘選 + 7 天內 session cwd → 向上找含 `openspec/` 的根目錄、去重、上限 20、排序），補 `cargo test` 覆蓋無 OpenSpec 排除、巢狀 cwd、上限與排序
- [ ] 2.2 實作摘要產生（只含 active changes、計數與 CLI 一致、artifact 存在旗標、正斜線 root）與快照序列化，補 `cargo test` 覆蓋封存排除、缺 design、計數對照 CLI 結果
- [ ] 2.3 實作監看、去抖、節流寫入與 30 秒心跳，重用原子寫入，於 `lib.rs` 啟停；專案集合變動才重建監看。補 `cargo test` 覆蓋原子寫入與節流，並在開發版確認勾選 tasks.md 後數秒內快照更新

## 3. Herdr 面板讀取快照

- [ ] 3.1 安裝器在 `openspec` 區塊 props 加入 `snapshotPath`，補 `cargo test` 確認產生的版面含正確路徑
- [ ] 3.2 面板純邏輯新增快照解析、過期判斷、最長前綴根目錄比對，補 `bun test` 覆蓋過期、未命中、巢狀、大小寫與斜線差異
- [ ] 3.3 面板接上快照讀取與監看、命中時不執行 CLI、未命中／過期／遠端退回 CLI、過期時保留列表切換來源、標頭來源標籤；以 `herdr-app check` 通過，並在隔離 Herdr 視窗驗證 SessionHub 開啟與關閉兩種情況

## 4. 整合驗證

- [ ] 4.1 執行 `bun run build`、`bun test`、`cd src-tauri && cargo test` 全部通過
- [ ] 4.2 在正式環境以 SessionHub 開啟狀態於多個專案間切換，確認面板顯示「SessionHub」來源且即時切換；關閉 SessionHub 超過 2 分鐘後確認改為「本機掃描」且仍正常顯示
