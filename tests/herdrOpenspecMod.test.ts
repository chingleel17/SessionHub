import { describe, expect, mock, test } from "bun:test";
import {
  countTaskProgress,
  defaultArtifact,
  isChangePath,
  isSnapshotChange,
  parseOpenSpecList,
  parseSnapshot,
  ProjectCache,
  resolveChangeAction,
  shouldRefreshArtifact,
  snapshotProject,
  splitTasks,
  syncSpacePanel,
  toggleTask,
} from "../integrations/herdr/sessionhub-openspec/openspec.js";

const GENERATED_AT = "2026-12-02T08:00:00Z";
const CHANGE = {
  name: "sample", completedTasks: 0, totalTasks: 2,
  hasProposal: true, hasDesign: false, hasTasks: true, lastModified: GENERATED_AT,
};

function snapshotJson(root = "D:/Repo", generatedAt = GENERATED_AT) {
  return JSON.stringify({
    version: 1, generatedAt, validitySecs: 120,
    projects: [{ root, changes: [CHANGE] }, { root: `${root}/nested`, changes: [] }],
  });
}

test("快照驗證格式、到期、遠端與最長 Windows 路徑前綴", () => {
  const now = Date.parse(GENERATED_AT);
  const snapshot = parseSnapshot(snapshotJson());
  expect(snapshot?.expiry).toBe(now + 120_000);
  expect(snapshotProject(snapshot, "d:\\REPO\\nested\\src", null, now)?.root).toBe("D:/Repo/nested");
  expect(snapshotProject(snapshot, "d:\\REPO\\src", null, now)?.changes[0]).toMatchObject({
    directory: "D:/Repo/openspec/changes/sample",
    artifacts: { proposal: true, design: false, tasks: true },
  });
  expect(snapshotProject(snapshot, "D:/Repo2", null, now)).toBeNull();
  expect(snapshotProject(snapshot, "D:/Repo", "remote", now)).toBeNull();
  expect(snapshotProject(snapshot, "D:/Repo", null, now + 120_000)).toBeNull();
  expect(parseSnapshot("broken")).toBeNull();
  expect(parseSnapshot(snapshotJson().replace('"version":1', '"version":2'))).toBeNull();
  expect(parseSnapshot(snapshotJson().replace('"name":"sample"', '"name":".."'))).toBeNull();
  expect(parseSnapshot(snapshotJson().replace('"hasTasks":true', '"hasTasks":null'))).toBeNull();
  expect(isSnapshotChange(String.raw`\\?\d:\data\OPENSPEC-SNAPSHOT.json`, "D:/Data/openspec-snapshot.json", "D:/Data")).toBe(true);
  expect(isSnapshotChange("openspec-snapshot.json", "D:/Data/openspec-snapshot.json", "D:/Data")).toBe(true);
  expect(isSnapshotChange("metadata.db", "D:/Data/openspec-snapshot.json", "D:/Data")).toBe(false);
});

test("即時進度按 CLI 計數，包括非互動格式和圍欄列", () => {
  expect(countTaskProgress("- [x] A\n  1) [ X ] B\n+[] C\n* [~] D\n- [A](path)\n- [ ](note)\n```\n- [x] E\n```\n- [ ] F\n"))
    .toEqual({ completedTasks: 3, totalTasks: 7 });
});

test("快照命中時不執行 CLI，勾選立即更新，過期後保留清單直到 CLI 完成", async () => {
  const root = "D:/Repo";
  let cliCalls = 0;
  let cliDone!: () => void;
  const waiting = new Promise<void>((resolve) => { cliDone = resolve; });
  mockHerdr({
    layout: () => ({ id: "openspec-panel" }),
    exec: async () => {
      cliCalls += 1;
      await waiting;
      return { stdout: JSON.stringify({ root: { path: root }, changes: [CHANGE] }) };
    },
    readTextFile: async () => "- [ ] Task A\n- [ ] Task B",
    writeTextFile: async () => {},
  });
  const { default: Panel } = await import("../integrations/herdr/sessionhub-openspec/main.js");
  const panel = new Panel();
  const snapshot = parseSnapshot(snapshotJson(root, new Date().toISOString()))!;
  const scope = {
    key: root, cwd: root, on: null, watch: null, loading: false, pending: false, snapshot, progress: new Map(),
  };
  panel.scope = scope;
  const task = { notify() {} };
  await panel.reload(scope, task);
  expect(panel.source).toBe("snapshot");
  expect(cliCalls).toBe(0);
  panel.selected = panel.project.changes[0];
  panel.tab = "view";
  const artifact = { key: "tasks", source: "- [ ] Task A\n- [ ] Task B" };
  panel.artifact = artifact;
  let write!: Promise<void>;
  panel.writeTask(panel.selected, artifact, 0, {
    ...task,
    spawn(body: (context: typeof task) => Promise<void>) { write = body(task); },
  });
  await write;
  expect(panel.selected?.completedTasks).toBe(1);
  expect(cliCalls).toBe(0);
  await panel.reload(scope, task, []);
  expect(panel.project.changes[0].completedTasks).toBe(1);
  snapshot.expiry = Date.now() - 1;
  const fallback = panel.reload(scope, task);
  await Promise.resolve();
  expect(cliCalls).toBe(1);
  expect(panel.project.changes[0].completedTasks).toBe(1);
  cliDone();
  await fallback;
  expect(panel.source).toBe("cli");
  expect(panel.project.changes[0].completedTasks).toBe(0);
});

