use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime};

use chrono::{DateTime, Days, SecondsFormat, Utc};
use notify::{RecursiveMode, Watcher};
use serde::Serialize;

use super::activity_snapshot::{
    snapshot_file_path, write_snapshot_atomic, ThrottleDecision, WriteThrottle,
};
use super::sessions::get_sessions_cached_internal;
use crate::openspec_scan::{active_change_dirs, change_artifacts, cli_task_counts};

const FILE_NAME: &str = "openspec-snapshot.json";
const PROJECT_LIMIT: usize = 20;
const RECENT_DAYS: u64 = 7;
const VALIDITY_SECS: u64 = 120;
const DEBOUNCE: Duration = Duration::from_millis(500);
const MIN_INTERVAL: Duration = Duration::from_secs(1);
const HEARTBEAT: Duration = Duration::from_secs(30);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot<'a> {
    version: u8,
    generated_at: String,
    validity_secs: u64,
    projects: Vec<&'a Project>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Project {
    root: String,
    changes: Vec<Change>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Change {
    name: String,
    completed_tasks: usize,
    total_tasks: usize,
    has_proposal: bool,
    has_design: bool,
    has_tasks: bool,
    #[serde(serialize_with = "serialize_timestamp")]
    last_modified: DateTime<Utc>,
}

fn serialize_timestamp<S: serde::Serializer>(
    time: &DateTime<Utc>,
    serializer: S,
) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(&time.to_rfc3339_opts(SecondsFormat::Millis, true))
}

pub(crate) fn snapshot_path_for(activity_path: &Path) -> PathBuf {
    // 版面測試也會在非 Windows 平台傳入 Windows 路徑。
    let path = activity_path.to_string_lossy().replace('\\', "/");
    Path::new(&path).with_file_name(FILE_NAME)
}

fn nearest_root(cwd: &Path) -> Option<PathBuf> {
    if !cwd.is_absolute() {
        return None;
    }
    cwd.ancestors()
        .find(|path| path.join("openspec").is_dir())?
        .canonicalize()
        .ok()
}

fn display_path(path: &Path) -> String {
    let path = path.to_string_lossy().replace('\\', "/");
    if let Some(unc) = path.strip_prefix("//?/UNC/") {
        return format!("//{unc}");
    }
    path.strip_prefix("//?/").unwrap_or(&path).to_owned()
}

fn select_roots(
    pinned: impl IntoIterator<Item = PathBuf>,
    mut recent: Vec<(DateTime<Utc>, PathBuf)>,
    now: DateTime<Utc>,
) -> Vec<PathBuf> {
    let cutoff = now - Days::new(RECENT_DAYS);
    recent.retain(|(updated, _)| *updated >= cutoff);
    recent.sort_by(|left, right| right.0.cmp(&left.0).then_with(|| left.1.cmp(&right.1)));
    let mut seen = HashSet::new();
    pinned
        .into_iter()
        .chain(recent.into_iter().map(|(_, cwd)| cwd))
        .filter_map(|cwd| nearest_root(&cwd))
        .filter(|root| {
            let key = display_path(root);
            seen.insert(if cfg!(windows) {
                key.to_lowercase()
            } else {
                key
            })
        })
        .take(PROJECT_LIMIT)
        .collect()
}

fn selected_roots() -> Option<Vec<PathBuf>> {
    let settings = crate::settings::load_settings_file_internal().ok()?;
    let recent = crate::db::open_db_connection()
        .and_then(|connection| {
            get_sessions_cached_internal(&connection, Some(true), Some(settings.enabled_providers))
        })
        .ok()?
        .into_iter()
        .filter_map(|session| {
            let updated = DateTime::parse_from_rfc3339(session.updated_at.as_deref()?).ok()?;
            Some((updated.to_utc(), PathBuf::from(session.cwd?.trim())))
        })
        .collect();
    let pinned = settings.pinned_projects.iter().map(|key| {
        let path = key.trim();
        // 舊版釘選鍵在路徑後多存了分支名稱。
        let path = if cfg!(windows) {
            match path.rfind(':') {
                Some(index) if index > 1 => &path[..index],
                _ => path,
            }
        } else {
            path
        };
        PathBuf::from(path.replace('\\', "/"))
    });
    Some(select_roots(pinned, recent, Utc::now()))
}

