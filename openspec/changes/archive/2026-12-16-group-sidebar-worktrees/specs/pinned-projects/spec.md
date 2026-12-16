# Spec Delta

## MODIFIED Requirements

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
