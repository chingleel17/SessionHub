import { View, div, svg } from "gpui-kit";
import { h_flex, TextView, v_flex } from "gpui-base";
import { checking, exec, focused, layout, props, readTextFile, run, spaces, theme, watchFolder, window as appWindow, writeTextFile } from "herdr";
import { ARTIFACTS, defaultArtifact, normalizePath, parseOpenSpecList, ProjectCache, resolveChangeAction, shouldRefreshArtifact, splitTasks, TEXT, toggleTask } from "./openspec.js";

const PANEL_ID = "openspec-panel";
const LIST_ARGS = ["list", "--json"];
const FALLBACK_MS = 30_000;
const FONT_SIZE = { body: 13, control: 12, detail: 11 };
let projectCache;

function getProjectCache() {
  let storage;
  try {
    storage = localStorage;
  } catch {
    // Herdr 儲存空間不可用時，仍可用記憶體快取。
  }
  return projectCache ??= new ProjectCache(storage);
}

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

async function loadProject(cwd, on) {
  const result = !on && appWindow()?.platform === "windows"
    ? await exec("cmd.exe", ["/d", "/s", "/c", "openspec", ...LIST_ARGS], { cwd, on })
    : await exec("openspec", LIST_ARGS, { cwd, on });
  const project = parseOpenSpecList(result.stdout);
  if (!project.root) return project;
  project.changes = await Promise.all(project.changes.map(async (change) => {
    const directory = `${normalizePath(project.root)}/openspec/changes/${change.name}`;
    const entries = await Promise.all(ARTIFACTS.map(async (key) => [
      key, (await readTextFile(`${directory}/${key}.md`, { on })) !== null,
    ]));
    return { ...change, directory, artifacts: Object.fromEntries(entries) };
  }));
  return project;
}

function panelVisible() {
  const panel = findNode(layout(), PANEL_ID);
  return Boolean(panel && !panel.hidden);
}

export default class SessionHubOpenSpec extends View {
  scope = null;
  project = null;
  error = null;
  tab = "list";
  selected = null;
  artifact = null;
  writing = new Set();
  notice = null;
  copyNotice = null;

  copyCommand(command, cx) {
    let text = TEXT.copied;
    let duration = 2_000;
    try {
      cx.write_to_clipboard(command);
    } catch (error) {
      text = `${TEXT.copyFailed}：${error.message ?? error}`;
      duration = 8_000;
    }
    const notice = { text };
    this.copyNotice = notice;
    cx.notify();
    cx.spawn(async (task) => {
      await task.sleep(duration);
      if (this.copyNotice === notice) {
        this.copyNotice = null;
        task.notify();
      }
    });
  }

  updateProject(cx) {
    if (checking()) return;
    if (!panelVisible()) {
      this.scope?.watch?.cancel();
      this.scope = null;
      return;
    }
    const space = spaces().find((item) => item.active);
    const focus = focused();
    const cwd = (focus?.space === space?.id && focus?.cwd) || space?.folder;
    const on = space?.machine ?? null;
    const key = JSON.stringify([cwd, on]);
    if (key === this.scope?.key) return;
    const cache = this.cache ??= getProjectCache();
    const rootKey = cache.rootKey(cwd, on);
    if (rootKey && rootKey === this.scope?.rootKey) {
      this.scope.key = key;
      this.scope.cwd = cwd;
      return;
    }
    this.scope?.watch?.cancel();
    const scope = { key, cwd, on, rootKey, watch: null, loading: false, pending: false };
    this.scope = scope;
    this.project = cache.get(cwd, on);
    this.error = null;
    this.tab = "list";
    this.selected = null;
    this.artifact = null;
    this.notice = null;
    this.copyNotice = null;
    if (!cwd) {
      this.project = { root: null, changes: [] };
      return;
    }
    cx.spawn(async (task) => {
      // spawn 會同步執行到第一次 await；等這次 render 結束後才能通知重繪。
      await task.sleep(0);
      await this.reload(scope, task);
      await this.watchProject(scope, task);
    });
  }

