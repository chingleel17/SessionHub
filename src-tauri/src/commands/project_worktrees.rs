use std::path::{Path, PathBuf};

use crate::sessions::resolve_project_worktrees;
use crate::types::{ProjectPathStates, ProjectWorktrees};

/// 同時執行的 Git 查詢上限，避免專案多時一次啟動大量程序。
const MAX_WORKERS: usize = 4;

pub(crate) fn list_project_worktrees_internal(paths: &[String]) -> Vec<ProjectWorktrees> {
    if paths.is_empty() {
        return Vec::new();
    }
    std::thread::scope(|scope| {
        let workers: Vec<_> = paths
            .chunks(paths.len().div_ceil(MAX_WORKERS))
            .map(|chunk| {
                scope.spawn(move || {
                    chunk
                        .iter()
                        .filter_map(|path| resolve_project_worktrees(path))
                        .collect::<Vec<_>>()
                })
            })
            .collect();
        workers
            .into_iter()
            .flat_map(|worker| worker.join().unwrap_or_default())
            .collect()
    })
}

#[tauri::command]
pub async fn list_project_worktrees(paths: Vec<String>) -> Result<Vec<ProjectWorktrees>, String> {
    tauri::async_runtime::spawn_blocking(move || list_project_worktrees_internal(&paths))
        .await
        .map_err(|error| format!("failed to join worktree task: {error}"))
}

fn comparable_path(path: &Path) -> PathBuf {
    let path = path.to_string_lossy();
    let path = path.trim_start_matches(r"\\?\");
    if cfg!(windows) {
        PathBuf::from(path.replace('/', "\\").to_lowercase())
    } else {
        PathBuf::from(path)
    }
}

pub(crate) fn get_project_path_states_internal(paths: &[String]) -> ProjectPathStates {
    let mut roots = vec![std::env::temp_dir()];
    if cfg!(unix) {
        roots.push(PathBuf::from("/tmp"));
    }
    // 暫存路徑可能是短檔名或符號連結，一併比對實際路徑。
    let resolved: Vec<_> = roots
        .iter()
        .filter_map(|root| root.canonicalize().ok())
        .collect();
    roots.extend(resolved);
    let roots: Vec<_> = roots.iter().map(|root| comparable_path(root)).collect();

    let mut states = ProjectPathStates::default();
    for path in paths {
        let project = Path::new(path);
        if roots
            .iter()
            .any(|root| comparable_path(project).starts_with(root))
        {
            states.temporary.push(path.clone());
        }
        if !project.is_dir() {
            states.missing.push(path.clone());
        }
    }
    states
}

#[tauri::command]
pub async fn get_project_path_states(paths: Vec<String>) -> Result<ProjectPathStates, String> {
    tauri::async_runtime::spawn_blocking(move || get_project_path_states_internal(&paths))
        .await
        .map_err(|error| format!("failed to join path state task: {error}"))
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;
    use std::process::Command;

    use super::{get_project_path_states_internal, list_project_worktrees_internal};

    fn git(cwd: &Path, args: &[&str]) {
        let output = Command::new("git")
            .arg("-C")
            .arg(cwd)
            .args(args)
            .output()
            .expect("run git");
        assert!(
            output.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    #[test]
    fn path_states_report_temporary_and_missing_folders() {
        let temp = std::env::temp_dir();
        let missing_temp = temp
            .join(format!("sessionhub-gone-{}", std::process::id()))
            .to_string_lossy()
            .to_uppercase();
        let temp = temp.to_string_lossy().to_string();
        let sibling = format!("{}-other", temp.trim_end_matches(['/', '\\']));
        let source = env!("CARGO_MANIFEST_DIR").to_string();

        let states = get_project_path_states_internal(&[
            temp.clone(),
            sibling.clone(),
            source,
            missing_temp.clone(),
        ]);
        assert_eq!(states.missing, [sibling, missing_temp.clone()]);
        if cfg!(windows) {
            assert_eq!(states.temporary, [temp, missing_temp]);
        }
    }

    #[test]
    fn lists_worktrees_without_sessions_and_accepts_plain_folders() {
        let root =
            std::env::temp_dir().join(format!("sessionhub-list-worktrees-{}", std::process::id()));
        let main = root.join("Main");
        let nested = main.join(".worktree").join("topic");
        let removed = root.join("removed");
        let plain = root.join("Plain");
        fs::create_dir_all(main.join("src")).expect("main");
        fs::create_dir_all(&plain).expect("plain");
        git(&main, &["init", "-b", "main"]);
        git(
            &main,
            &[
                "-c",
                "user.name=test",
                "-c",
                "user.email=test@example.invalid",
                "commit",
                "--allow-empty",
                "-m",
                "init",
            ],
        );
        for (branch, path) in [("feature/topic", &nested), ("gone", &removed)] {
            let path = path.to_str().expect("path");
            git(&main, &["worktree", "add", "-b", branch, path]);
        }
        fs::remove_dir_all(&removed).expect("remove worktree folder");

        let paths = [&main.join("src"), &nested, &plain, &root.join("missing")]
            .map(|path| path.to_string_lossy().to_string());
        let found = list_project_worktrees_internal(&paths);
        fs::remove_dir_all(&root).expect("clean up fixture");

        assert_eq!(found.len(), 3);
        let main_path = &found[0].root_path;
        assert!(main_path.ends_with("Main"));
        assert_eq!(found[0].main_worktree.as_ref(), Some(main_path));
        assert_eq!(found[0].repo_name, "Main");
        let branches: Vec<_> = found[0]
            .worktrees
            .iter()
            .map(|worktree| worktree.branch.as_deref())
            .collect();
        assert_eq!(branches, [Some("main"), Some("feature/topic")]);

        // 位於主目錄底下的工作樹要對應到自己，而不是外層主目錄。
        assert!(found[1].root_path.ends_with("topic"));
        assert_eq!(found[1].main_worktree.as_ref(), Some(main_path));

        assert_eq!(found[2].repo_name, "Plain");
        assert_eq!(found[2].main_worktree, None);
        assert_eq!(found[2].worktrees.len(), 1);
    }
}
