use std::fs;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};

use crate::types::*;

fn parse_task_progress(tasks_path: &Path) -> Option<OpenSpecTaskProgress> {
    let content = fs::read_to_string(tasks_path).ok()?;
    let mut done = 0usize;
    let mut total = 0usize;

    for line in content.lines() {
        let trimmed = line.trim_start();
        if let Some(rest) = trimmed
            .strip_prefix("- [")
            .or_else(|| trimmed.strip_prefix("* ["))
            .or_else(|| trimmed.strip_prefix("+ ["))
        {
            if let Some(marker) = rest.chars().next() {
                if rest.chars().nth(1) == Some(']') {
                    total += 1;
                    if matches!(marker, 'x' | 'X') {
                        done += 1;
                    }
                }
            }
            continue;
        }

        let mut chars = trimmed.chars().peekable();
        let mut has_digit = false;
        while matches!(chars.peek(), Some(ch) if ch.is_ascii_digit()) {
            has_digit = true;
            chars.next();
        }
        if !has_digit
            || chars.next() != Some('.')
            || chars.next() != Some(' ')
            || chars.next() != Some('[')
        {
            continue;
        }
        let marker = match chars.next() {
            Some(value) => value,
            None => continue,
        };
        if chars.next() != Some(']') {
            continue;
        }

        total += 1;
        if matches!(marker, 'x' | 'X') {
            done += 1;
        }
    }

    if total == 0 {
        return None;
    }

    let status = if done == 0 {
        "not_started"
    } else if done == total {
        "done"
    } else {
        "in_progress"
    };

    Some(OpenSpecTaskProgress {
        done,
        total,
        status: status.to_string(),
    })
}

fn scan_openspec_specs(specs_dir: &Path) -> Vec<OpenSpecSpec> {
    if !specs_dir.is_dir() {
        return Vec::new();
    }

    let mut result = Vec::new();
    if let Ok(entries) = fs::read_dir(specs_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                let name = path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("unknown")
                    .to_string();
                let spec_md_path = path.join("spec.md");
                let spec_path = if spec_md_path.is_file() {
                    spec_md_path.to_string_lossy().to_string()
                } else {
                    path.to_string_lossy().to_string()
                };
                result.push(OpenSpecSpec {
                    name,
                    path: spec_path,
                });
            }
        }
    }

    result.sort_by(|a, b| a.name.cmp(&b.name));
    result
}

const CHANGE_ARTIFACT_FILES: [&str; 3] = ["proposal.md", "design.md", "tasks.md"];

pub(crate) fn active_change_dirs(changes_dir: &Path) -> impl Iterator<Item = PathBuf> {
    fs::read_dir(changes_dir)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.file_name().is_some_and(|name| name != "archive") && path.is_dir())
}

pub(crate) fn change_artifacts(change_dir: &Path) -> [bool; 3] {
    CHANGE_ARTIFACT_FILES.map(|name| change_dir.join(name).is_file())
}

/// 對齊 OpenSpec CLI 的逐行計數；不影響既有 SessionHub 畫面的進度解析。
pub(crate) fn cli_task_counts(content: &str) -> (usize, usize) {
    let mut done = 0;
    let mut total = 0;
    for line in content.lines() {
        let line = line.trim_start_matches(cli_whitespace);
        let digits = line.bytes().take_while(u8::is_ascii_digit).count();
        let after_bullet = match line.as_bytes().get(digits) {
            Some(b'-' | b'*' | b'+') if digits == 0 => &line[1..],
            Some(b'.' | b')') if (1..=9).contains(&digits) => &line[digits + 1..],
            _ => continue,
        };
        let Some((marker, tail)) = after_bullet
            .trim_start_matches(cli_whitespace)
            .strip_prefix('[')
            .and_then(|rest| rest.split_once(']'))
        else {
            continue;
        };
        let token = marker.trim_matches(cli_whitespace);
        if token.encode_utf16().count() > 1
            || (tail.starts_with(['(', '[']) && (!token.is_empty() || marker.is_empty()))
        {
            continue;
        }
        total += 1;
        done += usize::from(matches!(token, "x" | "X"));
    }
    (done, total)
}