  isActive(scope) {
    return Boolean(scope && this.scope === scope && panelVisible());
  }

  async watchProject(scope, task) {
    let fallback = task.sleep(FALLBACK_MS).then(() => null);
    try {
      while (this.isActive(scope)) {
        const dir = this.project?.root && `${normalizePath(this.project.root)}/openspec/changes`;
        let events = null;
        try {
          if (dir && !scope.on) {
            scope.watch ??= watchFolder(dir);
            events = await Promise.race([scope.watch, fallback]);
            if (events !== null) {
              scope.watch.cancel();
              scope.watch = null;
              if (events.length === 0 && this.isActive(scope)) {
                const currentDir = this.project?.root && `${normalizePath(this.project.root)}/openspec/changes`;
                if (currentDir !== dir) continue;
                events = await fallback;
              }
            }
          } else {
            await fallback;
          }
        } catch {
          scope.watch?.cancel();
          scope.watch = null;
          events = await fallback;
        }
        if (!this.isActive(scope)) break;
        if (events === null) fallback = task.sleep(FALLBACK_MS).then(() => null);
        // 監看不等待 CLI；讀取期間收到的事件會要求補跑一次。
        task.spawn((refresh) => this.reload(scope, refresh, events, true));
      }
    } finally {
      scope.watch?.cancel();
      scope.watch = null;
      if (this.scope === scope) this.scope = null;
    }
  }

  async reload(scope, task, events = null, queue = false) {
    if (!scope?.cwd || !this.isActive(scope)) return;
    if (scope.loading) {
      if (queue) scope.pending = true;
      return;
    }
    scope.loading = true;
    try {
      task.notify();
      do {
        scope.pending = false;
        try {
          const cache = this.cache ??= getProjectCache();
          const { cwd, on } = scope;
          const project = await cache.load(cwd, on, () => loadProject(cwd, on));
          if (!this.isActive(scope)) return;
          scope.rootKey = project.root ? cache.rootKey(project.root, on) : null;
          await this.applyProject(project, scope, events);
          this.error = null;
        } catch {
          if (this.isActive(scope)) this.error = this.project?.root ? TEXT.reloadFailed : TEXT.noCli;
        }
        events = null;
      } while (scope.pending && this.isActive(scope));
    } finally {
      scope.loading = false;
      if (this.scope === scope) task.notify();
    }
  }

  async applyProject(project, scope, events) {
    const sameRoot = project.root === this.project?.root;
    this.project = project;
    if (!sameRoot) scope.watch?.cancel();
    this.selected = sameRoot && this.selected
      ? project.changes.find((change) => change.name === this.selected.name) ?? null
      : null;
    if (!this.selected) {
      this.artifact = null;
      this.tab = "list";
      return;
    }
    const dir = `${normalizePath(project.root)}/openspec/changes`;
    if (this.tab === "view" && shouldRefreshArtifact(events, dir, this.selected.name)) {
      const key = this.artifact?.key;
      if (!key || !this.selected.artifacts[key]) {
        const next = defaultArtifact(this.selected.artifacts);
        this.artifact = next ? { key: next, source: null, loading: true, error: null } : null;
      }
      await this.readArtifact(this.selected, scope);
    }
  }

  async readArtifact(change, scope) {
    const artifact = this.artifact;
    if (!artifact || !change || !this.isActive(scope)) return;
    const path = `${change.directory}/${artifact.key}.md`;
    if (this.writing.has(path)) return;
    const revision = (artifact.revision ?? 0) + 1;
    artifact.revision = revision;
    let source = null;
    try {
      source = await readTextFile(path, { on: scope.on });
    } catch {
      // 讀取失敗時保留前次的內容。
    }
    if (this.isActive(scope) && this.artifact === artifact && artifact.revision === revision) {
      artifact.loading = false;
      artifact.error = source === null ? TEXT.unreadableArtifact : null;
      if (source !== null) artifact.source = source;
    }
  }

