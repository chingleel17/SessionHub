use std::env;
use std::ffi::OsString;
use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::activity_snapshot::snapshot_file_path;

const MOD_NAME: &str = "sessionhub-status";
const LAYOUT_NAME: &str = "sessionhub";
const PREVIEW_PATH: &str = "layouts/sessionhub.svg";
const MARKER: &str = ".sessionhub-install.json";
const MOD_FILES: [(&str, &str); 3] = [
    (
        "mod.json",
        include_str!("../../../integrations/herdr/sessionhub-status/mod.json"),
    ),
    (
        "quota.js",
        include_str!("../../../integrations/herdr/sessionhub-status/quota.js"),
    ),
    (
        "main.js",
        include_str!("../../../integrations/herdr/sessionhub-status/main.js"),
    ),
];
const PREVIEW: &str = include_str!("../../../integrations/herdr/layouts/sessionhub.svg");
static INSTALL_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum IntegrationState {
    NotDetected,
    NotInstalled,
    Installed,
    NeedsUpdate,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HerdrIntegrationStatus {
    state: IntegrationState,
    herdr_home: PathBuf,
    cli_available: bool,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Verification {
    Passed,
    Failed,
    Skipped,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HerdrInstallResult {
    verified: Verification,
    message: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InstallMarker {
    main_layout_sha256: String,
}

fn resolve_herdr_home(
    override_path: Option<OsString>,
    xdg: Option<OsString>,
    home: Option<PathBuf>,
) -> Option<PathBuf> {
    override_path
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            xdg.filter(|path| !path.is_empty())
                .map(|path| PathBuf::from(path).join("herdr-app"))
        })
        .or_else(|| home.map(|path| path.join(".config").join("herdr-app")))
}

fn herdr_home() -> Result<PathBuf, String> {
    resolve_herdr_home(
        env::var_os("HERDR_APP_HOME"),
        env::var_os("XDG_CONFIG_HOME"),
        env::home_dir(),
    )
    .ok_or_else(|| "Could not determine the Herdr configuration directory.".into())
}

struct IntegrationPaths {
    mods: PathBuf,
    mod_dir: PathBuf,
    layouts: PathBuf,
    main: PathBuf,
    layout: PathBuf,
    preview: PathBuf,
}

impl IntegrationPaths {
    fn new(home: &Path) -> Self {
        let mods = home.join("mods");
        let layouts = home.join("layouts");
        Self {
            mod_dir: mods.join(MOD_NAME),
            main: layouts.join("main.json"),
            layout: layouts.join("sessionhub.json"),
            preview: home.join(PREVIEW_PATH),
            mods,
            layouts,
        }
    }

    fn check_managed_paths(&self) -> Result<(), String> {
        for path in [
            &self.mods,
            &self.layouts,
            &self.mod_dir,
            &self.layout,
            &self.preview,
        ] {
            reject_link(path)?;
        }
        Ok(())
    }
}

fn path_error(path: &Path, error: io::Error) -> String {
    format!("{}: {error}", path.display())
}

fn reject_link(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) => {
            #[cfg(windows)]
            let linked = {
                use std::os::windows::fs::MetadataExt;
                const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
                metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
            };
            #[cfg(not(windows))]
            let linked = metadata.is_symlink();
            if linked {
                return Err(format!(
                    "Herdr integration path is a filesystem link: {}",
                    path.display()
                ));
            }
            Ok(())
        }
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(path_error(path, error)),
    }
}

fn read_optional(path: &Path) -> Result<Option<Vec<u8>>, String> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(path_error(path, error)),
    }
}

fn replace_status_blocks(node: &mut Value, snapshot_path: &str) -> usize {
    let mut count = 0;
    if let Some(content) = node.get_mut("content").and_then(Value::as_object_mut) {
        if content.get("mod").and_then(Value::as_str) == Some("workspace-status") {
            content.insert("mod".into(), json!(MOD_NAME));
            let props = content.entry("props").or_insert_with(|| json!({}));
            if !props.is_object() {
                *props = json!({});
            }
            props["snapshotPath"] = json!(snapshot_path);
            count += 1;
        }
    }
    if let Some(children) = node.get_mut("children").and_then(Value::as_array_mut) {
        count += children
            .iter_mut()
            .map(|child| replace_status_blocks(child, snapshot_path))
            .sum::<usize>();
    }
    count
}