test("space 各自記憶面板，切換期間不把尚未更新的版面寫回", () => {
  const initial = { records: {}, spaceId: null, pending: null, action: null };
  const a = syncSpacePanel(initial, "a", false, 0);
  expect(a.records).toEqual({ a: true });
  expect(a.action).toBeNull();
  const b = syncSpacePanel(a, "b", false, 10);
  expect(b.action).toBe("layout.hide");
  expect(syncSpacePanel(b, "b", false, 100)).toBe(b);
  const hidden = syncSpacePanel(b, "b", true, 110);
  expect(hidden.pending).toBeNull();
  const reopened = syncSpacePanel(hidden, "a", true, 120);
  expect(reopened.action).toBe("layout.show");
  expect(syncSpacePanel(reopened, "a", true, 150)).toBe(reopened);
  const shown = syncSpacePanel(reopened, "a", false, 160);
  const bOpened = syncSpacePanel(syncSpacePanel(shown, "b", false, 170), "b", true, 180);
  const bClosed = syncSpacePanel(syncSpacePanel(bOpened, "b", false, 190), "b", true, 200);
  expect(bClosed.records).toEqual({ a: true, b: false });
  expect(syncSpacePanel({ ...initial, records: bClosed.records }, "a", true, 0).action).toBe("layout.show");
});

function mockHerdr(overrides: Record<string, unknown> = {}) {
  mock.module("gpui-kit", () => ({ View: class {}, div() {}, svg() {} }));
  mock.module("gpui-base", () => ({ h_flex() {}, TextView: {}, v_flex() {} }));
  mock.module("herdr", () => ({
    checking: () => false,
    exec() {},
    focused() {},
    layout() {},
    props() {},
    readTextFile() {},
    run() {},
    spaces() {},
    theme() {},
    watchFolder() {},
    window: () => ({ platform: "windows" }),
    writeTextFile() {},
    ...overrides,
  }));
}

describe("Herdr OpenSpec 清單", () => {
  test("採用 CLI 根目錄，依最後修改時間排序並排除封存與非 change 項目", () => {
    const root = "D:\\repo";
    const changes = [
      { name: "old", lastModified: "2026-10-01T00:00:00Z" },
      { name: "archived", archived: true },
      { name: "wrapper", nested: ["another-change"] },
      { name: "new", lastModified: "2026-10-01T08:00:00+02:00" },
    ];
    expect(parseOpenSpecList(JSON.stringify({ root: { path: root }, changes }))).toEqual({
      root,
      changes: [changes[3], changes[0]],
    });
  });

  test("區分沒有 OpenSpec 根目錄與無效 CLI 輸出", () => {
    expect(parseOpenSpecList('{"root":null,"status":[{"code":"no_openspec_root"}]}')).toEqual({
      root: null,
      changes: [],
    });
    expect(() => parseOpenSpecList("command not found")).toThrow();
    expect(() => parseOpenSpecList('{"root":null}')).toThrow();
  });

  test.each([
    [false, false, 0, 0, "待 propose", "propose"],
    [true, false, 0, 2, "可 apply", "apply"],
    [true, true, 0, 0, "可 apply", "apply"],
    [true, true, 1, 2, "進行中 1/2", "apply"],
    [true, true, 2, 2, "可封存", "archive"],
  ])("依 artifact 與任務進度決定指令（%p, %p, %p/%p）", (proposal, tasks, completedTasks, totalTasks, label, action) => {
    expect(resolveChangeAction({ name: "sample", completedTasks, totalTasks, artifacts: { proposal, tasks } })).toEqual({
      label,
      command: `/opsx:${action} sample`,
    });
  });
});