  writeTask(change, artifact, lineIndex, cx) {
    const scope = this.scope;
    const path = `${change.directory}/tasks.md`;
    if (checking() || !this.isActive(scope) || scope.on || this.artifact !== artifact || this.writing.has(path)) return;
    const source = artifact.source;
    const next = toggleTask(source, lineIndex);
    if (next.error) {
      this.notice = next.error;
      cx.notify();
      return;
    }
    this.writing.add(path);
    artifact.revision = (artifact.revision ?? 0) + 1;
    this.notice = null;
    cx.notify();
    cx.spawn(async (task) => {
      try {
        await writeTextFile(path, next.source, source);
        artifact.source = next.source;
      } catch (error) {
        if (this.scope !== scope) return;
        if (String(error).includes("The file changed outside Herdr.")) {
          this.notice = TEXT.stale;
          try {
            artifact.source = await readTextFile(path);
          } catch {
            artifact.source = null;
          }
          artifact.error = artifact.source === null ? TEXT.unreadableArtifact : null;
        } else {
          this.notice = `${TEXT.writeFailed}：${error.message ?? error}`;
          return;
        }
      } finally {
        this.writing.delete(path);
        task.notify();
      }
      await this.reload(scope, task, null, true);
    });
  }

  selectArtifact(change, key, cx) {
    this.selected = change;
    const artifact = key ? { key, source: null, loading: true, error: null } : null;
    this.artifact = artifact;
    this.tab = "view";
    cx.notify();
    if (!artifact) return;
    const scope = this.scope;
    cx.spawn(async (task) => {
      await this.readArtifact(change, scope);
      if (this.isActive(scope)) task.notify();
    });
  }

  renderTabs(colors) {
    return h_flex().flex_none().px(12).gap(12).h(34).border_b(1).border_color(colors.border)
      .children([["list", TEXT.list], ["view", TEXT.view]].map(([tab, title]) => {
        const active = tab === this.tab;
        const enabled = tab === "list" || Boolean(this.selected);
        return div().id(`openspec-${tab}`).h_full().flex().items_center().px(4).border_b(2)
          .border_color(active ? colors.accent : colors.chrome)
          .text_size(FONT_SIZE.control)
          .text_color(active ? colors.accent : enabled ? colors.muted : colors.dim)
          .when(enabled, (button) => button.cursor_pointer().on_click((_event, cx) => {
            this.tab = tab;
            cx.notify();
            if (tab === "view") {
              const scope = this.scope;
              cx.spawn(async (task) => {
                await this.readArtifact(this.selected, scope);
                if (this.isActive(scope)) task.notify();
              });
            }
          }))
          .child(title);
      }));
  }

  renderChange(change, colors) {
    const { label, command } = resolveChangeAction(change);
    const { completedTasks, totalTasks, name } = change;
    const progress = totalTasks > 0 ? Math.min(1, completedTasks / totalTasks) : 0;
    const track = div().flex_1().h(4).rounded(2).overflow_hidden().bg(colors.border)
      .when(progress > 0, (bar) => bar.child(div().h_full().w(`${progress * 100}%`).bg(colors.accent)));
    return v_flex().flex_none().gap(7).py(10).border_b(1).border_color(colors.border)
      .child(div().id(`change-${name}`).text_size(FONT_SIZE.body).font_weight(650).cursor_pointer()
        .hover((title) => title.text_color(colors.accent))
        .on_click((_event, cx) => this.selectArtifact(change, defaultArtifact(change.artifacts), cx)).child(name))
      .child(h_flex().gap(8).items_center().child(track)
        .child(div().flex_none().text_size(FONT_SIZE.detail).text_color(colors.muted).child(`${completedTasks}/${totalTasks}`)))
      .child(h_flex().gap(8).justify_between().items_center()
        .child(div().px(6).py(2).rounded(4).bg(colors.surface).text_size(FONT_SIZE.control).text_color(colors.muted).child(label))
        .child(div().id(`copy-${name}`).px(6).py(2).rounded(4).text_color(colors.accent)
          .text_size(FONT_SIZE.control)
          .tooltip(`${TEXT.copyCommand}：${command}`).bg(colors.surface).cursor_pointer()
          .hover((item) => item.bg(colors.hover))
          .on_click((_event, cx) => this.copyCommand(command, cx))
          .child(command.split(" ")[0])));
  }

