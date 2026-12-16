# Proposal

## Why

同一儲存庫的 Worktree 在窄側欄重複顯示專案名稱，分支名稱常被截斷。使用者需要從主工作目錄快速切換分支，並能收起整組。

## What Changes

- 主工作目錄兼作父列，名稱開啟專案，箭頭控制收折；子列只顯示分支，提示顯示完整路徑。
- 釘選與拖曳以整組為單位，合併既有釘選並保留順序。各目錄維持獨立的 Session 與分頁。
- 側欄展開時，子列文字貼近樹線；側欄寬度可由右緣拖曳或以鍵盤調整，並在重啟後還原。

## Capabilities

### New Capabilities

- `sidebar-worktree-tree`：辨識、導覽、排序、記憶收折狀態與調整側欄寬度。

### Modified Capabilities

- `pinned-projects`：由個別目錄改為整組釘選。
- `sidebar-branch-display`：區分父列和子列的文字及提示。

## Impact

影響 Rust 專案資訊、設定、前端型別、App 與 Sidebar。沿用現有專案選取器；整體視覺改版另行討論。