test("根目錄快取跨重載保存、跨機器隔離，並共用同根進行中的讀取", async () => {
  const entries = new Map<string, string>();
  const storage = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
  };
  const root = "D:/Projects/Repo";
  const project = { root, changes: [{ name: "sample", completedTasks: 1 }] };
  const cache = new ProjectCache(storage);
  await cache.load(`${root}/src`, null, async () => project);
  await cache.load(`${root}/tests`, null, async () => project);
  const reloaded = new ProjectCache(storage);
  expect(reloaded.get("d:\\PROJECTS\\REPO\\src", null)).toEqual(project);
  expect(reloaded.get(root, null)).toEqual(project);
  expect(reloaded.get(root, "remote")).toBeNull();
  expect(reloaded.get(`${root}/unknown`, null)).toBeNull();

  let finish!: (project: unknown) => void;
  const first = reloaded.load(`${root}/src`, null, () => new Promise((resolve) => { finish = resolve; }));
  const duplicate = reloaded.load(`${root}/tests`, null, () => { throw new Error("unexpected second CLI"); });
  expect(duplicate).toBe(first);
  await Promise.resolve();
  const updated = { ...project, changes: [{ name: "sample", completedTasks: 2 }] };
  finish(updated);
  await expect(first).resolves.toEqual(updated);
  expect(reloaded.get(root, null)).toEqual(updated);
  await expect(reloaded.load(root, null, async () => { throw new Error("CLI unavailable"); })).rejects.toThrow("CLI unavailable");
  expect(reloaded.get(root, null)).toEqual(updated);
});

test("切回專案在背景讀取前顯示快取，切換同根時保留檢視且不排程 CLI", async () => {
  let cwd = "D:/Other";
  mockHerdr({
    layout: () => ({ id: "openspec-panel" }),
    spaces: () => [{ id: "space", active: true, folder: cwd }],
  });
  const { default: Panel } = await import("../integrations/herdr/sessionhub-openspec/main.js");
  const panel = new Panel();
  const cache = new ProjectCache();
  panel.cache = cache;
  const root = "D:/Repo";
  const project = { root, changes: [{ name: "cached", completedTasks: 1 }] };
  await cache.load(`${root}/src`, null, async () => project);
  let scheduled = 0;
  const cx = { spawn() { scheduled += 1; } };
  panel.updateProject(cx);
  expect(panel.project).toBeNull();
  cwd = `${root}/src`;
  panel.updateProject(cx);
  expect(panel.project).toBe(project);
  expect(scheduled).toBe(2);

  const scope = panel.scope;
  const selected = project.changes[0];
  panel.selected = selected;
  panel.tab = "view";
  cwd = root;
  panel.updateProject(cx);
  expect(panel.scope).toBe(scope);
  expect(panel.selected).toBe(selected);
  expect(panel.tab).toBe("view");
  expect(scheduled).toBe(2);
});

describe("Herdr OpenSpec artifact", () => {
  test("優先顯示 tasks，其次 proposal、design，最後為空", () => {
    expect(defaultArtifact({ tasks: true, proposal: true, design: true })).toBe("tasks");
    expect(defaultArtifact({ proposal: true, design: true })).toBe("proposal");
    expect(defaultArtifact({ design: true })).toBe("design");
    expect(defaultArtifact({})).toBeNull();
  });

  test("判斷 Windows 絕對路徑與監看資料夾的相對路徑", () => {
    const dir = "D:\\Repo\\openspec\\changes";
    expect(isChangePath("d:/repo/openspec/changes/Example/specs/spec.md", dir, "example")).toBe(true);
    expect(isChangePath(".\\Example\\tasks.md", dir, "example")).toBe(true);
    expect(isChangePath("example", dir, "example")).toBe(true);
    expect(isChangePath("example-other/tasks.md", dir, "example")).toBe(false);
    expect(isChangePath("D:/other/example/tasks.md", dir, "example")).toBe(false);
  });

  test("Unix 路徑區分大小寫", () => {
    expect(isChangePath("/repo/openspec/changes/Example/tasks.md", "/repo/openspec/changes", "example")).toBe(false);
  });

  test("外部原子存檔、重新命名與監看批次溢位都會重新讀取已開啟的 artifact", () => {
    const dir = "D:/Repo/openspec/changes";
    expect(shouldRefreshArtifact(["\\\\?\\D:\\REPO\\openspec\\changes\\Sample\\tasks.md.tmp"], dir, "sample")).toBe(true);
    expect(shouldRefreshArtifact(["D:\\Repo\\openspec\\changes\\Sample"], dir, "sample")).toBe(true);
    expect(shouldRefreshArtifact(["d:\\repo\\openspec\\changes"], dir, "sample")).toBe(true);
    expect(shouldRefreshArtifact(null, dir, "sample")).toBe(true);
    expect(shouldRefreshArtifact(["sample-next/tasks.md"], dir, "sample")).toBe(false);
    expect(shouldRefreshArtifact([], dir, "sample")).toBe(false);
    expect(shouldRefreshArtifact(null, dir, null)).toBe(false);
  });
});

