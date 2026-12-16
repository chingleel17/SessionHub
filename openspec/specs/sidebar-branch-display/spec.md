# sidebar-branch-display Specification

## Purpose
TBD - created by archiving change sidebar-branch-display-improvement. Update Purpose after archive.

## Requirements

### Requirement: Sidebar 項目顯示 repo 名稱與分支

側欄 SHALL 在父列與一般專案顯示專案名稱，子列文字只顯示分支名稱。

#### Scenario: 有分支資訊時顯示分支副標
- **WHEN** 顯示主工作目錄或單列專案
- **THEN** 有 branchLabel 時以次要樣式顯示 `repoName · branch` 的分支部分，否則只顯示專案名稱
- **AND** 在預設寬度或拖窄後，長專案名稱不得擠掉分支：名稱最多占文字區的 80%，分支保留 5.5ch 到 10.5ch，兩段可各自截斷；此限制不套用到只有分支文字的子列

#### Scenario: 無分支資訊時只顯示 repo 名稱
- **WHEN** 父列或一般專案沒有分支資訊
- **THEN** 只顯示專案名稱，不留分隔符號

#### Scenario: 子列提示
- **WHEN** 顯示連結工作樹
- **THEN** 顯示完整分支名稱（含斜線），不加專案或資料夾名稱；空間不足可截斷，滑鼠移入或鍵盤聚焦時提供完整分支及完整工作目錄路徑
- **AND** 無分支名稱時使用在地化的無分支標示

#### Scenario: 展開側欄時子列靠近樹線
- **WHEN** 側欄以完整寬度顯示連結工作樹
- **THEN** 子列只在樹線旁顯示分支文字，不顯示字母圖示或保留圖示佔位；父列保留專案圖示
- **AND** 父列箭頭與專案圖示可見間距約 6–8px，箭頭仍維持原有點擊範圍

#### Scenario: 父子列的文字層級
- **WHEN** 使用者在深色或淺色主題瀏覽工作樹群組
- **THEN** 父列名稱維持原字級，使用主文字色與較高字重；子列分支名稱小一級，使用一般字重與次要文字色
- **AND** 子列滑鼠移入或鍵盤聚焦時文字清晰，選取時保有明確高亮，不以降低整列透明度區分層級

#### Scenario: 折疊 Sidebar 時仍可辨識
- **WHEN** 側欄只顯示圖示
- **THEN** 圖示提示包含完整專案名稱及可用的分支資訊，仍可切換各可見工作目錄

### Requirement: ProjectView 標題區顯示分支副標題

ProjectView 的專案標題區 SHALL 在 repo 名稱旁顯示分支標籤（badge 或副標）。

#### Scenario: 標題區顯示 repo 名稱加分支

- **WHEN** 進入一個 `branchLabel` 為 `"main"` 的 ProjectGroup
- **THEN** ProjectView 標題 SHALL 顯示 repo 名稱為主標，分支名稱以 badge 或副標題形式顯示在旁邊

#### Scenario: 無分支時不顯示分支 badge

- **WHEN** ProjectGroup 的 `branchLabel` 為 `null`
- **THEN** ProjectView 標題區 SHALL 只顯示 repo 名稱，不顯示分支 badge

### Requirement: SessionCard 不顯示分支欄位

SessionCard SHALL 不顯示 `gitBranch` 欄位，因為分支資訊已在 ProjectGroup 標題層呈現。

#### Scenario: 移除 session card 上的分支列

- **WHEN** 渲染一個有 `gitBranch` 值的 SessionCard
- **THEN** card 內容 SHALL 不顯示分支欄位或分支相關標籤
