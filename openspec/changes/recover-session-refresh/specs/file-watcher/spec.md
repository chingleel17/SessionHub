## ADDED Requirements

### Requirement: OpenCode 改名自動同步
在 OpenCode 來源可正常讀取時，SessionHub SHALL 在改名事件處理完成後，於同一筆 session 顯示來源最後儲存的標題，不需傳送新訊息或手動重新整理。

#### Scenario: 先開 SessionHub 再開 OpenCode
- **GIVEN** SessionHub 開始監看時 WAL 尚不存在，或舊 WAL 已被移除
- **WHEN** OpenCode 建立 WAL 並提交既有 session 的標題變更
- **THEN** 清單自動更新該筆標題，不新增重複項目

#### Scenario: 連續改名
- **WHEN** 同一筆 session 從 A 改為 B 又立即改為 C，之後沒有其他活動
- **THEN** 事件處理完成後顯示 C，後續重新整理仍顯示 C
