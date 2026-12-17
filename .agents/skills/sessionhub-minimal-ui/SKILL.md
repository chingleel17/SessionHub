---
name: sessionhub-minimal-ui
description: SessionHub 的 C2 Minimal UI 設計系統。新增或修改 SessionHub 前端頁面、元件、對話框、主題 CSS 或版面時使用。涵蓋深淺主題、側欄與工作樹、首頁統計與分段控制器、跨頁的分頁／清單／表單／浮層，以及 Windows WebView2 驗收。
---

# SessionHub Minimal UI 設計系統

以經核准的 [C2 首頁原圖](../../../openspec/changes/adopt-c2-visual-design/c2.png) 為淺色視覺基準，深色與其他頁面沿用相同層級。對照導覽、摘要、內容、操作的相對位置與密度；圖片中的示意資料和 macOS 視窗按鈕不屬於產品需求，保留 Windows 原生視窗與既有操作。

核心優先序（衝突時據此取捨）：

> **高級感 > 華麗感 · 舒適度 > 視覺衝擊 · 長時間使用體驗 > 設計展示效果**

當你為 SessionHub 寫任何 UI，先問自己：這看起來像「一整塊安靜的畫布」，還是「一堆卡片和框線」？答案應該是前者。

## 設計哲學（先理解，再套用）

1. **靠留白、字級、背景色差建立層級——不是靠邊框和卡片。** 傳統後台每個區塊都框起來，資訊被切碎、視覺疲勞。這裡反過來：預設無框，只有真正需要聚焦或浮起來的東西才有邊界。
2. **冷灰中性是基調，藍是點綴。** 整個畫布是極淡的冷灰漸層光暈（Linear/Vercel 調），品牌藍 `#2563EB` 只出現在互動與強調元件（primary 按鈕、active tab 底線、hover）。文字也去藍味，用冷灰。
3. **區分導覽材質與浮層。** 側欄與應用程式內的標題列以低飽和、較輕的毛玻璃分隔工作畫布；浮層可用較強的毛玻璃。先提供同主題的不透明替代色，僅在支援模糊且使用者未要求減少透明效果時啟用。卡片及整頁背景維持不透明。
4. **動效克制。** 150–250ms `ease-out`，用於 hover / tab 切換 / 展開 / modal。不彈跳、不華麗轉場，且尊重 `prefers-reduced-motion`。

## 硬性規範（這些是已定案的，照做以維持一致）

這些值都已定義為 CSS 變數，**永遠用變數，不要寫死顏色或數值**。完整 token 表見 `references/tokens.md`。

- **圓角統一系統**：Button `--radius-button`(10px) · Input `--radius-input`(12px) · Card `--radius-card`(16px) · Modal `--radius-modal`(20px)。不要出現 4/8/24px 混用。
- **邊框**：預設 `border: none`；需要分界時 `1px solid var(--color-border-subtle)`（極淡）。禁止粗框、高對比分隔線。
- **陰影**：一般表面 `var(--shadow-panel)`（`0 2px 12px rgba(0,0,0,0.06)`），浮層 `var(--shadow-float)`。禁止 `0 18px 40px` 這類重陰影。
- **背景**：app-shell 用 `var(--gradient-app)`（冷灰漸層畫布）。面板/浮層 header 可用 `var(--gradient-panel-header)`。避免高飽和裝飾漸層。
- **文字**：冷灰中性 token（`--color-text-primary` / `--color-text-secondary`），不要用帶藍味的舊色。
- **scrollbar**：全站已有自訂樣式（細、冷灰半透明、圓角）。新捲動區自動繼承，不要覆寫成系統預設。

## 去卡片原則（本設計系統最容易做錯的地方）

重構既有頁面時，最常見的錯誤是「保留一堆卡片、只改圓角數值」——這不是 minimal，使用者會立刻看出來。真正的去卡片：

