# OpenCode 2.3.2 V2 fixture

`opencode-2.3.2.sql` 是 Windows 官方 OpenCode 2.3.2 實際寫出的 `project`、`session_v2`、`session_message`、`session_part` 結構與資料。專案路徑已替換為 `__PROJECT_DIR__`，不含帳號、憑證或其他資料表。

內含四個對話：純文字（含推理內容）、成功的工具呼叫、建立時即封存、以 API 建立的空對話（`title` 為 NULL）。實測 2.3.2 不寫入 `session_part`，對話文字、工具與推理都在 `session_message.data`。

## 重建

需要 Python 3 與 OpenCode 2.3.2 Windows 執行檔（[v2.3.2 release](https://github.com/anomalyco/opencode/releases/tag/v2.3.2) 的 `opencode-windows-x64.zip`）。全部在 `<root>` 內以隔離的 HOME/XDG 目錄執行，不會讀寫使用者真實的 OpenCode 資料，provider 為本機 mock，不需要任何憑證。

```powershell
$root = "<空的暫存目錄>"
$env:FIXTURE_PROJECT = "$root\project"
Start-Process python -ArgumentList '-I', 'tools\mock_provider.py'   # 監聽 127.0.0.1:47653
.\tools\generate.ps1 -Root $root -Exe <opencode.exe 路徑>
python -I tools\export_fixture.py $root opencode-2.3.2.sql
```

`export_fixture.py` 會先將每個對話的 `opencode session export` 結果與資料庫逐筆比對，任何不一致或殘留本機路徑都會中止。

## 實機驗證（`#[ignore]` 測試）

`sessions::opencode_v2::tests` 內標記 ignore 的測試需在隔離環境變數下以 `cargo test --lib <名稱> -- --ignored` 執行：

- `real_opencode_2_3_2_probe_matches_isolated_source`：將 `XDG_*_HOME` 指向 `<root>`，並設定 `SESSIONHUB_OPENCODE_V2_EXE`、`SESSIONHUB_OPENCODE_V2_ROOT`（`<root>\XDG_DATA_HOME\opencode`）、`SESSIONHUB_OPENCODE_V2_SESSION`。
- `install_opencode_integration_into_isolated_profile`、`report_isolated_opencode_bridge_diagnostics`：`USERPROFILE` 與 `COPILOT_SESSION_MANAGER_APPDATA_OVERRIDE` 須指向名稱含 `sessionhub-isolated` 的目錄（另行保留 `CARGO_HOME`、`RUSTUP_HOME`）。之後以 `XDG_CONFIG_HOME=<USERPROFILE>\.config` 執行 2.3.2，整合即會載入。
- `isolated_v2_source_lists_expected_session_without_bridge`：移除整合後建立對話，設定 `SESSIONHUB_OPENCODE_V2_ROOT` 與 `SESSIONHUB_EXPECT_TITLE` 確認清單仍可刷新。

實測 2.3.2 的活動狀態以 `session.execution.started`／`session.execution.succeeded` 發送，不發送 `session.status`／`session.idle`。