describe("Herdr OpenSpec tasks", () => {
  test("拆分 Markdown 與巢狀任務列，保留行號、大寫勾選與行內格式", () => {
    const source = "# Tasks\r\n\r\n- [ ] 第一項\r\n\t  - [X] **子項**\r\n\r\n- 一般條列\r\n";
    expect(splitTasks(source)).toEqual([
      { type: "markdown", lineIndex: 0, text: "# Tasks\n" },
      { type: "task", lineIndex: 2, indent: "", checked: false, text: "第一項" },
      { type: "task", lineIndex: 3, indent: "\t  ", checked: true, text: "**子項**" },
      { type: "markdown", lineIndex: 4, text: "\n- 一般條列\n" },
    ]);
    expect(toggleTask(source, 3)).toEqual({ source: source.replace("[X]", "[ ]") });
  });

  test("只切換指定標記，保留 CRLF、LF、行尾空白與最後一行", () => {
    const source = "前言\r\n- [ ] A [ ]  \n- [ ] B\r\n- [x] C";
    const updated = "前言\r\n- [x] A [ ]  \n- [ ] B\r\n- [x] C";
    expect(toggleTask(source, 1)).toEqual({ source: updated });
    expect(toggleTask(updated, 1)).toEqual({ source });
    expect(toggleTask(source, 3)).toEqual({ source: "前言\r\n- [ ] A [ ]  \n- [ ] B\r\n- [ ] C" });
  });

  test("忽略程式碼區塊中的勾選列，拒絕過期行號", () => {
    const source = "````md\n```\n- [ ] 在範例中\n````\n~~~\n- [X] 也在範例中\n~~~\n- [ ] 真正的任務";
    expect(splitTasks(source)).toEqual([
      { type: "markdown", lineIndex: 0, text: source.split("\n").slice(0, 7).join("\n") },
      { type: "task", lineIndex: 7, indent: "", checked: false, text: "真正的任務" },
    ]);
    for (const lineIndex of [-1, 0, 2, 5, 8]) {
      expect(toggleTask(source, lineIndex)).toEqual({ error: "檔案已更新，請再試一次" });
    }
  });
});

