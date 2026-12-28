use std::collections::{HashMap, HashSet};
use std::env;
use std::ffi::OsString;
use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::Mutex;

use serde::Serialize;
use serde_json::{json, Value};

use super::activity_snapshot::snapshot_file_path;

const MOD_NAME: &str = "sessionhub-status";
const OPENSPEC_MOD: &str = "sessionhub-openspec";
/// 舊版附帶的 Spaces mod；更新與移除時清掉
const RETIRED_SPACES_MOD: &str = "sessionhub-spaces";
const LAYOUT_NAME: &str = "sessionhub";
const PREVIEW_PATH: &str = "layouts/sessionhub.svg";
const LEGACY_MARKER: &str = ".sessionhub-install.json";
const LAYOUT_TEMPLATE: &str = include_str!("../../../integrations/herdr/layouts/sessionhub.json");
const THEME_FILE: &str = "sessionhub-dracula.json";
const THEME: &str = include_str!("../../../integrations/herdr/themes/sessionhub-dracula.json");
const TABS_ROW: &str = "tabs-row";
const OPENSPEC_TOGGLE: &str = "openspec-toggle";
const OPENSPEC_PANEL: &str = "openspec-panel";
const OPENSPEC_BLOCK: &str = "openspec";
/// 側欄區塊不由 SessionHub 提供；更新時保留使用者選用的 mod
const SIDEBAR_BLOCKS: [&str; 3] = ["spaces", "agents", "sidebar-footer"];
const STATUS_FILES: &[(&str, &str)] = &[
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
const OPENSPEC_FILES: &[(&str, &str)] = &[
    (
        "mod.json",
        include_str!("../../../integrations/herdr/sessionhub-openspec/mod.json"),
    ),
    (
        "openspec.js",
        include_str!("../../../integrations/herdr/sessionhub-openspec/openspec.js"),
    ),
    (
        "main.js",
        include_str!("../../../integrations/herdr/sessionhub-openspec/main.js"),
    ),
    (
        "list-checks.svg",
        include_str!("../../../integrations/herdr/sessionhub-openspec/list-checks.svg"),
    ),
    (
        "refresh.svg",
        include_str!("../../../integrations/herdr/sessionhub-openspec/refresh.svg"),
    ),
];
const MANAGED_MODS: [(&str, &[(&str, &str)]); 2] =
    [(MOD_NAME, STATUS_FILES), (OPENSPEC_MOD, OPENSPEC_FILES)];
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
    home: PathBuf,
    mods: PathBuf,
    mod_dir: PathBuf,
    mod_dirs: [PathBuf; MANAGED_MODS.len()],
    retired_spaces: PathBuf,
    layouts: PathBuf,
    layout: PathBuf,
    preview: PathBuf,
    themes: PathBuf,
    theme: PathBuf,
}

impl IntegrationPaths {
    fn new(home: &Path) -> Self {
        let mods = home.join("mods");
        let layouts = home.join("layouts");
        let themes = home.join("themes");
        Self {
            home: home.to_path_buf(),
            mod_dir: mods.join(MOD_NAME),
            mod_dirs: MANAGED_MODS.map(|(name, _)| mods.join(name)),
            retired_spaces: mods.join(RETIRED_SPACES_MOD),
            layout: layouts.join("sessionhub.json"),
            preview: home.join(PREVIEW_PATH),
            theme: themes.join(THEME_FILE),
            themes,
            mods,
            layouts,
        }
    }

