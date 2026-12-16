# pinned-projects Specification

## Purpose
規範以專案路徑為身分的釘選持久化、快速導覽與顯示名稱，維持冷啟動、名稱更新及分支切換時的一致行為，並避免釘選設定另存過期名稱而覆蓋目前專案資訊。

## Requirements

### Requirement: 釘選專案持久化

系統 SHALL 在 settings.json 的 `pinnedProjects` 保存正規化主工作目錄路徑。無法確認主目錄時沿用 `normalizePath(repoRoot ?? cwd)`。各目錄的 projectKey 仍獨立且不含分支。

#### Scenario: 釘選專案
- **WHEN** 使用者從側欄或任一成員分頁釘選
- **THEN** 保存單一群組鍵並立即在釘選區顯示整組，子列沒有獨立釘選狀態

#### Scenario: 取消釘選
- **WHEN** 從任一成員取消釘選
- **THEN** 移除整組釘選，保留開啟中的分頁及其側欄導覽

#### Scenario: 同目錄切換分支保持釘選
- **WHEN** 已釘選的工作目錄切換分支
- **THEN** 釘選、projectKey、分頁與子分頁狀態不變，同一目錄涵蓋各分支的 Session

#### Scenario: 不同目錄的 worktree 各自獨立
- **WHEN** 同組兩個工作目錄都有 Session
- **THEN** 兩者保有獨立 projectKey 與分頁，但共用釘選狀態

#### Scenario: 同一 repo 多分支同時釘選
- **WHEN** 舊設定包含同一路徑的多個分支鍵
- **THEN** 合併成單一路徑鍵並保留所有分支的 Session

#### Scenario: settings 載入時的 key 正規化
- **WHEN** 載入舊的 `path:branch`、純路徑或個別 Worktree 釘選
- **THEN** 保留磁碟機冒號，移除分支後綴並正規化路徑；確認同組後以首次出現的位置合併為主路徑並保存，保留無法解析的鍵及相對順序
- **AND** 即使只有子目錄曾被釘選且主目錄沒有 Session，重啟後仍顯示該組

#### Scenario: 釘選專案 tab 排序
- **WHEN** 同時開啟釘選與非釘選專案
- **THEN** 釘選群組的各開啟分頁顯示固定標記，排在 Dashboard 之後、一般專案之前

### Requirement: Sidebar 釘選區快速導覽

Sidebar SHALL 在主導覽區顯示釘選專案的快捷連結。

#### Scenario: Sidebar 釘選區

- **WHEN** sidebar 展開且有釘選專案
- **THEN** Sidebar 中段顯示釘選專案列表，名稱取自目前專案群組標題，優先使用非空的 `repoName`，無值時使用 `repoRoot` 或 `cwd` 路徑最後一段
- **AND** 點擊即切換至對應專案 tab（未開啟則先開啟）

### Requirement: 釘選身分與顯示名稱分離

系統 SHALL 僅以路徑 key 持久化釘選身分，不在 `pinnedProjects` 保存獨立名稱。釘選區與專案列表 SHALL 使用同一份專案群組標題；冷啟動先使用依 `sessions-cached-query` 與 `project-path-remap` 規格處理後的快取，背景掃描完成後再更新。名稱改變 SHALL NOT 被當成路徑 key 改變。

#### Scenario: 同一路徑更新名稱後維持釘選
- **WHEN** 已釘選專案的路徑 key 不變，但背景掃描更新其 `repoName`
- **THEN** Sidebar 釘選區同步使用新標題，仍維持原釘選狀態
- **AND** 不從釘選設定還原舊名稱，也不另行啟動 Git 查詢以顯示釘選項目

### Requirement: 專案分支標籤

專案分組可能包含同一目錄下多個分支的 session，介面 SHALL 顯示最近更新 session 所屬的分支作為該專案的分支標籤。

#### Scenario: 顯示目前工作分支

- **WHEN** 某專案的 session 分屬多個分支
- **THEN** 專案標題列與 Dashboard 卡片 SHALL 顯示 `updatedAt` 最新之 session 的分支名稱

#### Scenario: 無分支資訊

- **WHEN** 該專案所有 session 皆無分支資訊
- **THEN** SHALL NOT 顯示分支標籤