fn build_layout(main: &[u8], snapshot_path: &Path) -> Result<Vec<u8>, String> {
    let mut layout: Value = serde_json::from_slice(main)
        .map_err(|error| format!("Invalid Herdr main layout: {error}"))?;
    let snapshot_path = snapshot_path.to_string_lossy().replace('\\', "/");
    let count = replace_status_blocks(&mut layout, &snapshot_path);
    if count != 1 {
        return Err(format!(
            "Expected exactly one workspace-status block in the Herdr main layout, found {count}."
        ));
    }
    layout["preview"] = json!(PREVIEW_PATH);
    let mut bytes = serde_json::to_vec_pretty(&layout).map_err(|error| error.to_string())?;
    bytes.push(b'\n');
    Ok(bytes)
}

fn main_hash(main: &[u8]) -> String {
    Sha256::digest(main)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn integration_state(paths: &IntegrationPaths) -> Result<IntegrationState, String> {
    let Some(main) = read_optional(&paths.main)? else {
        return Ok(IntegrationState::NotDetected);
    };
    if !paths.mod_dir.is_dir() || !paths.layout.is_file() {
        return Ok(IntegrationState::NotInstalled);
    }
    for (file, expected) in MOD_FILES {
        if read_optional(&paths.mod_dir.join(file))?.as_deref() != Some(expected.as_bytes()) {
            return Ok(IntegrationState::NeedsUpdate);
        }
    }
    if read_optional(&paths.preview)?.as_deref() != Some(PREVIEW.as_bytes()) {
        return Ok(IntegrationState::NeedsUpdate);
    }
    let marker = read_optional(&paths.mod_dir.join(MARKER))?
        .and_then(|bytes| serde_json::from_slice::<InstallMarker>(&bytes).ok());
    Ok(
        if marker.is_some_and(|marker| marker.main_layout_sha256 == main_hash(&main)) {
            IntegrationState::Installed
        } else {
            IntegrationState::NeedsUpdate
        },
    )
}

fn get_herdr_integration_status_internal(home: &Path) -> Result<HerdrIntegrationStatus, String> {
    let _lock = INSTALL_LOCK.lock().map_err(|error| error.to_string())?;
    Ok(HerdrIntegrationStatus {
        state: integration_state(&IntegrationPaths::new(home))?,
        herdr_home: home.to_path_buf(),
        cli_available: find_cli().is_some(),
    })
}

fn remove_file(path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(path_error(path, error)),
    }
}

fn write_file(path: &Path, data: &[u8]) -> Result<(), String> {
    // 透過同一目錄的暫存檔替換，避免 Herdr 讀到寫入一半的檔案。
    let filename = path.file_name().unwrap_or_default().to_string_lossy();
    let pending = path.with_file_name(format!(".{filename}.sessionhub-pending"));
    reject_link(&pending)?;
    remove_file(&pending)?;
    let result = fs::write(&pending, data).and_then(|()| fs::rename(&pending, path));
    if let Err(error) = result {
        let _ = remove_file(&pending);
        return Err(path_error(path, error));
    }
    Ok(())
}

fn install_herdr_integration_internal(
    home: &Path,
    snapshot_path: &Path,
) -> Result<HerdrInstallResult, String> {
    let _lock = INSTALL_LOCK.lock().map_err(|error| error.to_string())?;
    let paths = IntegrationPaths::new(home);
    write_integration_files(&paths, snapshot_path)?;
    Ok(verify_install(find_cli().as_deref(), home, &paths.mod_dir))
}

fn write_integration_files(paths: &IntegrationPaths, snapshot_path: &Path) -> Result<(), String> {
    paths.check_managed_paths()?;
    let main = fs::read(&paths.main).map_err(|error| path_error(&paths.main, error))?;
    let layout = build_layout(&main, snapshot_path)?;
    let marker = serde_json::to_vec(&InstallMarker {
        main_layout_sha256: main_hash(&main),
    })
    .map_err(|error| error.to_string())?;
    let marker_path = paths.mod_dir.join(MARKER);
    let files = MOD_FILES.map(|(file, contents)| (paths.mod_dir.join(file), contents.as_bytes()));
    for (path, _) in &files {
        reject_link(path)?;
    }
    reject_link(&marker_path)?;
    fs::create_dir_all(&paths.mod_dir).map_err(|error| path_error(&paths.mod_dir, error))?;
    remove_file(&marker_path)?;
    for (path, contents) in files {
        write_file(&path, contents)?;
    }
    write_file(&paths.preview, PREVIEW.as_bytes())?;
    write_file(&paths.layout, &layout)?;
    write_file(&marker_path, &marker)?;
    Ok(())
}

fn uninstall_herdr_integration_internal(home: &Path) -> Result<(), String> {
    let _lock = INSTALL_LOCK.lock().map_err(|error| error.to_string())?;
    let paths = IntegrationPaths::new(home);
    paths.check_managed_paths()?;
    remove_file(&paths.layout)?;
    remove_file(&paths.preview)?;
    match fs::remove_dir_all(&paths.mod_dir) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(path_error(&paths.mod_dir, error)),
    }
}

