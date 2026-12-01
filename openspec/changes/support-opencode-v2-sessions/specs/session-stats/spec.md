## MODIFIED Requirements

### Requirement: OpenCode 最新 session 的統計來源需與新版 storage 相容

系統 SHALL 從 V1 與受支援 V2 的本機來源取得統計，並將可歸屬的資料納入既有用量彙整。

#### Scenario: 最新 session 可讀取基本統計
- **WHEN** V2 對話只存在於資料庫，且有持久化的訊息、工具或使用量資料
- **THEN** 系統 SHALL 正確呈現可取得的互動、工具與 token 統計，並以可驗證的時間與模型歸屬彙整用量，不重複計入對話累計與單則訊息用量
- **AND** 缺少片段資料 SHALL NOT 導致有訊息的對話被視為空；缺少歸屬的資料 SHALL NOT 被猜測成特定模型或日期的用量

#### Scenario: 單一 session stats 失敗不影響列表
- **WHEN** 某個 OpenCode session 的統計來源無法讀取或解析
- **THEN** 系統 SHALL 保留該 session 在清單中，且不得把讀取失敗覆寫成已確認的零用量