fn latest_file_modified(dir: &Path) -> Option<SystemTime> {
    fs::read_dir(dir)
        .ok()?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let kind = entry.file_type().ok()?;
            if kind.is_dir() {
                return latest_file_modified(&entry.path());
            }
            fs::metadata(entry.path()).ok()?.modified().ok()
        })
        .max()
}

fn summarize_project(root: &Path) -> Project {
    let mut changes = active_change_dirs(&root.join("openspec").join("changes"))
        .filter_map(|dir| {
            let name = dir.file_name()?.to_str()?.to_owned();
            let [has_proposal, has_design, has_tasks] = change_artifacts(&dir);
            let (completed_tasks, total_tasks) = if has_tasks {
                fs::read(dir.join("tasks.md"))
                    .map(|content| cli_task_counts(&String::from_utf8_lossy(&content)))
                    .unwrap_or_default()
            } else {
                (0, 0)
            };
            let last_modified = latest_file_modified(&dir)
                .or_else(|| fs::metadata(&dir).ok()?.modified().ok())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            Some(Change {
                name,
                completed_tasks,
                total_tasks,
                has_proposal,
                has_design,
                has_tasks,
                last_modified: last_modified.into(),
            })
        })
        .collect::<Vec<_>>();
    changes.sort_by(|left, right| {
        right
            .last_modified
            .cmp(&left.last_modified)
            .then_with(|| left.name.cmp(&right.name))
    });
    Project {
        root: display_path(root),
        changes,
    }
}

enum Message {
    Refresh,
    Changed(PathBuf, bool),
    Stop,
}

struct WatchedProject {
    summary: Project,
    watcher: Option<notify::RecommendedWatcher>,
    watching_changes: bool,
    scan_at: Option<Instant>,
}

impl WatchedProject {
    fn new(root: &Path, sender: &mpsc::Sender<Message>) -> Self {
        let mut project = Self {
            summary: Project {
                root: display_path(root),
                changes: Vec::new(),
            },
            watcher: None,
            watching_changes: false,
            scan_at: None,
        };
        project.ensure_watch(root, sender);
        // 先註冊監看，掃描期間發生的變動才能排入下一輪。
        project.summary = summarize_project(root);
        project
    }

    fn ensure_watch(&mut self, root: &Path, sender: &mpsc::Sender<Message>) {
        let openspec = root.join("openspec");
        let changes = openspec.join("changes");
        if self.watcher.is_none() {
            let root = root.to_owned();
            let sender = sender.clone();
            let changed_dir = changes.clone();
            self.watcher =
                notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
                    let rebuild = match result {
                        Ok(event) if !event.kind.is_access() => {
                            if !event.need_rescan()
                                && !event
                                    .paths
                                    .iter()
                                    .any(|path| path.starts_with(&changed_dir))
                            {
                                return;
                            }
                            event.need_rescan() || event.paths.contains(&changed_dir)
                        }
                        Err(_) => true,
                        _ => return,
                    };
                    let _ = sender.send(Message::Changed(root.clone(), rebuild));
                })
                .ok()
                .and_then(|mut watcher| {
                    // 父層監看可偵測 changes/ 首次建立、刪除或整個被替換。
                    watcher.watch(&openspec, RecursiveMode::NonRecursive).ok()?;
                    Some(watcher)
                });
        }
        if !self.watching_changes && changes.is_dir() {
            self.watching_changes = self
                .watcher
                .as_mut()
                .is_some_and(|watcher| watcher.watch(&changes, RecursiveMode::Recursive).is_ok());
        }
    }
}

fn write_feed(path: &Path, roots: &[PathBuf], projects: &HashMap<PathBuf, WatchedProject>) {
    let file = Snapshot {
        version: 1,
        generated_at: Utc::now().to_rfc3339_opts(SecondsFormat::Micros, true),
        validity_secs: VALIDITY_SECS,
        projects: roots
            .iter()
            .filter_map(|root| projects.get(root).map(|p| &p.summary))
            .collect(),
    };
    if let Err(error) = write_snapshot_atomic(path, &file) {
        eprintln!("[openspec-snapshot] {error}");
    }
}

