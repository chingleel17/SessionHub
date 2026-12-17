# SessionHub 元件與版面範式

實際可套用的寫法。主題值引用 [tokens.md](tokens.md) 的語意變數。

## 目錄
- [去卡片容器](#去卡片容器)
- [Row / List（去卡片列表）](#row--list去卡片列表)
- [Tab（Linear 式）](#tablinear-式)
- [Button 三階層](#button-三階層)
- [收折分區 + 標題行整合](#收折分區--標題行整合)
- [Modal / 浮層（glass）](#modal--浮層glass)
- [長內容 Modal（滾動不溢出圓角）](#長內容-modal滾動不溢出圓角)
- [Scrollbar](#scrollbar)
- [C2 首頁與工作樹](#c2-首頁與工作樹)
- [Windows WebView2 驗收](#windows-webview2-驗收)

## 去卡片容器

一般清單、表單與分組用透明容器，靠留白及 hairline 分界。C2 首頁只有統計摘要及看板專案群組可加淡色表面；欄位及 Session 列保持平面。

專案頁的 Session 使用輕量卡片：面板底色、細框、卡片圓角、無陰影，滑鼠移入或內部聚焦時強調邊框。側欄工作樹預設收合，子列內縮並用 L 型線連接，右側箭頭在移入、鍵盤聚焦或展開時顯示。

```css
/* Before（卡片）：border + radius + shadow + 背景色塊 */
.some-panel {
  border: 1px solid var(--color-border-subtle);
  border-radius: 22px;
  background: rgba(255, 255, 255, 0.9);
  box-shadow: 0 18px 40px rgba(18, 30, 56, 0.06);
}

/* After（去卡片）：透明，需要分界時只留一條 hairline */
.some-panel {
  border: none;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
```

若原本靠 `[data-theme="dark"]` 覆寫深色底色，去卡片後**一併刪掉該覆寫**（透明不需要深色覆寫）。

## Row / List（去卡片列表）

不要每列一張卡。改 row + hover + hairline：

```css
.xxx-list {
  display: flex;
  flex-direction: column;
  border: none;
  border-top: 1px solid var(--color-border-subtle);
  border-radius: 0;
  background: transparent;
}
.xxx-list-item {
  padding: 10px 14px;
  border: none;
  border-bottom: 1px solid var(--color-border-subtle);
  background: transparent;
  transition: background var(--motion-fast) var(--motion-ease);
}
.xxx-list-item:hover {
  background: var(--color-action-primary-subtle-bg);
}
```

## Tab（Linear 式）

active = 底部 accent line；inactive = 無背景、次要文字色、hover 轉深。**不要**帶框/帶背景塊的 Bootstrap tab。

```css
.sub-tab-item {
  min-height: 36px;
  padding: 0 14px;
  border: none;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background: transparent;
  color: var(--color-text-secondary);
  transition:
    color var(--motion-fast) var(--motion-ease),
    border-color var(--motion-fast) var(--motion-ease);
}
.sub-tab-item:hover { color: var(--color-text-primary); }
.sub-tab-item--active {
  color: var(--color-text-primary);
  border-bottom-color: var(--color-action-primary);
}
```

搜尋框等與 tab 同列的控制項，高度對齊 tab（`height: 36px`），並覆寫全域 `input { min-height: 42px }`：

```css
.xxx-search-field { height: 36px; padding: 0 12px; border-radius: var(--radius-button); }
.xxx-search-field input { min-height: 0; height: 100%; padding: 0; border: none; background: transparent; }
```

## Button 三階層

```css
/* Primary：filled 藍，無框 */
.primary-button {
  height: 40px; padding: 0 18px;
  border: 1px solid transparent;
  border-radius: var(--radius-button);
  background: var(--color-selection-bg);
  color: var(--color-action-primary-text);
}
/* Secondary：ghost，透明底 hover 淡背景 */
.ghost-button {
  border: 1px solid var(--color-border-subtle);
  background: var(--color-surface-panel);
  color: var(--color-text-primary);
  border-radius: var(--radius-button);
}
/* Tertiary：純文字 */
.inline-link { border: 0; background: transparent; color: var(--color-action-primary); }
```

盡量減少 outlined button。icon-only 用 `.icon-button`（見 App.css）。

## 收折分區 + 標題行整合

`CollapsibleSection`（`src/components/CollapsibleSection.tsx`）支援 `titleMeta`（標題旁小字）與 `actions`（標題列操作按鈕）：

```tsx
<CollapsibleSection
  title={`${label} (${count})`}
  expanded={expanded}
  onToggle={toggle}
  titleMeta={configPath}          // 標題右側小字（可截斷）
  actions={<HeaderActions … />}   // 標題列最右操作按鈕（不參與收折點擊）
>
  {body}
</CollapsibleSection>
```

**單一 scope（無收折）情境**：不要退回卡片工具列，改內容頂部一列內嵌操作列：

```tsx
<div className="xxx-inline-header">
  {path ? <span className="xxx-inline-header-path">{path}</span> : null}
  <HeaderActions … />
</div>
```

```css
.xxx-inline-header { display: flex; align-items: center; gap: 12px; padding: 2px 2px 6px; }
.xxx-inline-header-path {
  flex: 1; min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--color-text-secondary); font-size: 12px;
}
```

收折標題行的主操作（如「新增」）在收折狀態被點時，先展開再執行（用一個遞增 signal 傳給內容元件觸發）。

**縮排**：收折標題與展開內容左緣要對齊——`.collapsible-section-body` 左右 padding 歸零、header 貼齊左緣。

## Modal / 浮層（glass）

modal / dropdown / popover / context menu：

```css
.dialog-card {
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-modal);        /* dropdown 用 --radius-input */
  background: var(--color-surface-panel);
  box-shadow: var(--shadow-float);
}

.sidebar { background: var(--color-navigation-sidebar); }

@supports (backdrop-filter: blur(1px)) {
  @media (prefers-reduced-transparency: no-preference) {
    .dialog-card:not(.dialog-card--solid) {
      background: var(--glass-bg);
      backdrop-filter: blur(var(--glass-blur));
    }
    .sidebar {
      background: var(--color-navigation-sidebar-glass);
      backdrop-filter: blur(var(--navigation-blur));
    }
  }
}
```

## 長內容 Modal（滾動不溢出圓角）

若 modal 內含可捲動的長內容（如檔案預覽），別讓 modal 本身 `overflow-y:auto`——scrollbar 會溢出圓角外緣。改成固定高度 + 內容區內部滾動，並在 header 放關閉鈕：

```css
.preview-modal {
  height: min(88vh, 880px);
  display: flex;
  flex-direction: column;
  overflow: hidden;           /* modal 不滾動 */
}
.preview-modal .modal-header { flex-shrink: 0; border-radius: var(--radius-modal) var(--radius-modal) 0 0; }
.preview-modal .modal-body { flex: 1; min-height: 0; overflow-y: auto; }  /* 只有這裡滾動 */
```

header 右側務必有關閉（×）按鈕，hover 可轉 `--color-status-error` 示意。

## Scrollbar

全站已有樣式（`src/App.css` 底部），新捲動區自動繼承。若需在特定容器強化，仍用 token：

```css
*::-webkit-scrollbar { width: 10px; height: 10px; }
*::-webkit-scrollbar-thumb {
  background: var(--color-scrollbar-thumb);
  border-radius: 999px;
  border: 3px solid transparent;
  background-clip: padding-box;
}
*::-webkit-scrollbar-thumb:hover { background: var(--color-scrollbar-thumb-hover); background-clip: padding-box; }
```

不要把捲軸覆寫回系統預設的粗灰條。

## C2 首頁與工作樹

控制器 DOM 順序是「看板、清單、本週、本月」。以兩個同寬 `role="group"` 容器包住原生按鈕，使用 `aria-pressed` 同步藍底白字與可存取狀態：

```tsx
<div className="dashboard-segment-group" role="group" aria-label={t("dashboard.viewMode.label")}>
  <button type="button" aria-pressed={viewMode === "kanban"} onClick={() => onViewModeChange("kanban")}>
    {t("dashboard.viewMode.kanban")}
  </button>
  <button type="button" aria-pressed={viewMode === "list"} onClick={() => onViewModeChange("list")}>
    {t("dashboard.viewMode.list")}
  </button>
</div>
```

週期組使用自己的標籤與 callback。兩組都用 `repeat(2, minmax(0, 1fr))` 對齊中線；維持 Tab、Enter、Space 的原生操作。統計與控制器放在可換行的同一區域，統計無法與控制器並排時，整組控制器先排在上方靠右。分析面板留在切換視圖的條件區塊外。

父列依正規化後的主工作樹／專案路徑選擇字母色票，子列展開時不加字母圖示。父列或一般專案有分支時，名稱佔文字區至多 80%，分支保留 5.5–10.5ch，兩段分別使用省略號；保留完整提示文字與鍵盤焦點。

## Windows WebView2 驗收

1. 在 Windows WebView2 擷取同等寬高比例的淺色首頁，與 C2 對照側欄、標題、統計、控制器、看板與狀態列的層級；再看深色，確認沒有淺色殘留、文字清楚。
2. 用繁中和英文各測寬窄版及放大文字；確認兩排等寬與中線對齊，窄版整組移到統計上方、統計自行換行，文字和操作不被裁切。
3. 關閉模糊或模擬減少透明效果，確認側欄、標題列與浮層使用不透明替代色；啟用減少動態效果，確認焦點指示仍清楚。
4. 用 Tab、Shift+Tab、Enter、Space 操作導覽、首頁兩排控制器、專案分頁、代理人、設定與對話框；切換視圖保留週期與分析面板，切換週期保留視圖。檢查停用狀態不可觸發及浮層捲動。
5. 將側欄設為 200px、280px 與較寬尺寸，確認專案名稱與分支各自截斷、收折有記憶、工作樹整組可釘選和拖曳排序，各工作樹頁籤可獨立開關。
