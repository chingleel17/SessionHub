# 改善 Session 清單更新與復原

## Why
使用者回報 OpenCode 改名後清單仍顯示舊標題，且讀取失敗時常須重啟 SessionHub。現有重新整理按鈕會再次查詢，但不保證重新讀取來源。

## What Changes
- 使用者可在原畫面重新讀取清單；個別來源暫時失敗時，保留上次可用結果並指出失敗來源。
- OpenCode 改名後，清單應自動顯示最後儲存的名稱。其他工具的原生改名行為尚未驗證，不納入本次改名承諾。

## Capabilities
### New Capabilities
無。

### Modified Capabilities
- `session-loading-states`：增加部分失敗、首次失敗及手動復原的驗收情境。
- `file-watcher`：增加 OpenCode 單純改名與監看期間重新建立 WAL 的驗收情境。

## Impact
涉及 session 掃描、來源快取、檔案監看，以及清單的重新整理與錯誤顯示。毋須修改外部工具資料。