fn find_cli() -> Option<PathBuf> {
    let name = if cfg!(windows) {
        "herdr-app.exe"
    } else {
        "herdr-app"
    };
    let path = env::var_os("PATH").and_then(|path| {
        env::split_paths(&path)
            .filter(|dir| dir.is_absolute())
            .map(|dir| dir.join(name))
            .find(|file| file.is_file())
    });
    #[cfg(windows)]
    let path = path.or_else(|| {
        let file = PathBuf::from(env::var_os("LOCALAPPDATA")?)
            .join("Programs")
            .join("herdr-app")
            .join(name);
        file.is_file().then_some(file)
    });
    path
}

fn herdr_command(cli: &Path, home: &Path) -> Command {
    let mut command = Command::new(cli);
    command.env("HERDR_APP_HOME", home);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

fn cli_message(output: &Output) -> String {
    let stderr = String::from_utf8_lossy(&output.stderr);
    let stdout = String::from_utf8_lossy(&output.stdout);
    [stderr.trim(), stdout.trim()]
        .into_iter()
        .filter(|message| !message.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

fn verify_install(cli: Option<&Path>, home: &Path, mod_dir: &Path) -> HerdrInstallResult {
    let Some(cli) = cli else {
        return HerdrInstallResult {
            verified: Verification::Skipped,
            message: String::new(),
        };
    };
    match herdr_command(cli, home).arg("check").arg(mod_dir).output() {
        Ok(output) if output.status.success() => HerdrInstallResult {
            verified: Verification::Passed,
            message: cli_message(&output),
        },
        Ok(output) => {
            let message = cli_message(&output);
            HerdrInstallResult {
                verified: Verification::Failed,
                message: if message.is_empty() {
                    output.status.to_string()
                } else {
                    message
                },
            }
        }
        Err(error) => HerdrInstallResult {
            verified: Verification::Failed,
            message: error.to_string(),
        },
    }
}

fn switch_herdr_layout_internal(home: &Path) -> Result<(), String> {
    let _lock = INSTALL_LOCK.lock().map_err(|error| error.to_string())?;
    if !matches!(
        integration_state(&IntegrationPaths::new(home))?,
        IntegrationState::Installed | IntegrationState::NeedsUpdate
    ) {
        return Err("The SessionHub layout is not installed.".into());
    }
    let cli = find_cli().ok_or("herdr-app could not be found.")?;
    let output = herdr_command(&cli, home)
        .args(["do", "layout.switch", "--name", LAYOUT_NAME])
        .output()
        .map_err(|error| error.to_string())?;
    if output.status.success() {
        return Ok(());
    }
    let message = cli_message(&output);
    Err(if message.is_empty() {
        output.status.to_string()
    } else {
        message
    })
}

#[tauri::command]
pub async fn get_herdr_integration_status() -> Result<HerdrIntegrationStatus, String> {
    get_herdr_integration_status_internal(&herdr_home()?)
}

#[tauri::command]
pub async fn install_herdr_integration() -> Result<HerdrInstallResult, String> {
    install_herdr_integration_internal(&herdr_home()?, &snapshot_file_path()?)
}

#[tauri::command]
pub async fn uninstall_herdr_integration() -> Result<(), String> {
    uninstall_herdr_integration_internal(&herdr_home()?)
}

#[tauri::command]
pub async fn switch_herdr_layout() -> Result<(), String> {
    switch_herdr_layout_internal(&herdr_home()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAIN: &str = r#"{"title":"Herdr","children":[{"children":[{"content":{"mod":"workspace-status","props":{"existing":42},"other":true}}]}]}"#;

    #[test]
    fn resolves_home_in_precedence_order() {
        let home = PathBuf::from("home");
        let xdg = OsString::from("xdg");
        assert_eq!(
            resolve_herdr_home(
                Some("override".into()),
                Some(xdg.clone()),
                Some(home.clone())
            ),
            Some(PathBuf::from("override"))
        );
        assert_eq!(
            resolve_herdr_home(Some("".into()), Some(xdg), Some(home.clone())),
            Some(PathBuf::from("xdg").join("herdr-app"))
        );
        assert_eq!(
            resolve_herdr_home(None, Some("".into()), Some(home.clone())),
            Some(home.join(".config").join("herdr-app"))
        );
    }

    #[test]
    fn updates_only_the_status_block_and_preview() {
        let bytes =
            build_layout(MAIN.as_bytes(), Path::new(r"C:\SessionHub\activity.json")).unwrap();
        let layout: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(layout["title"], "Herdr");
        assert_eq!(layout["preview"], PREVIEW_PATH);
        let content = &layout["children"][0]["children"][0]["content"];
        assert_eq!(content["mod"], MOD_NAME);
        assert_eq!(content["props"]["existing"], 42);
        assert_eq!(
            content["props"]["snapshotPath"],
            "C:/SessionHub/activity.json"
        );
        assert_eq!(content["other"], true);
    }

    #[test]
    fn refuses_invalid_json_and_non_unique_status_blocks() {
        let snapshot = Path::new("snapshot.json");
        assert!(build_layout(b"{", snapshot).is_err());
        assert!(build_layout(b"{}", snapshot)
            .unwrap_err()
            .contains("found 0"));
        let duplicate = format!(r#"{{"children":[{MAIN},{MAIN}]}}"#);
        assert!(build_layout(duplicate.as_bytes(), snapshot)
            .unwrap_err()
            .contains("found 2"));
    }

    struct TestHome(PathBuf);

    impl TestHome {
        fn new(name: &str) -> Self {
            let path =
                env::temp_dir().join(format!("sessionhub-herdr-{}-{name}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TestHome {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn detects_installs_updates_and_removes_managed_files() {
        let home = TestHome::new("lifecycle");
        let paths = IntegrationPaths::new(&home.0);
        let state = || {
            get_herdr_integration_status_internal(&home.0)
                .unwrap()
                .state
        };
        assert_eq!(state(), IntegrationState::NotDetected);
        fs::create_dir(&paths.layouts).unwrap();
        fs::write(&paths.main, MAIN).unwrap();
        let other_layout = paths.layouts.join("other.json");
        fs::write(&other_layout, "other layout").unwrap();
        let other_mod = paths.mods.join("other");
        fs::create_dir_all(&other_mod).unwrap();
        fs::write(other_mod.join("main.js"), "other mod").unwrap();
        assert_eq!(state(), IntegrationState::NotInstalled);

        let snapshot = home.0.join("activity-snapshot.json");
        let install = || write_integration_files(&paths, &snapshot).unwrap();
        install();
        assert_eq!(state(), IntegrationState::Installed);

        for path in [paths.mod_dir.join("quota.js"), paths.preview.clone()] {
            fs::write(path, "modified").unwrap();
            assert_eq!(state(), IntegrationState::NeedsUpdate);
            install();
            assert_eq!(state(), IntegrationState::Installed);
        }
        fs::remove_file(paths.mod_dir.join(MARKER)).unwrap();
        assert_eq!(state(), IntegrationState::NeedsUpdate);
        install();

        let changed_main = format!("{MAIN}\n");
        fs::write(&paths.main, &changed_main).unwrap();
        assert_eq!(state(), IntegrationState::NeedsUpdate);
        install();
        assert_eq!(state(), IntegrationState::Installed);

        uninstall_herdr_integration_internal(&home.0).unwrap();
        assert!(!paths.mod_dir.exists() && !paths.layout.exists() && !paths.preview.exists());
        assert_eq!(state(), IntegrationState::NotInstalled);
        assert_eq!(fs::read_to_string(&paths.main).unwrap(), changed_main);
        assert_eq!(fs::read_to_string(other_layout).unwrap(), "other layout");
        assert_eq!(
            fs::read_to_string(other_mod.join("main.js")).unwrap(),
            "other mod"
        );
    }

    #[test]
    fn invalid_layout_leaves_the_filesystem_untouched() {
        let home = TestHome::new("invalid");
        let paths = IntegrationPaths::new(&home.0);
        fs::create_dir(&paths.layouts).unwrap();
        fs::write(&paths.main, "{}").unwrap();
        assert!(install_herdr_integration_internal(&home.0, Path::new("snapshot.json")).is_err());
        assert!(!paths.mods.exists() && !paths.layout.exists() && !paths.preview.exists());
    }

    #[test]
    fn verification_skips_a_missing_cli() {
        let path = Path::new(".");
        assert_eq!(
            verify_install(None, path, path).verified,
            Verification::Skipped
        );
    }

    #[test]
    fn cli_message_includes_stderr_and_stdout() {
        let output = Output {
            status: std::process::ExitStatus::default(),
            stderr: b" warning\n".to_vec(),
            stdout: b" error details\r\n".to_vec(),
        };
        assert_eq!(cli_message(&output), "warning\nerror details");
        assert_eq!(
            cli_message(&Output {
                stderr: Vec::new(),
                ..output
            }),
            "error details"
        );
    }
}
