use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
use crate::types::CREATE_NO_WINDOW;
use crate::types::{ProjectWorktree, ProjectWorktrees, SessionInfo};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct GitMetadata {
    pub(crate) repo_root: String,
    pub(crate) repo_name: String,
    pub(crate) git_branch: Option<String>,
}

fn build_git_command(cwd: &Path) -> Command {
    let mut command = Command::new("git");
    command.arg("-C").arg(cwd);
    #[cfg(target_os = "windows")]
    {
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

fn run_git_command(cwd: &Path, args: &[&str]) -> Option<String> {
    let output = build_git_command(cwd).args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }

    let value = String::from_utf8(output.stdout).ok()?;
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return None;
    }

    Some(trimmed.to_string())
}

fn normalize_display_path(path: &Path) -> String {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    resolved
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_string()
}

fn parse_repo_name_from_remote(remote: &str) -> Option<String> {
    let trimmed = remote.trim().trim_end_matches('/');
    let tail = trimmed.rsplit(['/', '\\', ':']).next()?.trim();
    let name = tail.strip_suffix(".git").unwrap_or(tail).trim();
    if name.is_empty() {
        return None;
    }
    Some(name.to_string())
}

fn resolve_git_branch(cwd: &Path) -> Option<String> {
    let branch = run_git_command(cwd, &["rev-parse", "--abbrev-ref", "HEAD"])?;
    if branch != "HEAD" {
        return Some(branch);
    }

    run_git_command(cwd, &["rev-parse", "--short", "HEAD"])
}

fn parse_main_worktree(output: &str, repo_root: &str) -> Option<(String, bool)> {
    let mut records = output.split("\0\0").map(|record| record.split('\0'));
    let mut main = records.next()?;
    let main_path = main.next()?.strip_prefix("worktree ")?;
    let main_flags: Vec<_> = main.collect();
    if main_flags.contains(&"bare") || !Path::new(main_path).is_dir() {
        return None;
    }
    let main_path = normalize_display_path(Path::new(main_path));
    let same_root = |path: &str| {
        if cfg!(windows) {
            path.to_lowercase() == repo_root.to_lowercase()
        } else {
            path == repo_root
        }
    };
    if same_root(&main_path) {
        return Some((main_path, main_flags.contains(&"detached")));
    }
    for mut record in records {
        if let Some(path) = record
            .next()
            .and_then(|field| field.strip_prefix("worktree "))
        {
            if same_root(&normalize_display_path(Path::new(path))) {
                return Some((main_path, record.any(|field| field == "detached")));
            }
        }
    }
    None
}

fn resolve_main_worktree(repo_root: &str) -> Option<(String, bool)> {
    let output = run_git_command(
        Path::new(repo_root),
        &["worktree", "list", "--porcelain", "-z"],
    )?;
    parse_main_worktree(&output, repo_root)
}

