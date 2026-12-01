# 驗證紀錄（Windows，2026-11-30）

環境：Windows 11，OpenCode 2.3.2（官方 `opencode-windows-x64.zip`）與 1.19.6，皆以隔離的 HOME／XDG 目錄及本機 mock provider 執行，未讀寫使用者實際的 OpenCode 資料。

## V2 資料格式（任務 1.1）

- 對話文字、工具呼叫與推理內容都在 `session_message.data`；2.3.2 不寫入 `session_part`。
- `session_v2` 的 token 累計等於各則助理訊息之和，統計只取單則訊息。
- 以 API 建立的空對話 `title` 為 NULL。
- 1.19.6 的 V1 資料庫也有 `session_message` 表，因此以 `session_v2` 是否存在判定格式。

## 續接（任務 3.1）

| 情境 | 結果 |
|------|------|
| `--session <既有 ID>` | 續接原對話，session 數不變 |
| `--session <不存在的 ID>` | 以該 ID 建立新對話 |

因此 V2 續接前必須確認 ID 存在，且 `opencode --version` 為 2.x、`opencode debug paths` 的 `db` 與 SessionHub 設定的資料庫相同。1.19.6 的 `debug paths` 沒有 `db` 行。

限制：探測是在 SessionHub 本身的環境下執行。若 Herdr pane 或終端設定檔另外改了 `XDG_*` 或 PATH，就無法確認，這種情況需要手動驗證。

## 橋接（任務 3.3）

以 SessionHub 安裝流程把整合寫入隔離 profile 後，2.3.2 會載入整合。實際收到的紀錄為 `session.created`、`session.updated`（改名），以及 `session.active`、`session.idle`，每筆都帶 session ID。

2.3.2 以 `session.execution.started`／`succeeded` 回報活動狀態，不發送 `session.status`／`session.idle`。因此整合新增了這兩個事件，版本調升為 8。

移除整合後不再產生橋接紀錄，經由 DB／WAL 刷新的清單仍會出現新對話。

## V1 歷史遷移（任務 4.2）

將 1.19.6 產生的合成歷史複製後，交給 2.3.2 開啟：

- 2.3.2 首次開啟時會在原檔內直接遷移：新增 `session_v2`、`session_message`，舊的 `session`、`message`、`part` 表仍保留。
- 對話 ID 與工作目錄不變（例如 `ses_dd5473eb0ffe1qB3yq3XXPONNL`），`version` 記為 `1.19.6`；使用者、助理與推理內容都會轉入。
- 遷移後的對話可以用 `--session` 續接，不會另開新對話。SessionHub 會以 V2 讀取，清單、搜尋與統計都正常。
- 檔案大小：V1 原檔 278 KB，遷移後 DB 約 14 MB，WAL 約 14.8 MB。乾淨的 2.3.2 資料庫本身也約 14 MB，看起來以固定開銷為主；但大型歷史的耗時與增量並未量測。

遷移後同一個對話的 `session_dir` 會從 `storage/message/<id>` 改為 `storage/session_v2/<id>`。用量不會重複計算，理由如下：

- 遷移會保留訊息 ID（V1 的 5 筆訊息全數在 V2 中）；
- `usage_events` 以 `(provider, session_id, source_event_id)` 為主鍵，重新索引時依 provider 加 session 整批取代。

## 驗證範圍限制

- 3.3 是用由原始碼建置的 SessionHub 安裝函式寫入整合，沒有用 release 安裝檔（MSI／NSIS）驗證。
- 4.1 是後端層級的端對端測試（清單、搜尋、統計、刷新、續接檢查），沒有啟動 GUI 操作。
- 續接檢查無法驗證 Herdr pane 或終端設定檔自行修改的環境。

## 升級建議

功能面可以升級：歷史會保留且可續接，SessionHub 也支援。

但遷移無法回復，而且會直接改寫原檔。升級前應先完整備份 `opencode.db`、`-wal`、`-shm`，並預留時間與磁碟空間。

需要回退時，應改用備份的 V1 環境，不要讓 1.x 直接沿用已遷移的資料庫。
