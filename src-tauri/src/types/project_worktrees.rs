use serde::Serialize;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectWorktree {
    pub(crate) path: String,
    pub(crate) branch: Option<String>,
}

/// 內容為查詢時傳入的原始路徑。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectPathStates {
    pub(crate) missing: Vec<String>,
    pub(crate) temporary: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectWorktrees {
    /// 查詢路徑所屬的工作樹根目錄。
    pub(crate) root_path: String,
    pub(crate) repo_name: String,
    pub(crate) main_worktree: Option<String>,
    pub(crate) worktrees: Vec<ProjectWorktree>,
}