/// 列出目錄所屬儲存庫的所有現存工作樹；非 Git 目錄只回傳自身，目錄不存在則回傳 None。
pub(crate) fn resolve_project_worktrees(path: &str) -> Option<ProjectWorktrees> {
    let requested = Path::new(path);
    if !requested.is_absolute() || !requested.is_dir() {
        return None;
    }
    let requested_path = normalize_display_path(requested);
    let folder_name = |path: &str| {
        Path::new(path)
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_else(|| path.to_string())
    };
    let single = |root: String| ProjectWorktrees {
        repo_name: folder_name(&root),
        main_worktree: None,
        worktrees: vec![ProjectWorktree {
            path: root.clone(),
            branch: None,
        }],
        root_path: root,
    };
    let Some(output) = run_git_command(requested, &["worktree", "list", "--porcelain", "-z"])
    else {
        return Some(single(requested_path));
    };

    let worktrees = parse_worktrees(&output);
    let root_path = worktrees
        .iter()
        .filter(|worktree| Path::new(&requested_path).starts_with(&worktree.path))
        .max_by_key(|worktree| worktree.path.len())
        .map(|worktree| worktree.path.clone());
    // bare 儲存庫與 submodule 的第一筆不是可用的主目錄，比照 Session 分組視為單一專案。
    let main_worktree =
        parse_main_worktree(&output, root_path.as_deref().unwrap_or_default()).map(|main| main.0);
    let (Some(root_path), Some(main_worktree)) = (root_path, main_worktree) else {
        let metadata = resolve_git_metadata(path);
        let mut project = single(
            metadata
                .as_ref()
                .map_or(requested_path, |metadata| metadata.repo_root.clone()),
        );
        if let Some(metadata) = metadata {
            project.repo_name = metadata.repo_name;
            project.worktrees[0].branch = metadata.git_branch;
        }
        return Some(project);
    };

    Some(ProjectWorktrees {
        repo_name: run_git_command(requested, &["config", "--get", "remote.origin.url"])
            .and_then(|remote| parse_repo_name_from_remote(&remote))
            .unwrap_or_else(|| folder_name(&main_worktree)),
        root_path,
        main_worktree: Some(main_worktree),
        worktrees,
    })
}

fn parse_worktrees(output: &str) -> Vec<ProjectWorktree> {
    output
        .split("\0\0")
        .filter_map(|record| {
            let mut fields = record.split('\0');
            let path = Path::new(fields.next()?.strip_prefix("worktree ")?);
            let mut branch = None;
            for field in fields {
                if field == "bare" {
                    return None;
                }
                if let Some(name) = field.strip_prefix("branch ") {
                    branch = Some(name.strip_prefix("refs/heads/").unwrap_or(name).to_string());
                }
            }
            // 目錄已刪除但尚未 prune 的紀錄不列出。
            path.is_dir().then(|| ProjectWorktree {
                path: normalize_display_path(path),
                branch,
            })
        })
        .collect()
}

pub(crate) fn resolve_git_metadata(cwd: &str) -> Option<GitMetadata> {
    let cwd_path = Path::new(cwd);
    if !cwd_path.exists() {
        return None;
    }

    let repo_root_raw = run_git_command(cwd_path, &["rev-parse", "--show-toplevel"])?;
    let repo_root_path = PathBuf::from(&repo_root_raw);
    let repo_root = normalize_display_path(&repo_root_path);
    let repo_name = run_git_command(cwd_path, &["config", "--get", "remote.origin.url"])
        .and_then(|remote| parse_repo_name_from_remote(&remote))
        .or_else(|| {
            repo_root_path
                .file_name()
                .map(|value| value.to_string_lossy().to_string())
        })?;

    Some(GitMetadata {
        repo_root,
        repo_name,
        git_branch: resolve_git_branch(cwd_path),
    })
}

pub(crate) fn enrich_sessions_with_git_metadata(sessions: &mut [SessionInfo]) {
    let mut cache: HashMap<String, Option<GitMetadata>> = HashMap::new();
    let mut worktree_cache = HashMap::new();

    for session in sessions {
        session.git_main_worktree = None;
        let Some(cwd) = session
            .cwd
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
        else {
            continue;
        };

        let metadata = cache
            .entry(cwd.to_string())
            .or_insert_with(|| resolve_git_metadata(cwd));

        if let Some(metadata) = metadata.as_ref() {
            let worktree = worktree_cache
                .entry(metadata.repo_root.clone())
                .or_insert_with(|| resolve_main_worktree(&metadata.repo_root));
            session.repo_root = Some(metadata.repo_root.clone());
            session.repo_name = Some(metadata.repo_name.clone());
            session.git_branch = metadata.git_branch.clone();
            if let Some((main_path, detached)) = worktree {
                session.git_main_worktree = Some(main_path.clone());
                if *detached && main_path != &metadata.repo_root {
                    session.git_branch = None;
                }
            }
        }
    }
}