test("首次讀取離開 render；讀取期間再存檔仍會更新 tasks、列表進度與狀態", async () => {
  const root = "D:/Repo";
  const directory = `${root}/openspec/changes/sample`;
  const original = "- [ ] Task A\n- [ ] Task B\n";
  const updated = "- [x] Task A\n- [x] Task B\n";
  let onChange!: (paths: string[]) => void;
  let onNextWatch!: () => void;
  let visible = true;
  let readingFails = false;
  let listCalls = 0;
  let releaseFirstRefresh!: () => void;
  let watchCalls = 0;
  const firstRefresh = new Promise<void>((resolve) => { releaseFirstRefresh = resolve; });
  const nextWatch = new Promise<void>((resolve) => { onNextWatch = resolve; });

  mockHerdr({
    exec: async () => {
      listCalls += 1;
      if (readingFails) throw new Error("CLI unavailable");
      const completedTasks = listCalls - 1;
      if (completedTasks === 1) await firstRefresh;
      return {
        code: 0,
        stdout: JSON.stringify({ root: { path: root }, changes: [{ name: "sample", totalTasks: 2, completedTasks }] }),
      };
    },
    focused: () => ({ terminal: "t4", agent: null }),
    layout: () => ({ id: "openspec-panel", hidden: !visible }),
    readTextFile: async (path: string) => path.endsWith("tasks.md") ? updated : path.endsWith("proposal.md") ? "# Proposal" : null,
    spaces: () => [{ id: "sample-space", active: true, folder: root }],
    watchFolder: () => {
      watchCalls += 1;
      let complete!: (paths: string[]) => void;
      const watch = new Promise<string[]>((resolve) => { complete = resolve; });
      onChange = complete;
      if (watchCalls === 2) onNextWatch();
      return Object.assign(watch, { cancel: () => complete([]) });
    },
  });

  const { default: Panel } = await import("../integrations/herdr/sessionhub-openspec/main.js");
  const startup = new Panel();
  startup.cache = new ProjectCache();
  let inRender = true;
  let finishStartup!: Promise<void>;
  readingFails = true;
  startup.updateProject({
    spawn(body: (task: { sleep: (ms: number) => Promise<void>; notify: () => void }) => Promise<void>) {
      finishStartup = body({
        sleep: async (ms) => {
          if (ms !== 0) visible = false;
        },
        notify: () => {
          if (inRender) throw new Error("cx.notify is forbidden in render");
        },
      });
    },
  });
  const startupScope = startup.scope!;
  expect(listCalls).toBe(0);
  inRender = false;
  await finishStartup;
  expect(startupScope.loading).toBe(false);
  expect(startup.error).toContain("OpenSpec CLI");
  expect(listCalls).toBe(1);
  visible = true;
  readingFails = false;

  const panel = new Panel();
  const scope = { key: root, cwd: root, on: null, watch: null, loading: false, pending: false };
  const selected = { name: "sample", directory, completedTasks: 0, artifacts: { tasks: true } };
  panel.scope = scope;
  panel.project = { root, changes: [selected] };
  panel.tab = "view";
  panel.selected = selected;
  panel.artifact = { key: "tasks", source: original, loading: false, error: null };
  const refreshes: Promise<void>[] = [];
  let onQueued!: () => void;
  const queued = new Promise<void>((resolve) => { onQueued = resolve; });
  const task = {
    sleep: () => new Promise(() => {}),
    notify() {},
    spawn(body: (context: { notify: () => void }) => Promise<void>) {
      refreshes.push(body(task));
      if (scope.pending) onQueued();
    },
  };
  const loop = panel.watchProject(scope, task);
  onChange(["\\\\?\\D:\\REPO\\openspec\\changes\\Sample\\tasks.md.tmp"]);
  try {
    await nextWatch;
    expect(scope.loading).toBe(true);
    onChange(["D:/Repo/openspec/changes/sample/tasks.md"]);
    await queued;
    releaseFirstRefresh();
    await Promise.all(refreshes);
    expect(panel.tab).toBe("view");
    expect(panel.artifact.source).toBe(updated);
    const change = panel.project.changes[0];
    expect(change.completedTasks).toBe(2);
    expect(resolveChangeAction(change)).toEqual({ label: "可封存", command: "/opsx:archive sample" });
  } finally {
    visible = false;
    releaseFirstRefresh();
    onChange([]);
    await loop;
  }
  expect(listCalls).toBe(3);
});

test("指令複製不依賴 agent 焦點，成功提示兩秒，失敗顯示原因", async () => {
  mockHerdr();
  const { default: Panel } = await import("../integrations/herdr/sessionhub-openspec/main.js");
  const panel = new Panel();
  let clipboard = "";
  let duration = 0;
  let unavailable = false;
  const timers: { finish: () => void; task: Promise<void> }[] = [];
  const click = {
    write_to_clipboard(command: string) {
      if (unavailable) throw new Error("clipboard unavailable");
      clipboard = command;
    },
    notify() {},
    spawn(body: (context: { notify: () => void; sleep: (ms: number) => Promise<void> }) => Promise<void>) {
      let finish!: () => void;
      const finished = new Promise<void>((resolve) => { finish = resolve; });
      const task = body({ notify() {}, sleep(ms) { duration = ms; return finished; } });
      timers.push({ finish, task });
    },
  };
  panel.copyCommand("/opsx:apply sample", click);
  expect(clipboard).toBe("/opsx:apply sample");
  expect(panel.copyNotice?.text).toBe("已複製");
  expect(duration).toBe(2_000);

  unavailable = true;
  panel.copyCommand("/opsx:archive sample", click);
  timers[0].finish();
  await timers[0].task;
  expect(panel.copyNotice?.text).toBe("複製失敗：clipboard unavailable");
  timers[1].finish();
  await timers[1].task;
  expect(panel.copyNotice).toBeNull();
});