fn run_feed(
    path: &Path,
    sender: mpsc::Sender<Message>,
    receiver: mpsc::Receiver<Message>,
    select: impl Fn() -> Option<Vec<PathBuf>>,
) {
    let mut roots = Vec::new();
    let mut projects = HashMap::<_, WatchedProject>::new();
    let mut throttle = WriteThrottle::default();
    let mut trailing = None;
    let mut heartbeat = Instant::now();
    let mut refresh = true;
    loop {
        let now = Instant::now();
        let beat = now >= heartbeat;
        let mut changed = beat;
        if refresh || beat {
            refresh = false;
            if let Some(next) = select().filter(|next| next != &roots) {
                projects.retain(|root, _| next.contains(root));
                for root in &next {
                    projects
                        .entry(root.clone())
                        .or_insert_with(|| WatchedProject::new(root, &sender));
                }
                roots = next;
                changed = true;
            }
        }
        for (root, project) in &mut projects {
            let retry = beat
                && (project.watcher.is_none()
                    || (!project.watching_changes
                        && root.join("openspec").join("changes").is_dir()));
            if retry || project.scan_at.is_some_and(|time| time <= now) {
                project.scan_at = None;
                project.ensure_watch(root, &sender);
                project.summary = summarize_project(root);
                changed = true;
            }
        }
        if beat {
            heartbeat = Instant::now() + HEARTBEAT;
        }
        if trailing.is_some_and(|time| time <= now) {
            write_feed(path, &roots, &projects);
            throttle.trailing_done(Instant::now());
            trailing = None;
        } else if changed {
            let now = Instant::now();
            match throttle.request(now, MIN_INTERVAL) {
                ThrottleDecision::WriteNow => write_feed(path, &roots, &projects),
                ThrottleDecision::ScheduleTrailing(delay) => trailing = Some(now + delay),
                ThrottleDecision::Skip => {}
            }
        }

        let deadline = projects
            .values()
            .filter_map(|project| project.scan_at)
            .chain(trailing)
            .fold(heartbeat, Instant::min);
        match receiver.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(Message::Refresh) => refresh = true,
            Ok(Message::Changed(root, rebuild)) => {
                if let Some(project) = projects.get_mut(&root) {
                    if rebuild {
                        project.watcher = None;
                        project.watching_changes = false;
                    }
                    project.scan_at = Some(Instant::now() + DEBOUNCE);
                }
            }
            Ok(Message::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    }
}

#[derive(Default)]
pub(crate) struct OpenSpecFeed(Mutex<Option<(mpsc::Sender<Message>, JoinHandle<()>)>>);

impl OpenSpecFeed {
    pub(crate) fn start(&self) -> Result<(), String> {
        let path = snapshot_path_for(&snapshot_file_path()?);
        let mut worker = self.0.lock().map_err(|error| error.to_string())?;
        if worker.is_none() {
            let (sender, receiver) = mpsc::channel();
            let events = sender.clone();
            *worker = Some((
                sender,
                thread::spawn(move || run_feed(&path, events, receiver, selected_roots)),
            ));
        }
        Ok(())
    }

    pub(crate) fn refresh(&self) {
        if let Ok(worker) = self.0.lock() {
            if let Some((sender, _)) = worker.as_ref() {
                let _ = sender.send(Message::Refresh);
            }
        }
    }

    pub(crate) fn stop(&self) {
        if let Some((sender, worker)) = self.0.lock().ok().and_then(|mut worker| worker.take()) {
            let _ = sender.send(Message::Stop);
            let _ = worker.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    struct Fixture(PathBuf);

    impl Fixture {
        fn new(label: &str) -> Self {
            let stamp = SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .expect("time")
                .as_nanos();
            let root = std::env::temp_dir().join(format!(
                "sessionhub-openspec-{label}-{}-{stamp}",
                std::process::id()
            ));
            fs::create_dir_all(&root).expect("fixture");
            Self(root)
        }

        fn dir(&self, path: &str) -> PathBuf {
            let dir = self.0.join(path);
            fs::create_dir_all(&dir).expect("fixture directory");
            dir
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn ranks_pins_and_recent_roots_caps_results_and_resolves_nested_cwd() {
        let fixture = Fixture::new("roots");
        let now = Utc::now();
        let pinned = fixture.dir("pin");
        fixture.dir("pin/openspec");
        let nested = fixture.dir("pin/src/deep");
        let missing = fixture.dir("no-openspec");
        let old = fixture.dir("old");
        fixture.dir("old/openspec");
        let mut recent = vec![
            (now, nested),
            (now, missing.clone()),
            (now - Days::new(8), old),
        ];
        for i in 0..22 {
            let root = fixture.dir(&format!("repo-{i}"));
            fixture.dir(&format!("repo-{i}/openspec"));
            recent.push((now - chrono::TimeDelta::minutes(i), root));
        }
        let chosen = select_roots([missing, pinned.clone()], recent, now);
        assert_eq!(chosen.len(), PROJECT_LIMIT);
        assert_eq!(chosen[0], pinned.canonicalize().expect("pin"));
        for (i, root) in chosen.iter().skip(1).enumerate() {
            assert_eq!(
                root.file_name().expect("root name"),
                format!("repo-{i}").as_str()
            );
        }
    }

    #[test]
    fn summaries_match_cli_counts_and_omit_archive_and_artifact_text() {
        let fixture = Fixture::new("summary");
        let change = fixture.dir("openspec/changes/draft");
        fixture.dir("openspec/changes/archive/old");
        fs::write(change.join("proposal.md"), "# Secret test content").expect("proposal");
        // 此組輸入由 openspec list --json 驗證為 3/7。
        fs::write(change.join("tasks.md"), "- [x] A\n  1) [ X ] B\n+[] C\n* [~] D\n- [A](path)\n- [ ](note)\n```\n- [x] E\n```\n- [ ] F\n").expect("tasks");
        let json = serde_json::to_value(summarize_project(&fixture.0)).expect("summary JSON");
        assert_eq!(json["root"], display_path(&fixture.0));
        assert!(!json["root"].as_str().expect("root").contains('\\'));
        assert_eq!(json["changes"].as_array().expect("changes").len(), 1);
        let entry = &json["changes"][0];
        assert_eq!(entry["name"], "draft");
        assert_eq!(entry["completedTasks"], 3);
        assert_eq!(entry["totalTasks"], 7);
        assert_eq!(entry["hasProposal"], true);
        assert_eq!(entry["hasDesign"], false);
        assert_eq!(entry["hasTasks"], true);
        assert!(!json.to_string().contains("Secret test content"));
    }

    #[test]
    fn worker_atomically_replaces_feed_after_debounced_task_write() {
        let fixture = Fixture::new("worker");
        let change = fixture.dir("openspec/changes/draft");
        let tasks = change.join("tasks.md");
        fs::write(&tasks, "- [ ] A").expect("initial tasks");
        let path = fixture.0.join(FILE_NAME);
        let root = fixture.0.canonicalize().expect("root");
        let (sender, receiver) = mpsc::channel();
        let events = sender.clone();
        let output = path.clone();
        let worker =
            thread::spawn(move || run_feed(&output, events, receiver, || Some(vec![root.clone()])));
        let wait_for = |done| {
            let deadline = Instant::now() + Duration::from_secs(8);
            loop {
                if let Ok(json) = fs::read(&path) {
                    let data: Value = serde_json::from_slice(&json).expect("atomic JSON");
                    assert_eq!(data["version"], 1);
                    assert_eq!(data["validitySecs"], 120);
                    if data["projects"][0]["changes"][0]["completedTasks"] == done {
                        return Some(data);
                    }
                }
                if Instant::now() >= deadline {
                    return None;
                }
                thread::sleep(Duration::from_millis(20));
            }
        };
        let first = wait_for(0);
        fs::write(&tasks, "- [x] A").expect("update tasks");
        let next = wait_for(1);
        sender.send(Message::Stop).expect("stop worker");
        worker.join().expect("worker");
        let generated_at = |data: Value| {
            DateTime::parse_from_rfc3339(data["generatedAt"].as_str().expect("generatedAt"))
                .expect("timestamp")
        };
        assert!(
            generated_at(next.expect("watcher published updated snapshot"))
                - generated_at(first.expect("initial snapshot"))
                >= chrono::TimeDelta::seconds(1)
        );
        assert!(!path.with_extension("json.tmp").exists());
    }
}