  renderList(colors) {
    const list = v_flex().id("openspec-changes").flex_1().min_h(0).overflow_y_scroll().px(12);
    if (!this.project && !this.error) {
      return list.children([0, 1, 2].map(() => v_flex().flex_none().gap(8).py(12)
        .border_b(1).border_color(colors.border)
        .child(div().w("55%").h(13).rounded(3).bg(colors.surface))
        .child(div().w("85%").h(4).rounded(2).bg(colors.surface))
        .child(div().w("35%").h(15).rounded(3).bg(colors.surface))));
    }
    if (!this.project?.root) return list;
    return this.project.changes.length
      ? list.children(this.project.changes.map((change) => this.renderChange(change, colors)))
      : list.child(div().py(12).text_size(FONT_SIZE.detail).text_color(colors.muted).child(TEXT.noChanges));
  }

  renderTasks(change, artifact, colors) {
    const sections = splitTasks(artifact.source);
    const canWrite = !this.scope?.on && !this.writing.has(`${change.directory}/tasks.md`);
    return v_flex().id(`tasks-scroll-${change.name}`).flex_1().min_h(0).overflow_y_scroll().px(12).py(8)
      .when(Boolean(this.scope?.on), (list) => list.child(div().pb(6).text_size(FONT_SIZE.detail).text_color(colors.muted).child(TEXT.remoteReadOnly)))
      .children(sections.filter((section) => section.type === "task" || section.text.trim()).map((section) => {
        const id = `${change.name}-${section.lineIndex}`;
        const markdown = TextView.markdown(`markdown-${id}`, section.text)
          .text_size(FONT_SIZE.body).raw_html(false).scrollable(false);
        if (section.type === "markdown") return v_flex().flex_none().child(markdown);
        const indent = Math.min(6, section.indent.replaceAll("\t", "    ").length) * 5;
        return h_flex().flex_none().items_start().gap(7).pl(indent)
          .child(div().id(`task-${id}`).flex_none().size(15).mt(3).rounded(3).border_1()
            .border_color(canWrite ? colors.muted : colors.dim)
            .flex().items_center().justify_center().text_size(FONT_SIZE.detail)
            .when(canWrite, (box) => box.cursor_pointer().hover((button) => button.border_color(colors.accent))
              .on_click((_event, cx) => this.writeTask(change, artifact, section.lineIndex, cx)))
            .when(section.checked, (box) => box.bg(colors.accent).text_color(colors.accent_foreground).child("✓")))
          .child(v_flex().flex_1().min_w(0).child(markdown));
      }));
  }

  renderArtifact(colors) {
    const change = this.selected;
    const artifact = this.artifact;
    const message = (text) => div().p(12).text_size(FONT_SIZE.detail).text_color(colors.muted).child(text);
    const view = v_flex().flex_1().min_h(0)
      .child(v_flex().flex_none().px(12).py(8).gap(7).border_b(1).border_color(colors.border)
        .child(div().font_weight(650).child(change.name))
        .child(h_flex().gap(5).children(ARTIFACTS.map((key) => {
          const available = change.artifacts[key];
          return div().id(`artifact-${key}`).px(7).py(3).rounded(4)
            .text_size(FONT_SIZE.control)
            .text_color(artifact?.key === key ? colors.accent : available ? colors.muted : colors.dim)
            .when(artifact?.key === key, (chip) => chip.bg(colors.selected))
            .when(available, (chip) => chip.cursor_pointer().hover((button) => button.bg(colors.hover))
              .on_click((_event, cx) => this.selectArtifact(change, key, cx)))
            .child(key);
        }))));
    if (!artifact) return view.child(message(TEXT.noArtifact));
    if (artifact.loading) return view.child(message(TEXT.loading));
    if (artifact.error) view.child(message(artifact.error));
    if (artifact.source === null) return view;
    if (artifact.key === "tasks") return view.child(this.renderTasks(change, artifact, colors));
    return view.child(v_flex().flex_1().min_h(0).px(12).py(8)
      .child(TextView.markdown(`artifact-${change.name}-${artifact.key}`, artifact.source)
        .size_full().text_size(FONT_SIZE.body).selectable(true).scrollable(true).raw_html(false)));
  }