    fn check_managed_paths(&self) -> Result<(), String> {
        for path in [
            &self.mods,
            &self.layouts,
            &self.layout,
            &self.preview,
            &self.themes,
            &self.theme,
            &self.retired_spaces,
        ]
        .into_iter()
        .chain(&self.mod_dirs)
        {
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
        if matches!(
            content.get("mod").and_then(Value::as_str),
            Some(MOD_NAME | "workspace-status")
        ) {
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

fn layout_nodes(node: &Value) -> impl Iterator<Item = &Value> {
    let mut nodes = vec![node];
    std::iter::from_fn(move || {
        let node = nodes.pop()?;
        if let Some(children) = node["children"].as_array() {
            nodes.extend(children.iter().rev());
        }
        Some(node)
    })
}

fn has_tabs(node: &Value) -> bool {
    node["type"] == "block" && node["content"]["mod"] == "tabs"
}

fn has_active_tab(node: &Value) -> bool {
    node["type"] == "block" && node["content"].get("tab").is_some()
}

fn wrap_tabs_block(node: &mut Value) {
    if has_tabs(node) {
        let mut tabs = node.take();
        let mut row = json!({
            "id": TABS_ROW,
            "type": "row",
            "resizable": false,
            "children": []
        });
        if let Some(size) = tabs.get("size") {
            row["size"] = size.clone();
        }
        tabs["size"] = json!({ "weight": 1 });
        row["children"] = json!([
            {
                "id": OPENSPEC_TOGGLE, "type": "block", "size": { "px": 112 },
                "content": { "mod": OPENSPEC_MOD, "props": { "role": "toggle" } }
            },
            tabs
        ]);
        *node = row;
    } else if let Some(children) = node.get_mut("children").and_then(Value::as_array_mut) {
        for child in children {
            wrap_tabs_block(child);
        }
    }
}

fn append_openspec_panel(node: &mut Value, snapshot_path: &str) -> bool {
    let row = node["type"] == "row";
    let Some(children) = node.get_mut("children").and_then(Value::as_array_mut) else {
        return false;
    };
    if row && children.iter().any(has_active_tab) {
        children.push(json!({
            "id": OPENSPEC_PANEL, "type": "column", "hidden": true,
            "size": { "px": 400 }, "min": 360, "max": 720,
            "children": [{
                "id": OPENSPEC_BLOCK, "type": "block",
                "content": { "mod": OPENSPEC_MOD, "props": { "snapshotPath": snapshot_path } }
            }]
        }));
        return true;
    }
    children
        .iter_mut()
        .any(|child| append_openspec_panel(child, snapshot_path))
}

fn build_layout(template: &[u8], snapshot_path: &Path) -> Result<Value, String> {
    let mut layout: Value = serde_json::from_slice(template)
        .map_err(|error| format!("Invalid SessionHub layout template: {error}"))?;
    let openspec_snapshot_path = super::openspec_snapshot::snapshot_path_for(snapshot_path)
        .to_string_lossy()
        .replace('\\', "/");
    let status_snapshot_path = snapshot_path.to_string_lossy().replace('\\', "/");
    let count = replace_status_blocks(&mut layout, &status_snapshot_path);
    if count != 1 {
        return Err(format!(
            "Expected exactly one sessionhub-status or workspace-status block in the SessionHub layout template, found {count}."
        ));
    }
    for id in [TABS_ROW, OPENSPEC_TOGGLE, OPENSPEC_PANEL, OPENSPEC_BLOCK] {
        if layout_nodes(&layout).any(|node| node["id"] == id) {
            return Err(format!(
                "SessionHub layout template already uses the ID {id}."
            ));
        }
    }
    for (label, predicate) in [
        ("tabs", has_tabs as fn(&Value) -> bool),
        ("workspace tab", has_active_tab),
    ] {
        let count = layout_nodes(&layout).filter(|node| predicate(node)).count();
        if count != 1 {
            return Err(format!(
                "Expected exactly one {label} block in the SessionHub layout template, found {count}."
            ));
        }
    }
    if !append_openspec_panel(&mut layout, &openspec_snapshot_path) {
        return Err("The Herdr workspace tab block must be inside a row.".into());
    }
    wrap_tabs_block(&mut layout);
    layout["preview"] = json!(PREVIEW_PATH);
    Ok(layout)
}

fn node_id(node: &Value) -> Option<&str> {
    node["id"].as_str()
}

fn merge_layout(mut layout: Value, installed: &Value) -> Result<Value, String> {
    let mut installed_nodes = HashMap::new();
    for node in layout_nodes(installed) {
        if let Some(id) = node_id(node) {
            if installed_nodes.insert(id, node).is_some() {
                return Err(format!("Duplicate Herdr layout node ID: {id}."));
            }
        }
    }
    let managed_ids = layout_nodes(&layout)
        .filter_map(node_id)
        .map(str::to_owned)
        .collect();
    keep_sidebar_mods(&mut layout, &installed_nodes);
    merge_layout_children(&mut layout, &installed_nodes, &managed_ids)?;
    Ok(layout)
}

fn keep_sidebar_mods(node: &mut Value, installed_nodes: &HashMap<&str, &Value>) {
    let installed = node_id(node)
        .filter(|id| SIDEBAR_BLOCKS.contains(id))
        .and_then(|id| installed_nodes.get(id));
    if let Some(installed) = installed {
        let content = &installed["content"];
        // 舊版由 SessionHub 繪製的側欄區塊已移除，改用範本的 Herdr 內建 mod。
        if content["mod"]
            .as_str()
            .is_some_and(|name| name != RETIRED_SPACES_MOD && name != MOD_NAME)
        {
            node["content"] = content.clone();
            // 各 mod 需要的高度不同，尺寸跟著選用的 mod 保留。
            if let Some(size) = installed.get("size") {
                node["size"] = size.clone();
            }
        }
    }
    if let Some(children) = node.get_mut("children").and_then(Value::as_array_mut) {
        for child in children {
            keep_sidebar_mods(child, installed_nodes);
        }
    }
}

fn merge_layout_children(
    node: &mut Value,
    installed_nodes: &HashMap<&str, &Value>,
    managed_ids: &HashSet<String>,
) -> Result<(), String> {
    let installed_children = node_id(node)
        .and_then(|id| installed_nodes.get(id))
        .and_then(|installed| installed["children"].as_array());
    let Some(children) = node.get_mut("children").and_then(Value::as_array_mut) else {
        return Ok(());
    };
    for child in children.iter_mut() {
        merge_layout_children(child, installed_nodes, managed_ids)?;
    }
    let Some(installed_children) = installed_children else {
        return Ok(());
    };

    // 額外區塊跟著原本在它右側或下方的內建區塊，其餘內建區塊沿用新版範本順序。
    let mut groups = vec![None; children.len()];
    let mut pending = Vec::new();
    for installed in installed_children {
        let mut positions = Vec::new();
        let Some(child) =
            merge_layout_branch(installed, children, managed_ids, &mut positions, false)?
        else {
            continue;
        };
        pending.push(child);
        if let Some(&first) = positions.first() {
            if positions.windows(2).any(|pair| pair[0] + 1 != pair[1]) {
                return Err(format!(
                    "Herdr layout group {} conflicts with the new layout order.",
                    node_id(installed).unwrap_or("(unnamed)")
                ));
            }
            for &position in &positions {
                groups[position] = Some(Vec::new());
            }
            groups[first] = Some(std::mem::take(&mut pending));
        }
    }
    *children = std::mem::take(children)
        .into_iter()
        .zip(groups)
        .flat_map(|(child, group)| group.unwrap_or_else(|| vec![child]))
        .chain(pending)
        .collect();
    Ok(())
}

fn merge_layout_branch(
    installed: &Value,
    children: &[Value],
    managed_ids: &HashSet<String>,
    positions: &mut Vec<usize>,
    wrapped: bool,
) -> Result<Option<Value>, String> {
    if let Some(id) = node_id(installed).filter(|id| managed_ids.contains(*id)) {
        if let Some(position) = children.iter().position(|child| node_id(child) == Some(id)) {
            positions.push(position);
            let mut child = children[position].clone();
            // 包裝區塊可以改變排列方向；內建子節點的原尺寸在此可能不適用。
            if wrapped {
                if let Some(size) = installed.get("size") {
                    child["size"] = size.clone();
                } else if let Some(fields) = child.as_object_mut() {
                    fields.remove("size");
                }
            }
            return Ok(Some(child));
        }
        if wrapped {
            return Err(format!(
                "Herdr layout group contains {id}, which moved in the new layout."
            ));
        }
        // 範本已移動此內建區塊（例如舊版分頁列）；新版位置會依 ID 遞迴處理。
        return Ok(None);
    }
    let mut branch = installed.clone();
    if let Some(children_in_branch) = branch.get_mut("children").and_then(Value::as_array_mut) {
        for child in children_in_branch {
            if let Some(merged) =
                merge_layout_branch(child, children, managed_ids, positions, true)?
            {
                *child = merged;
            }
        }
    }
    Ok(Some(branch))
}

fn matches_json(actual: &[u8], expected: &[u8]) -> bool {
    actual == expected
        || matches!(
            (serde_json::from_slice::<Value>(actual), serde_json::from_slice::<Value>(expected)),
            (Ok(actual), Ok(expected)) if actual == expected
        )
}

fn integration_state(
    paths: &IntegrationPaths,
    snapshot_path: &Path,
) -> Result<IntegrationState, String> {
    if !paths.home.is_dir() {
        return Ok(IntegrationState::NotDetected);
    }
    paths.check_managed_paths()?;
    let Some(layout) = read_optional(&paths.layout)? else {
        return Ok(IntegrationState::NotInstalled);
    };
    if !paths.mod_dir.is_dir() {
        return Ok(IntegrationState::NotInstalled);
    }
    for (dir, (_, files)) in paths.mod_dirs.iter().zip(MANAGED_MODS) {
        for (file, expected) in files {
            if read_optional(&dir.join(file))?.as_deref() != Some(expected.as_bytes()) {
                return Ok(IntegrationState::NeedsUpdate);
            }
        }
    }
    if read_optional(&paths.preview)?.as_deref() != Some(PREVIEW.as_bytes()) {
        return Ok(IntegrationState::NeedsUpdate);
    }
    if !read_optional(&paths.theme)?.is_some_and(|theme| matches_json(&theme, THEME.as_bytes())) {
        return Ok(IntegrationState::NeedsUpdate);
    }
    let expected = build_layout(LAYOUT_TEMPLATE.as_bytes(), snapshot_path)?;
    let Ok(installed) = serde_json::from_slice::<Value>(&layout) else {
        return Ok(IntegrationState::NeedsUpdate);
    };
    if !merge_layout(expected, &installed).is_ok_and(|merged| merged == installed) {
        return Ok(IntegrationState::NeedsUpdate);
    }
    Ok(IntegrationState::Installed)
}

fn get_herdr_integration_status_internal(
    home: &Path,
    snapshot_path: &Path,
) -> Result<HerdrIntegrationStatus, String> {
    let _lock = INSTALL_LOCK.lock().map_err(|error| error.to_string())?;
    Ok(HerdrIntegrationStatus {
        state: integration_state(&IntegrationPaths::new(home), snapshot_path)?,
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

fn remove_dir(path: &Path) -> Result<(), String> {
    match fs::remove_dir_all(path) {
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
    write_integration_files(&paths, LAYOUT_TEMPLATE.as_bytes(), snapshot_path)?;
    Ok(verify_install(find_cli().as_deref(), home, &paths))
}

fn write_integration_files(
    paths: &IntegrationPaths,
    template: &[u8],
    snapshot_path: &Path,
) -> Result<(), String> {
    if !paths.home.is_dir() {
        return Err(format!(
            "Herdr configuration directory not found: {}",
            paths.home.display()
        ));
    }
    paths.check_managed_paths()?;
    let mut layout = build_layout(template, snapshot_path)?;
    let existing_layout = read_optional(&paths.layout)?;
    if let Some(installed) = existing_layout
        .as_deref()
        .and_then(|bytes| serde_json::from_slice::<Value>(bytes).ok())
    {
        layout = merge_layout(layout, &installed)?;
    }
    let mut layout_bytes = serde_json::to_vec_pretty(&layout).map_err(|error| error.to_string())?;
    layout_bytes.push(b'\n');
    let existing_theme = read_optional(&paths.theme)?;
    if existing_theme
        .as_ref()
        .is_some_and(|theme| !matches_json(theme, THEME.as_bytes()))
    {
        return Err(format!(
            "Herdr theme conflict: {} already exists with different content.",
            paths.theme.display()
        ));
    }
    let marker_path = paths.mod_dir.join(LEGACY_MARKER);
    let files: Vec<_> = paths
        .mod_dirs
        .iter()
        .zip(MANAGED_MODS)
        .flat_map(|(dir, (_, files))| {
            files
                .iter()
                .map(move |(file, contents)| (dir.join(file), contents.as_bytes()))
        })
        .collect();
    for (path, _) in &files {
        reject_link(path)?;
    }
    reject_link(&marker_path)?;
    for dir in &paths.mod_dirs {
        fs::create_dir_all(dir).map_err(|error| path_error(dir, error))?;
    }
    for dir in [&paths.layouts, &paths.themes] {
        fs::create_dir_all(dir).map_err(|error| path_error(dir, error))?;
    }
    for (path, contents) in files {
        write_file(&path, contents)?;
    }
    if existing_theme.is_none() {
        write_file(&paths.theme, THEME.as_bytes())?;
    }
    write_file(&paths.preview, PREVIEW.as_bytes())?;
    if !existing_layout.is_some_and(|existing| matches_json(&existing, &layout_bytes)) {
        write_file(&paths.layout, &layout_bytes)?;
    }
    remove_file(&marker_path)?;
    remove_dir(&paths.retired_spaces)?;
    Ok(())
}

fn uninstall_herdr_integration_internal(home: &Path) -> Result<(), String> {
    let _lock = INSTALL_LOCK.lock().map_err(|error| error.to_string())?;
    let paths = IntegrationPaths::new(home);
    paths.check_managed_paths()?;
    let remove_theme =
        read_optional(&paths.theme)?.is_some_and(|theme| matches_json(&theme, THEME.as_bytes()));
    remove_file(&paths.layout)?;
    remove_file(&paths.preview)?;
    for dir in paths.mod_dirs.iter().chain([&paths.retired_spaces]) {
        remove_dir(dir)?;
    }
    if remove_theme {
        remove_file(&paths.theme)?;
    }
    Ok(())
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

fn verify_install(cli: Option<&Path>, home: &Path, paths: &IntegrationPaths) -> HerdrInstallResult {
    let Some(cli) = cli else {
        return HerdrInstallResult {
            verified: Verification::Skipped,
            message: String::new(),
        };
    };
    let mut verified = Verification::Passed;
    let mut messages = Vec::new();
    for (mod_dir, (name, _)) in paths.mod_dirs.iter().zip(MANAGED_MODS) {
        let (passed, message) = match herdr_command(cli, home).arg("check").arg(mod_dir).output() {
            Ok(output) => {
                let passed = output.status.success();
                let message = cli_message(&output);
                let message = if !passed && message.is_empty() {
                    output.status.to_string()
                } else {
                    message
                };
                (passed, message)
            }
            Err(error) => (false, error.to_string()),
        };
        if !passed {
            verified = Verification::Failed;
        }
        if !message.is_empty() {
            messages.push(format!("{name}: {message}"));
        }
    }
    HerdrInstallResult {
        verified,
        message: messages.join("\n"),
    }
}

fn switch_herdr_layout_internal(home: &Path, snapshot_path: &Path) -> Result<(), String> {
    let _lock = INSTALL_LOCK.lock().map_err(|error| error.to_string())?;
    if !matches!(
        integration_state(&IntegrationPaths::new(home), snapshot_path)?,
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
    get_herdr_integration_status_internal(&herdr_home()?, &snapshot_file_path()?)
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
    switch_herdr_layout_internal(&herdr_home()?, &snapshot_file_path()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAIN: &str = r#"{
        "title":"Herdr", "type":"column", "children":[
            {"children":[{"content":{"mod":"workspace-status","props":{"existing":42},"other":true}}]},
            {"id":"tabs", "type":"block", "size":{"px":42}, "window_drag":true, "content":{"mod":"tabs","props":{"sample":true}}},
            {"id":"work-body","type":"row","gap":8,"children":[
                {"id":"main","type":"block","content":{"tab":"active"}},
                {"id":"panel","type":"column","hidden":true}
            ]}
        ]
    }"#;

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
    fn builds_layout_with_status_preview_and_openspec_blocks() {
        let layout =
            build_layout(MAIN.as_bytes(), Path::new(r"C:\SessionHub\activity.json")).unwrap();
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
        let tabs_row = &layout["children"][1];
        assert_eq!(tabs_row["id"], TABS_ROW);
        assert_eq!(tabs_row["size"], json!({ "px": 42 }));
        assert_eq!(tabs_row["resizable"], false);
        let toggle = &tabs_row["children"][0];
        assert_eq!(toggle["id"], OPENSPEC_TOGGLE);
        assert_eq!(
            toggle["content"],
            json!({"mod":OPENSPEC_MOD,"props":{"role":"toggle"}})
        );
        let tabs = &tabs_row["children"][1];
        assert_eq!(tabs["size"], json!({"weight":1}));
        assert_eq!(tabs["window_drag"], true);
        assert_eq!(tabs["content"]["props"]["sample"], true);
        let work = &layout["children"][2];
        assert_eq!(work["gap"], 8);
        assert_eq!(work["children"][1]["id"], "panel");
        let panel = &work["children"][2];
        assert_eq!(panel["id"], OPENSPEC_PANEL);
        assert_eq!(panel["hidden"], true);
        assert_eq!(panel["children"][0]["content"]["mod"], OPENSPEC_MOD);
        assert_eq!(
            panel["children"][0]["content"]["props"]["snapshotPath"],
            "C:/SessionHub/openspec-snapshot.json"
        );
        for id in [TABS_ROW, OPENSPEC_TOGGLE, OPENSPEC_PANEL, OPENSPEC_BLOCK] {
            assert_eq!(
                layout_nodes(&layout)
                    .filter(|node| node["id"] == id)
                    .count(),
                1
            );
        }
    }

    #[test]
    fn sidebar_uses_builtin_mods_and_keeps_user_choices() {
        let build =
            || build_layout(LAYOUT_TEMPLATE.as_bytes(), Path::new("snapshot.json")).unwrap();
        let with_sidebar = |contents: [Value; 3]| {
            fn set(node: &mut Value, id: &str, content: &Value) {
                if node["id"] == id {
                    node["content"] = content.clone();
                    if content["mod"] == "sidebar-footer" {
                        node["size"] = json!({"px":41});
                    }
                }
                for child in node
                    .get_mut("children")
                    .and_then(Value::as_array_mut)
                    .into_iter()
                    .flatten()
                {
                    set(child, id, content);
                }
            }
            let mut layout = build();
            for (id, content) in SIDEBAR_BLOCKS.iter().zip(&contents) {
                set(&mut layout, id, content);
            }
            layout
        };
        let builtin = [
            json!({"mod":"spaces"}),
            json!({"mod":"agents"}),
            json!({"mod":"workspace-chrome","props":{"footer":true}}),
        ];
        assert_eq!(build(), with_sidebar(builtin.clone()));

        let custom = with_sidebar([
            json!({"mod":"spaces-compact"}),
            json!({"mod":"agents-claude-mode"}),
            json!({"mod":"sidebar-footer"}),
        ]);
        assert_eq!(merge_layout(build(), &custom).unwrap(), custom);

        let [_, agents, footer] = builtin;
        let legacy = with_sidebar([
            json!({"mod":RETIRED_SPACES_MOD}),
            agents,
            json!({"mod":MOD_NAME,"props":{"role":"footer"}}),
        ]);
        let migrated = merge_layout(build(), &legacy).unwrap();
        assert_eq!(migrated, build());
        assert!(layout_nodes(&migrated).any(|node| node["content"] == footer));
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
        let missing = IntegrationPaths::new(&home.0.join("missing"));
        let paths = IntegrationPaths::new(&home.0);
        let snapshot = home.0.join("activity-snapshot.json");
        let state = || {
            get_herdr_integration_status_internal(&home.0, &snapshot)
                .unwrap()
                .state
        };
        assert_eq!(
            integration_state(&missing, &snapshot).unwrap(),
            IntegrationState::NotDetected
        );
        assert!(install_herdr_integration_internal(&missing.home, &snapshot).is_err());
        assert!(!missing.home.exists());
        assert_eq!(state(), IntegrationState::NotInstalled);
        fs::create_dir(&paths.layouts).unwrap();
        let other_layout = paths.layouts.join("other.json");
        fs::write(&other_layout, "other layout").unwrap();
        let other_mod = paths.mods.join("spaces-compact");
        fs::create_dir_all(&other_mod).unwrap();
        fs::write(other_mod.join("main.js"), "other mod").unwrap();
        assert_eq!(state(), IntegrationState::NotInstalled);

        let install =
            || write_integration_files(&paths, LAYOUT_TEMPLATE.as_bytes(), &snapshot).unwrap();
        fs::create_dir_all(&paths.mod_dir).unwrap();
        for (file, expected) in STATUS_FILES {
            fs::write(paths.mod_dir.join(file), expected).unwrap();
        }
        let marker = paths.mod_dir.join(LEGACY_MARKER);
        fs::write(&marker, r#"{"mainLayoutSha256":"old-hash"}"#).unwrap();
        fs::write(&paths.layout, LAYOUT_TEMPLATE).unwrap();
        assert_eq!(state(), IntegrationState::NeedsUpdate);

        install();
        assert!(!marker.exists());
        assert_eq!(state(), IntegrationState::Installed);
        assert_eq!(fs::read(&paths.preview).unwrap(), PREVIEW.as_bytes());
        assert_eq!(fs::read(&paths.theme).unwrap(), THEME.as_bytes());
        let layout: Value = serde_json::from_slice(&fs::read(&paths.layout).unwrap()).unwrap();
        assert_eq!(layout["theme"], "sessionhub-dracula");
        for name in ["spaces", "agents", MOD_NAME, OPENSPEC_MOD] {
            assert!(layout_nodes(&layout).any(|node| node["content"]["mod"] == name));
        }
        let status = layout_nodes(&layout)
            .find(|node| node["id"] == "status")
            .unwrap();
        assert_eq!(status["content"]["mod"], MOD_NAME);
        assert_eq!(
            status["content"]["props"]["snapshotPath"],
            snapshot.to_string_lossy().replace('\\', "/")
        );
        assert_eq!(
            integration_state(&paths, Path::new("different.json")).unwrap(),
            IntegrationState::NeedsUpdate
        );
        for id in [TABS_ROW, OPENSPEC_TOGGLE, OPENSPEC_PANEL, OPENSPEC_BLOCK] {
            assert!(layout_nodes(&layout).any(|node| node["id"] == id));
        }
        let openspec_mod = paths.mods.join(OPENSPEC_MOD);
        for (dir, (_, files)) in paths.mod_dirs.iter().zip(MANAGED_MODS) {
            for (file, expected) in files {
                assert_eq!(fs::read(dir.join(file)).unwrap(), expected.as_bytes());
            }
        }
        fs::remove_dir_all(&openspec_mod).unwrap();
        assert_eq!(state(), IntegrationState::NeedsUpdate);
        fs::create_dir(&paths.retired_spaces).unwrap();
        fs::write(paths.retired_spaces.join("main.js"), "retired").unwrap();
        install();
        assert!(!paths.retired_spaces.exists());
        assert_eq!(state(), IntegrationState::Installed);

        for path in [
            paths.mod_dir.join("quota.js"),
            paths.preview.clone(),
            openspec_mod.join("main.js"),
            paths.layout.clone(),
        ] {
            fs::write(path, "modified").unwrap();
            assert_eq!(state(), IntegrationState::NeedsUpdate);
            install();
            assert_eq!(state(), IntegrationState::Installed);
        }
        fs::remove_file(&paths.theme).unwrap();
        assert_eq!(state(), IntegrationState::NeedsUpdate);
        install();

        let reformatted = serde_json::from_str::<Value>(THEME).unwrap().to_string();
        fs::write(&paths.theme, &reformatted).unwrap();
        assert_eq!(state(), IntegrationState::Installed);
        install();
        assert_eq!(fs::read_to_string(&paths.theme).unwrap(), reformatted);
        let main = paths.layouts.join("main.json");
        fs::write(&main, "invalid main layout ignored by SessionHub").unwrap();
        assert_eq!(state(), IntegrationState::Installed);
        fs::write(&marker, "obsolete marker ignored by SessionHub").unwrap();
        assert_eq!(state(), IntegrationState::Installed);

        fs::create_dir(&paths.retired_spaces).unwrap();
        uninstall_herdr_integration_internal(&home.0).unwrap();
        assert!(!paths.mod_dir.exists() && !paths.layout.exists() && !paths.preview.exists());
        assert!(!openspec_mod.exists() && !paths.retired_spaces.exists() && !paths.theme.exists());
        assert_eq!(state(), IntegrationState::NotInstalled);
        assert_eq!(
            fs::read_to_string(main).unwrap(),
            "invalid main layout ignored by SessionHub"
        );
        assert_eq!(fs::read_to_string(other_layout).unwrap(), "other layout");
        assert_eq!(
            fs::read_to_string(other_mod.join("main.js")).unwrap(),
            "other mod"
        );
    }

    #[test]
    fn updates_managed_layout_without_removing_custom_mod_blocks() {
        let home = TestHome::new("custom-layout");
        let paths = IntegrationPaths::new(&home.0);
        let snapshot = home.0.join("activity-snapshot.json");
        let template = LAYOUT_TEMPLATE.as_bytes();
        write_integration_files(&paths, template, &snapshot).unwrap();

        let mut layout: Value = serde_json::from_slice(&fs::read(&paths.layout).unwrap()).unwrap();
        let work_children = layout["children"][1]["children"].as_array_mut().unwrap();
        let mut status = work_children.pop().unwrap();
        status.as_object_mut().unwrap().remove("size");
        let resume = json!({
            "id": "agent-resume", "type": "block", "size": {"px": 170},
            "content": {"mod": "agent-resume"}
        });
        work_children.push(json!({
            "id": "status-row", "type": "row", "size": {"px": 28}, "resizable": false,
            "children": [resume, status]
        }));
        let services = json!({
            "id": "services", "type": "block", "size": {"px": 26},
            "content": {"mod": "agent-proc-services", "props": {"compact": true}}
        });
        let sidebar = layout["children"][0]["children"].as_array_mut().unwrap();
        sidebar.insert(sidebar.len() - 1, services.clone());
        let custom_bytes = serde_json::to_vec(&layout).unwrap();
        fs::write(&paths.layout, &custom_bytes).unwrap();
        let third_party = paths.mods.join("agent-resume");
        fs::create_dir(&third_party).unwrap();
        let third_party_script = third_party.join("main.js");
        fs::write(&third_party_script, "user-installed mod").unwrap();

        assert_eq!(
            integration_state(&paths, &snapshot).unwrap(),
            IntegrationState::Installed
        );
        write_integration_files(&paths, template, &snapshot).unwrap();
        assert_eq!(fs::read(&paths.layout).unwrap(), custom_bytes);

        let new_snapshot = home.0.join("new").join("activity-snapshot.json");
        fs::write(paths.mod_dir.join("main.js"), "outdated").unwrap();
        assert_eq!(
            integration_state(&paths, &new_snapshot).unwrap(),
            IntegrationState::NeedsUpdate
        );
        write_integration_files(&paths, template, &new_snapshot).unwrap();
        let updated: Value = serde_json::from_slice(&fs::read(&paths.layout).unwrap()).unwrap();
        let row = &updated["children"][1]["children"][2];
        assert_eq!(row["id"], "status-row");
        assert_eq!(row["size"], json!({"px": 28}));
        assert_eq!(row["children"][0], resume);
        let status = &row["children"][1];
        assert_eq!(status["id"], "status");
        assert!(status.get("size").is_none());
        assert_eq!(
            status["content"]["props"]["snapshotPath"],
            new_snapshot.to_string_lossy().replace('\\', "/")
        );
        assert_eq!(updated["children"][0]["children"][2], services);
        assert_eq!(
            fs::read_to_string(third_party_script).unwrap(),
            "user-installed mod"
        );
        assert_eq!(
            integration_state(&paths, &new_snapshot).unwrap(),
            IntegrationState::Installed
        );
    }

    #[test]
    fn rejects_ambiguous_custom_layout_before_writing_managed_files() {
        let home = TestHome::new("custom-layout-conflict");
        let paths = IntegrationPaths::new(&home.0);
        let snapshot = home.0.join("activity-snapshot.json");
        let template = LAYOUT_TEMPLATE.as_bytes();
        write_integration_files(&paths, template, &snapshot).unwrap();
        let mut layout: Value = serde_json::from_slice(&fs::read(&paths.layout).unwrap()).unwrap();
        let children = layout["children"][1]["children"].as_array_mut().unwrap();
        let status = children.pop().unwrap();
        let tabs = children.remove(0);
        children.push(json!({
            "id": "custom-group", "type": "column", "children": [tabs, status]
        }));
        let previous = serde_json::to_vec(&layout).unwrap();
        fs::write(&paths.layout, &previous).unwrap();
        let managed_script = paths.mod_dir.join("main.js");
        fs::write(&managed_script, "outdated").unwrap();

        let error = write_integration_files(&paths, template, &snapshot).unwrap_err();
        assert!(error.contains("custom-group"), "{error}");
        assert_eq!(fs::read(&paths.layout).unwrap(), previous);
        assert_eq!(fs::read_to_string(managed_script).unwrap(), "outdated");
    }

    #[test]
    fn preserves_a_conflicting_theme_during_install_and_removal() {
        let home = TestHome::new("theme-conflict");
        let paths = IntegrationPaths::new(&home.0);
        let snapshot = Path::new("snapshot.json");
        write_integration_files(&paths, LAYOUT_TEMPLATE.as_bytes(), snapshot).unwrap();
        fs::write(&paths.theme, r#"{"custom":true}"#).unwrap();
        let previous_layout = fs::read(&paths.layout).unwrap();
        let quota = paths.mod_dir.join("quota.js");
        fs::write(&quota, "old quota").unwrap();
        assert_eq!(
            integration_state(&paths, snapshot).unwrap(),
            IntegrationState::NeedsUpdate
        );
        let error = install_herdr_integration_internal(&home.0, snapshot)
            .err()
            .unwrap();
        assert!(error.contains("theme conflict") && error.contains(THEME_FILE));
        assert_eq!(fs::read(&paths.layout).unwrap(), previous_layout);
        assert_eq!(fs::read_to_string(&quota).unwrap(), "old quota");
        uninstall_herdr_integration_internal(&home.0).unwrap();
        assert_eq!(
            fs::read_to_string(&paths.theme).unwrap(),
            r#"{"custom":true}"#
        );
    }

    #[test]
    fn invalid_layout_leaves_the_filesystem_untouched() {
        let home = TestHome::new("invalid");
        let paths = IntegrationPaths::new(&home.0);
        fs::create_dir(&paths.layouts).unwrap();
        assert!(write_integration_files(&paths, b"{}", Path::new("snapshot.json")).is_err());
        assert!(!paths.mods.exists() && !paths.layout.exists() && !paths.preview.exists());
    }

    #[test]
    fn refuses_missing_or_duplicate_blocks_and_conflicting_ids_before_writing() {
        let home = TestHome::new("layout-conflicts");
        let paths = IntegrationPaths::new(&home.0);
        fs::create_dir(&paths.layouts).unwrap();
        let main: Value = serde_json::from_str(MAIN).unwrap();
        for (layout, expected) in [
            (
                MAIN.replace(r#""mod":"tabs""#, r#""mod":"other""#),
                "tabs block",
            ),
            (
                MAIN.replace(r#""tab":"active""#, r#""other":"active""#),
                "workspace tab block",
            ),
            (
                MAIN.replace(r#""type":"row","gap""#, r#""type":"column","gap""#),
                "inside a row",
            ),
        ] {
            assert!(
                write_integration_files(&paths, layout.as_bytes(), Path::new("snapshot.json"))
                    .unwrap_err()
                    .contains(expected)
            );
        }
        for (node, expected) in [
            (main["children"][1].clone(), "tabs block"),
            (main["children"][2].clone(), "workspace tab block"),
        ] {
            let mut duplicate = main.clone();
            duplicate["children"].as_array_mut().unwrap().push(node);
            let error = write_integration_files(
                &paths,
                duplicate.to_string().as_bytes(),
                Path::new("snapshot.json"),
            )
            .unwrap_err();
            assert!(
                error.contains(expected) && error.contains("found 2"),
                "{error}"
            );
        }
        for id in [TABS_ROW, OPENSPEC_TOGGLE, OPENSPEC_PANEL, OPENSPEC_BLOCK] {
            let mut conflict = main.clone();
            conflict["children"][2]["children"][1]["id"] = json!(id);
            assert!(write_integration_files(
                &paths,
                conflict.to_string().as_bytes(),
                Path::new("snapshot.json")
            )
            .unwrap_err()
            .contains(id));
        }
        assert!(!paths.mods.exists() && !paths.layout.exists() && !paths.preview.exists());
    }

    #[test]
    fn verification_skips_a_missing_cli() {
        let path = Path::new(".");
        assert_eq!(
            verify_install(None, path, &IntegrationPaths::new(path)).verified,
            Verification::Skipped
        );
    }

    #[test]
    fn verification_names_each_mod_when_cli_cannot_run() {
        let home = TestHome::new("verification");
        let result = verify_install(
            Some(&home.0.join("missing-herdr-app")),
            &home.0,
            &IntegrationPaths::new(&home.0),
        );
        assert_eq!(result.verified, Verification::Failed);
        assert!(result.message.contains(MOD_NAME));
        assert!(result.message.contains(OPENSPEC_MOD));
        assert!(result.message.contains(OPENSPEC_MOD));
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
