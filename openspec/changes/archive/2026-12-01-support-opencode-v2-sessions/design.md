# Design

## Context

Windows 隔離測試以 OpenCode 2.3.2 實際建立對話，確認 `opencode --session <id>` 可重新開啟對話；herdr-core 0.1.22 收到 `idle → working → idle`。同一個 `opencode.db` 內有 `session_v2`、`session_message`、`session_part`，沒有 V1 的 `session`、`message`、`part`；現行查詢無法讀取，亦無舊 JSON 備援。測試對話有持久化訊息，但 `session_part` 為空，不能以該表有資料作為判斷對話是否為空的依據。

參考：[2.3.2 發行版](https://github.com/anomalyco/opencode/releases/tag/v2.3.2)、[V2 Session 契約](https://github.com/anomalyco/opencode/blob/v2.3.2/specs/v2/session.md)、[官方 API](https://opencode.ai/docs/api)、[遷移指南](https://opencode.ai/docs/migrate-v1/)。實際資料庫與固定版本測試優先於最新版文件。

## Goals / Non-Goals

**Goals:** 共用現有 provider 分派、掃描結果、使用量與快取流程；維持離線可用；把 V2 欄位解讀集中在儲存讀取層。

**Non-Goals:** 遷移或寫入 OpenCode 資料庫、啟動或管理 OpenCode 服務、實作寫入 API、支援遠端來源、承諾所有未來 2.x 結構相容。

## Decisions

1. **以結構選擇讀取器。** 新增小型 V2 讀取模組，將已知必要資料表與欄位映射到既有 SessionHub 型別；保留 V1 SQLite 與 JSON 讀取器。辨識出完整 V2 時即以 V2 為準，不和同根目錄 V1 殘留資料混合。可辨識的 V2 結構不完整、讀取暫時失敗或 SQLite 結構未知且無可用舊 JSON 時，走現有來源錯誤與重試流程，不把快取覆寫成空清單。使用唯讀連線，支援 SQLite 正常 WAL 讀取，不用會略過 WAL 的 `immutable` 模式。相比只用官方 API，這保留 OpenCode 未執行時的讀取能力；API 留給未來需要觸發 OpenCode 正式事件的寫入操作。
2. **共用 V2 資料讀取與失效判斷。** 清單對應 `session_v2` 的 ID、目錄、標題、時間及封存欄位，利用 `project` 補足專案資訊。用實際 V2 版本產生含文字與工具呼叫的測試資料，並與 CLI 匯出比對，以確認 `session_message.data`、`session_part.data` 的角色與內容位置；不得只猜欄位。搜尋只取持久化的使用者／助理對話文字，不留逐字稿索引。統計與使用量共用正規化後的訊息資料；session 累積 token、訊息用量不可重複加總，無法歸屬的總量不得猜分到模型或日期。既有快取來源指紋納入根路徑、格式和資料庫世代；同時間戳與刪除以對帳處理，DB/WAL 異動沿用既有防抖。V2 橋接僅是刷新提示，不是清單的資料來源。
3. **續接前確認來源，來源寫入延後。** 一般終端與 Herdr 沿用既有 launcher，共用 `opencode --session <id>`。V2 的 `--session` 在找不到 ID 時可能建立新對話，因此 V2 啟動須確認有效 CLI／設定對應清單讀取的資料庫，且 ID 仍存在；無法確認時顯示可採取的修正提示。V2 封存、解除封存、刪除與批次清理均由後端防護；前端依能力隱藏或停用。比起直接寫 SQLite，這避免繞過 V2 的事件與投影，也保留 V1 既有操作。
4. **橋接獨立驗證。** 安裝檔存在不等於有收到執行期事件。以真正的安裝產物在隔離 Windows V2 profile 驗證事件，由事件驅動既有刷新與活動流程；先前單次載入逾時不視為已知根因。橋接中斷時個別診斷，清單和搜尋維持可用。

## Risks / Trade-offs

- SQLite 是上游內部實作，版本可能改表或改變訊息資料形狀 → 以固定版本產物驗收；未知結構明確提示，不套用相似但未驗證的解析器。
- OpenCode 持續寫入時，資料內容可能在不同次查詢間改變 → 單次相關讀取使用一致快照，遇忙碌保留上一次成功結果並可重試。
- 不同安裝或 profile 可能有相同 ID → 以來源辨識快取與續接；讀取來源設定不等於終端的有效來源。

## Migration Plan

1. 先以 V1 SQLite、舊 JSON 和乾淨 V2.3.2 fixture 驗證；再以合成 V1 歷史的副本獨立驗證官方版本的遷移行為。匯入或遷移的實際結果須記錄，不假定 V2 會自動接管 V1。
2. 首次切換來源或格式時重建 SessionHub 對應快取，保留標籤、備註及其他 provider 資料。OpenCode 原始資料和設定不由 SessionHub 修改。
3. 若需回退，將 SessionHub 指向原先保留的 V1 環境並重建對應快取；不得讓 V1 直接覆用未驗證的 V2 資料庫。