  renderPanel(cx) {
    this.updateProject(cx);
    const colors = theme();
    const projectName = this.project?.root && normalizePath(this.project.root).split("/").at(-1);
    const loading = Boolean(this.scope?.loading);
    const refreshIcon = svg("mods/sessionhub-openspec/refresh.svg").size(14)
      .when(loading, (icon) => icon.spin(750));
    return v_flex().size_full().min_h(0).bg(colors.chrome).text_color(colors.foreground).text_size(FONT_SIZE.body)
      .child(h_flex().flex_none().px(12).h(42).gap(8).items_center().border_b(1).border_color(colors.border)
        .child(div().flex_1().min_w(0).overflow_hidden().font_weight(650).child(projectName || TEXT.title))
        .child(div().id("refresh-openspec").p(5).rounded(5).tooltip(TEXT.refresh)
          .text_color(loading ? colors.accent : colors.muted)
          .when(!loading && Boolean(this.scope?.cwd), (button) => button.cursor_pointer().hover((item) => item.bg(colors.hover))
            .on_click((_event, cx) => {
              const scope = this.scope;
              cx.spawn((task) => this.reload(scope, task));
            }))
          .child(refreshIcon))
        .child(div().id("close-openspec").px(8).py(4).rounded(5).cursor_pointer().text_color(colors.muted).tooltip(TEXT.close)
          .hover((button) => button.bg(colors.hover))
          .on_click(() => {
            this.scope?.watch?.cancel();
            this.scope = null;
            run("layout.hide", { id: PANEL_ID });
          })
          .child("×")))
      .child(this.renderTabs(colors))
      .when(Boolean(this.error), (panel) => panel.child(div().p(12).text_size(FONT_SIZE.detail).text_color(colors.muted).child(this.error)))
      .when(Boolean(this.project && !this.project.root), (panel) => panel
        .child(v_flex().p(12).gap(4).text_size(FONT_SIZE.detail).child(TEXT.noRoot)
          .child(div().text_color(colors.muted).child(TEXT.focusProject))))
      .child(this.tab === "view" && this.selected ? this.renderArtifact(colors) : this.renderList(colors))
      .when(Boolean(this.notice || this.copyNotice), (panel) => panel.child(div().flex_none().p(10).border_t(1)
        .border_color(colors.border).text_size(FONT_SIZE.detail).text_color(colors.muted).child(this.copyNotice?.text ?? this.notice)));
  }

  render(cx) {
    if (props()?.role !== "toggle") return this.renderPanel(cx);
    const colors = theme();
    const panel = findNode(layout(), PANEL_ID);
    const selected = Boolean(panel && !panel.hidden);
    return h_flex().size_full().px(8).items_center().bg(colors.chrome)
      .child(h_flex().id("openspec-toggle").px(8).h(28).gap(6).rounded(5)
        .items_center().cursor_pointer().text_size(FONT_SIZE.control).text_color(selected ? colors.accent : colors.muted)
        .when(selected, (button) => button.bg(colors.border))
        .hover((button) => button.bg(colors.border))
        .on_click(() => run("layout.toggle", { id: PANEL_ID }))
        .child(svg("mods/sessionhub-openspec/list-checks.svg").size(14))
        .child(TEXT.title));
  }
}
