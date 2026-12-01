## ADDED Requirements

### Requirement: 搜尋 OpenCode V2 對話文字

系統 SHALL 從 V2 的本機持久化對話資料搜尋使用者與助理的對話文字，並沿用既有的逐字稿不落地規則。

#### Scenario: V2 對話沒有舊 JSON 或獨立片段
- **WHEN** 搜尋詞只存在於 V2 持久化的使用者或助理訊息內，且沒有舊 JSON 或獨立訊息片段
- **THEN** 系統 SHALL 回傳該 session ID

#### Scenario: 搜尋詞只出現在非對話資料
- **WHEN** 搜尋詞只存在於工具輸入、工具輸出或內部推理資料
- **THEN** 系統 SHALL NOT 因此回傳該 session ID
