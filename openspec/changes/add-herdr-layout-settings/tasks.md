# Tasks

## 1. 設定資料

- [ ] 1.1 確認 `add-herdr-openspec-panel` 已封存，並以封存後的 `herdr-integration-installer` 主規格比對本設計，有衝突時先更新 design.md
- [ ] 1.2 新增 `HerdrLayoutOptions`（`#[serde(default)]`、預設值、`validate()` 範圍檢查）並掛到 `AppSettings.herdrLayout`，`src/types/index.ts` 同步；補 `cargo test` 覆蓋舊設定檔缺欄位載入為預設、各欄位超出範圍被拒、預設值等於內嵌範本數值

## 2. 版面產生

- [ ] 2.1 `build_layout` 接收選項，實作 OpenSpec／狀態列開關與數值寫入（以節點 ID 定位，找不到即報錯），`integration_state` 改用目前選項比對；補 `cargo test` 覆蓋預設選項輸出與現行相同、關閉 OpenSpec、關閉狀態列、尺寸寫入、範本其他內容不變、ID 缺失不寫檔、選項改變後狀態為需更新
- [ ] 2.2 新增 `apply_herdr_layout_options` command（委派 `_internal`，只重寫版面檔，未安裝時不寫入），並在 `invoke_handler!` 登記；補 `cargo test` 覆蓋已安裝重寫、未安裝不寫、失敗回傳原因

## 3. 狀態列額度開關

- [ ] 3.1 `sessionhub-status` 讀 `props().showQuota`，false 時不渲染額度且不啟動快照讀取，未提供視為 true；純判斷補 `bun test`，並以 `herdr-app check` 檢查 mod 通過

## 4. 設定 UI

- [ ] 4.1 SettingsView「Herdr 整合」加入可折疊「版面選項」區塊（開關、數值輸入與範圍提示、比例、恢復預設、狀態列關閉時額度停用、未偵測到 Herdr 時停用），文字加入 `src/locales/` 兩語系；補前端元件測試並 `bun test` 通過
- [ ] 4.2 App.tsx 儲存設定成功後，整合為已安裝／需更新時呼叫 `apply_herdr_layout_options`，失敗以 toast 顯示並重新查詢整合狀態；補前端測試覆蓋成功、未安裝不呼叫、失敗提示

## 5. 整合驗證

- [ ] 5.1 執行 `bun run build`、`bun test`、`cd src-tauri && cargo test` 全部通過
- [ ] 5.2 在開發版 SessionHub 調整各選項並儲存，確認 Herdr 即時套用（OpenSpec 按鈕與面板消失／出現、額度隱藏、側邊欄寬度與間距變化），恢復預設後版面與範本一致且狀態為「已安裝」