fn cli_whitespace(ch: char) -> bool {
    (ch.is_whitespace() && ch != '\u{85}') || ch == '\u{feff}'
}

fn is_markdown_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
}

/// 遞迴收集額外 md 檔，略過隱藏項目與目錄連結，避免循環或掃描到專案外。
fn collect_extra_markdown_files(dir: &Path, relative_dir: &str, result: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        let Some(file_name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if file_name.starts_with('.') {
            continue;
        }

        let relative_path = if relative_dir.is_empty() {
            file_name.to_string()
        } else {
            format!("{relative_dir}/{file_name}")
        };

        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_dir() {
            collect_extra_markdown_files(&path, &relative_path, result);
            continue;
        }
        if !file_type.is_file() || !is_markdown_file(&path) {
            continue;
        }

        let is_root_artifact = relative_dir.is_empty()
            && CHANGE_ARTIFACT_FILES
                .iter()
                .any(|name| name.eq_ignore_ascii_case(file_name));
        // specs/<capability>/spec.md 已由 specs 節點呈現
        let is_capability_spec = file_name == "spec.md"
            && relative_dir.starts_with("specs/")
            && relative_dir.matches('/').count() == 1;
        if is_root_artifact || is_capability_spec {
            continue;
        }

        result.push(relative_path);
    }
}

fn scan_change_extra_files(change_dir: &Path) -> Vec<String> {
    let mut result = Vec::new();
    collect_extra_markdown_files(change_dir, "", &mut result);
    result.sort();
    result
}

#[cfg(all(test, windows))]
mod traversal_tests {
    use super::*;

    #[test]
    fn extra_markdown_scan_skips_directory_junction_cycles() {
        let root = std::env::temp_dir().join(format!(
            "sessionhub-openspec-cycle-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("system time")
                .as_nanos()
        ));
        fs::create_dir_all(root.join("notes")).expect("create test directory");
        fs::write(root.join("notes").join("detail.md"), "# Detail").expect("write extra file");
        fs::write(root.join("proposal.md"), "# Proposal").expect("write artifact");
        let link = root.join("notes").join("loop");
        let output = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&root)
            .output()
            .expect("create junction");
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );

        let files = scan_change_extra_files(&root);
        // 先移除 junction，避免清理流程沿著循環目錄走訪。
        fs::remove_dir(&link).expect("remove junction");
        fs::remove_dir_all(&root).expect("remove test directory");
        assert_eq!(files, vec!["notes/detail.md"]);
    }
}

fn parse_openspec_yaml_created(change_dir: &Path) -> Option<String> {
    let yaml_path = change_dir.join(".openspec.yaml");
    let content = fs::read_to_string(yaml_path).ok()?;
    for line in content.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("created:") {
            let value = rest.trim().trim_matches('"').trim_matches('\'').to_string();
            if !value.is_empty() {
                return Some(value);
            }
        }
    }
    None
}

fn resolve_change_created_at(change_dir: &Path) -> Option<String> {
    if let Some(created_at) = parse_openspec_yaml_created(change_dir) {
        return Some(created_at);
    }

    let metadata = fs::metadata(change_dir).ok()?;
    let timestamp = metadata
        .created()
        .ok()
        .or_else(|| metadata.modified().ok())?;
    let datetime: DateTime<Utc> = timestamp.into();
    Some(datetime.to_rfc3339())
}

pub(crate) fn scan_openspec_change(change_dir: &Path) -> OpenSpecChange {
    let name = change_dir
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("unknown")
        .to_string();

    let [has_proposal, has_design, has_tasks] = change_artifacts(change_dir);
    let tasks_path = change_dir.join("tasks.md");
    let task_progress = if has_tasks {
        parse_task_progress(&tasks_path)
    } else {
        None
    };

    let specs_dir = change_dir.join("specs");
    let specs = scan_openspec_specs(&specs_dir);
    let specs_count = specs.len();
    let extra_files = scan_change_extra_files(change_dir);
    let created_at = resolve_change_created_at(change_dir);

    OpenSpecChange {
        name,
        has_proposal,
        has_design,
        has_tasks,
        task_progress,
        specs_count,
        specs,
        extra_files,
        created_at,
    }
}