- **容器**（清單、表格、分組、內容區、側欄）：移除 `border` + `border-radius` + `box-shadow` + 背景色塊，改**透明 + 留白 + 極淡 hairline**。
- **列/項目**（session、skill、command、server）：不要每個框起來。改 **row + hover 柔和背景切換**（`var(--color-action-primary-subtle-bg)` 或極淡白/黑），列間用 `border-bottom` hairline 或純靠 hover 區分。對標 GitHub / Linear Issues。
- **分組**（如「專案」「全域」）：不用卡片包，改**標題 + hairline 分界 + 內容**。
- **C2 例外**：首頁統計摘要與看板專案群組可保留輕量表面。統計卡以低彩度區分指標，數字優先於標籤；看板欄用留白分隔，Session 列維持平面。Modal、Dropdown、Floating Panel、Context Menu 可保留獨立邊界。

**深色主題陷阱**：去卡片時最常見的 bug 是硬編碼淺色（`rgba(255,255,255,0.x)`、淺色漸層）在深色下露出白底。**一律用主題 token**，並在深色下實測。若某元件靠 `[data-theme="dark"]` 覆寫才不露白，優先改成 light 基底就用 token（讓深色自動吃 dark token），而非兩邊各維護一份。

## 收折分區的標題行整合（SessionHub 特有範式）

SessionHub 的分區（Agents / MCP 的「專案」「全域」）採一個特定範式，套用其他分區時照此：

- **操作按鈕 + 路徑 meta 放在收折標題行**，不要另設獨立的「標題 + 說明 + 操作」工具列行（那會多一層視覺噪音）。
- 用 `CollapsibleSection` 的 `titleMeta`（標題旁小字，如設定檔路徑，可截斷）與 `actions`（標題列最右操作按鈕）插槽。`actions` 不參與收折點擊。
- **單一 scope（無分組）情境**：改成內容頂部一列內嵌操作列（路徑靠左小字、按鈕靠右），不要退回卡片式工具列。
- 收折時點「新增」類主操作應**自動展開**再執行。

## 套用流程（新頁面或重構既有頁面）

1. **讀 [tokens.md](references/tokens.md)**：使用語意變數，確認淺色與深色都定義。頁標題、分區標題、次要文字及內容留白沿用共用層級。
2. **讀 [patterns.md](references/patterns.md)**：依用途套用一般平面列表、首頁摘要／看板、側欄、分頁或浮層範式。
3. **驗證互動與版面**：檢查懸停、鍵盤焦點、選取、停用是否可區分。依參考文件在 Windows WebView2 驗證深淺色、中英文、寬窄版、文字放大、減少動態與不透明替代色。

## 首頁與側欄

- **首頁**：寬版統計在左；右側上排「看板／清單」、下排「本週／本月」，兩排等寬等高，每段各佔一半。空間不足時整組置於統計上方靠右。兩排各有可存取名稱與選取狀態，視圖變更保留週期及分析面板資料，週期變更保留視圖。
- **側欄**：父專案依正規化路徑選擇柔和彩色字母圖示；排序、重啟、切換分支時保持穩定。展開側欄時，子列只顯示縮排、較小且較淡的分支名稱；收起時保留圖示導覽。選取列用藍底與高對比文字，保留整組釘選、排序、收折與調寬。

## 元件範式速查

詳細寫法（含 code）見 `references/patterns.md`。速記：

- **Tab**：Linear 式。active = 底部 `2px var(--color-action-primary)` 底線；inactive = 無背景、`--color-text-secondary`、hover 轉深。不要 Bootstrap 式帶框 tab。
- **Button**：Primary（filled 藍、`--radius-button`、無框）· Secondary（ghost，透明底 hover 淡背景）· Tertiary（純文字）。減少 outlined button。
- **List**：row + hover，不要卡片堆疊。
- **Modal / Dropdown / Popover**：`var(--glass-bg)` + `backdrop-filter: blur(var(--glass-blur))` + `var(--shadow-float)` + 對應圓角。內容較長時 modal 用 `flex column` + `overflow:hidden`，讓內容區內部滾動（scrollbar 才不會溢出圓角）。header 要有關閉鈕。

## 參考檔案

- [tokens.md](references/tokens.md) — 主題變數、導覽材質、統計與字母色票。
- [patterns.md](references/patterns.md) — 元件範式、C2 版面、分段控制器與雙主題驗收範例。