pub(crate) fn scan_openspec_internal(project_dir: &Path) -> OpenSpecData {
    scan_openspec_section_internal(project_dir, OpenSpecScanSection::All)
}

pub(crate) fn scan_openspec_section_internal(
    project_dir: &Path,
    section: OpenSpecScanSection,
) -> OpenSpecData {
    let openspec_dir = project_dir.join("openspec");

    if !openspec_dir.is_dir() {
        return OpenSpecData {
            schema: None,
            active_changes: Vec::new(),
            archived_changes: Vec::new(),
            specs: Vec::new(),
        };
    }

    let schema = if matches!(
        section,
        OpenSpecScanSection::Active | OpenSpecScanSection::All
    ) {
        let config_path = openspec_dir.join("config.yaml");
        if config_path.is_file() {
            fs::read_to_string(&config_path)
                .ok()
                .and_then(|content| serde_yaml::from_str::<serde_yaml::Value>(&content).ok())
                .and_then(|value| {
                    value
                        .get("schema")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string())
                })
        } else {
            None
        }
    } else {
        None
    };

    let active_changes = if matches!(
        section,
        OpenSpecScanSection::Active | OpenSpecScanSection::All
    ) {
        let mut result: Vec<_> = active_change_dirs(&openspec_dir.join("changes"))
            .map(|path| scan_openspec_change(&path))
            .collect();
        result.sort_by(|a, b| a.name.cmp(&b.name));
        result
    } else {
        Vec::new()
    };

    let archived_changes = if matches!(
        section,
        OpenSpecScanSection::Archived | OpenSpecScanSection::All
    ) {
        let archive_dir = openspec_dir.join("changes").join("archive");
        if archive_dir.is_dir() {
            let mut result = Vec::new();
            if let Ok(entries) = fs::read_dir(&archive_dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.is_dir() {
                        result.push(scan_openspec_change(&path));
                    }
                }
            }
            result.sort_by(|a, b| a.name.cmp(&b.name));
            result
        } else {
            Vec::new()
        }
    } else {
        Vec::new()
    };

    let specs = if matches!(
        section,
        OpenSpecScanSection::Specs | OpenSpecScanSection::All
    ) {
        let specs_dir = openspec_dir.join("specs");
        scan_openspec_specs(&specs_dir)
    } else {
        Vec::new()
    };

    OpenSpecData {
        schema,
        active_changes,
        archived_changes,
        specs,
    }
}

pub(crate) fn read_openspec_file_internal(
    project_cwd: &str,
    relative_path: &str,
) -> Result<String, String> {
    let canonical_target = resolve_openspec_file_internal(project_cwd, relative_path)?;

    fs::read_to_string(&canonical_target).map_err(|e| format!("Failed to read file: {e}"))
}

pub(crate) fn write_openspec_file_internal(
    project_cwd: &str,
    relative_path: &str,
    content: &str,
) -> Result<(), String> {
    let canonical_target = resolve_openspec_file_internal(project_cwd, relative_path)?;

    fs::write(&canonical_target, content).map_err(|e| format!("Failed to write file: {e}"))
}

fn resolve_openspec_file_internal(
    project_cwd: &str,
    relative_path: &str,
) -> Result<PathBuf, String> {
    let base = PathBuf::from(project_cwd).join("openspec");
    let canonical_base = base
        .canonicalize()
        .map_err(|_| format!("openspec directory not found: {}", base.display()))?;

    let target = canonical_base.join(relative_path);
    let canonical_target = target
        .canonicalize()
        .map_err(|_| format!("File not found: {}", target.display()))?;

    // 路徑遍歷保護：確保目標在 openspec 目錄內
    if !canonical_target.starts_with(&canonical_base) {
        return Err("Access denied: path traversal detected".to_string());
    }

    if !canonical_target.is_file() {
        return Err(format!("Not a file: {}", canonical_target.display()));
    }

    Ok(canonical_target)
}
