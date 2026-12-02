function validChangeName(name) {
  return typeof name === "string" && name && name !== "." && name !== ".." && !/[\\/:]/.test(name);
}

export function parseOpenSpecList(stdout) {
  const payload = JSON.parse(stdout);
  if (payload?.root === null && payload.status?.some((entry) => entry.code === "no_openspec_root")) {
    return { root: null, changes: [] };
  }
  if (typeof payload?.root?.path !== "string" || !payload.root.path || !Array.isArray(payload.changes)) {
    throw new Error("Invalid OpenSpec list output");
  }
  const changes = payload.changes
    .filter((change) => !change?.archived && !change?.nested && validChangeName(change?.name))
    .sort((left, right) => (Date.parse(right.lastModified) || 0) - (Date.parse(left.lastModified) || 0));
  return { root: payload.root.path, changes };
}

export function resolveChangeAction({ name, completedTasks, totalTasks, artifacts }) {
  if (!artifacts.proposal) return { label: TEXT.propose, command: `/opsx:propose ${name}` };
  if (!artifacts.tasks || totalTasks === 0) return { label: TEXT.apply, command: `/opsx:apply ${name}` };
  if (completedTasks === totalTasks) return { label: TEXT.archive, command: `/opsx:archive ${name}` };
  return { label: `${TEXT.inProgress} ${completedTasks}/${totalTasks}`, command: `/opsx:apply ${name}` };
}

export function defaultArtifact(artifacts) {
  return ["tasks", "proposal", "design"].find((key) => artifacts[key]) ?? null;
}

export function normalizePath(path) {
  return path.replaceAll("\\", "/")
    .replace(/^\/\/\?\/UNC\//i, "//")
    .replace(/^\/\/\?\/(?=[a-z]:\/)/i, "")
    .replace(/\/+$/, "");
}

function comparablePath(path) {
  const normalized = normalizePath(path);
  return /^(?:[a-z]:|\/\/)/i.test(normalized) ? normalized.toLowerCase() : normalized;
}

export function sameProjectRoot(left, right) {
  return left && right ? comparablePath(left) === comparablePath(right) : left === right;
}

export function changesDirectory(root) {
  return `${normalizePath(root)}/openspec/changes`;
}

export function parseSnapshot(source) {
  try {
    const snapshot = JSON.parse(source);
    const expiry = Date.parse(snapshot?.generatedAt) + snapshot?.validitySecs * 1_000;
    if (snapshot?.version !== 1 || typeof snapshot.generatedAt !== "string"
      || !Number.isSafeInteger(snapshot.validitySecs) || snapshot.validitySecs <= 0
      || !Number.isSafeInteger(expiry) || !Array.isArray(snapshot.projects)) return null;
    const projects = snapshot.projects.map(({ root, changes }) => {
      if (typeof root !== "string" || !/^(?:[a-z]:\/|\/)/i.test(root) || !Array.isArray(changes)) {
        throw new Error("Invalid project");
      }
      return {
        root,
        changes: changes.map(({ name, completedTasks, totalTasks, hasProposal, hasDesign, hasTasks, lastModified }) => {
          if (!validChangeName(name) || !Number.isSafeInteger(completedTasks) || completedTasks < 0
            || !Number.isSafeInteger(totalTasks) || totalTasks < completedTasks
            || [hasProposal, hasDesign, hasTasks].some((value) => typeof value !== "boolean")
            || typeof lastModified !== "string" || !Number.isFinite(Date.parse(lastModified))) {
            throw new Error("Invalid change");
          }
          return {
            name, completedTasks, totalTasks, lastModified,
            artifacts: { proposal: hasProposal, design: hasDesign, tasks: hasTasks },
            directory: `${changesDirectory(root)}/${name}`,
          };
        }),
      };
    });
    return { expiry, projects };
  } catch {
    return null;
  }
}

export function snapshotProject(snapshot, cwd, on, now) {
  if (!snapshot || snapshot.expiry <= now || !cwd || on !== null) return null;
  const path = comparablePath(cwd);
  let best = null;
  let bestLength = -1;
  for (const project of snapshot.projects) {
    const root = comparablePath(project.root);
    if (root.length > bestLength && (path === root || path.startsWith(`${root}/`))) {
      best = project;
      bestLength = root.length;
    }
  }
  return best;
}

export function isSnapshotChange(changedPath, snapshotPath, directory) {
  const changed = comparablePath(changedPath).replace(/^\.\//, "");
  const target = comparablePath(snapshotPath);
  const file = target.slice(target.lastIndexOf("/") + 1);
  const relative = /^(?:[a-z]:|\/\/)/i.test(target) ? changed.toLowerCase() : changed;
  return changed === target || changed === comparablePath(directory) || relative === file;
}

export function syncSpacePanel(state, spaceId, hidden, now) {
  const visible = !hidden;
  const { records, pending } = state;
  const known = Object.hasOwn(records, spaceId);
  if (spaceId !== state.spaceId) {
    const desired = known ? records[spaceId] : state.spaceId === null && visible;
    const action = desired === visible ? null : desired ? "layout.show" : "layout.hide";
    return {
      spaceId,
      records: known ? records : { ...records, [spaceId]: desired },
      pending: action ? { visible: desired, until: now + 1_000 } : null,
      action,
    };
  }
  if (pending && pending.visible !== visible && now < pending.until) return state;
  return {
    spaceId,
    records: known && records[spaceId] === visible ? records : { ...records, [spaceId]: visible },
    pending: null,
    action: null,
  };
}

const CACHE_KEY = "sessionhub-openspec-projects-v1";
const CACHE_LIMIT = 32;
const ALIAS_LIMIT = 128;

function projectKey(path, on) {
  return JSON.stringify([on ?? null, comparablePath(path)]);
}

export class ProjectCache {
  projects = new Map();
  aliases = new Map();
  inFlight = new Map();

  constructor(storage) {
    this.storage = storage;
    try {
      const stored = JSON.parse(storage?.getItem(CACHE_KEY) ?? "null");
      for (const [key, project] of stored?.projects ?? []) {
        if (typeof project?.root === "string" && Array.isArray(project.changes)) this.projects.set(key, project);
      }
      for (const [alias, key] of stored?.aliases ?? []) {
        if (this.projects.has(key)) this.aliases.set(alias, key);
      }
    } catch {
      // 儲存空間不可用或格式不符時，讓面板從 CLI 重新建立快取。
    }
  }

  rootKey(cwd, on) {
    if (!cwd) return null;
    const key = projectKey(cwd, on);
    return this.aliases.get(key) ?? (this.projects.has(key) ? key : null);
  }

  get(cwd, on) {
    return this.projects.get(this.rootKey(cwd, on)) ?? null;
  }

  load(cwd, on, read) {
    const alias = projectKey(cwd, on);
    const key = this.rootKey(cwd, on) ?? alias;
    const current = this.inFlight.get(key);
    if (current) return current;

    const request = Promise.resolve().then(read).then((project) => {
      if (project.root) {
        const root = projectKey(project.root, on);
        this.projects.delete(root);
        this.projects.set(root, project);
        this.aliases.delete(alias);
        this.aliases.set(alias, root);
      } else {
        this.aliases.delete(alias);
        this.projects.delete(alias);
      }
      while (this.projects.size > CACHE_LIMIT) this.projects.delete(this.projects.keys().next().value);
      for (const [cwdKey, root] of this.aliases) {
        if (!this.projects.has(root)) this.aliases.delete(cwdKey);
      }
      while (this.aliases.size > ALIAS_LIMIT) this.aliases.delete(this.aliases.keys().next().value);
      try {
        this.storage?.setItem(CACHE_KEY, JSON.stringify({ projects: [...this.projects], aliases: [...this.aliases] }));
      } catch {
        // 寫入失敗時仍保留本次執行的記憶體快取。
      }
      return project;
    }).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, request);
    return request;
  }
}

export function isChangePath(path, changesDir, name) {
  let dir = normalizePath(changesDir);
  let changed = normalizePath(path).replace(/^\.\//, "");
  if (/^(?:[a-z]:|\/\/)/i.test(dir)) {
    changed = changed.toLowerCase();
    dir = dir.toLowerCase();
    name = name.toLowerCase();
  }
  const changeDir = `${dir}/${name}`;
  return changed === dir || changed === changeDir || changed.startsWith(`${changeDir}/`)
    || changed === name || changed.startsWith(`${name}/`);
}

export function shouldRefreshArtifact(events, changesDir, selectedName) {
  return Boolean(selectedName && (!events || events.some((path) => isChangePath(path, changesDir, selectedName))));
}

const TASK_LINE = /^([ \t]*)- \[([ xX])\] (.*)$/;
const FENCE_LINE = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const CLI_TASK_LINE = /^\s*(?:[-*+]|\d{1,9}[.)])\s*\[(?:\s*([^\]\s]?)\s*\](?![([])|\s+\])/;

export function countTaskProgress(source) {
  let totalTasks = 0;
  let completedTasks = 0;
  for (const line of source.split("\n")) {
    const match = line.match(CLI_TASK_LINE);
    if (!match) continue;
    totalTasks += 1;
    if (match[1]?.toLowerCase() === "x") completedTasks += 1;
  }
  return { completedTasks, totalTasks };
}

function* taskLines(lines) {
  let fence = null;
  for (const [lineIndex, line] of lines.entries()) {
    const boundary = line.match(FENCE_LINE);
    if (fence) {
      if (boundary && boundary[1][0] === fence[0] && boundary[1].length >= fence.length && !boundary[2].trim()) {
        fence = null;
      }
      continue;
    }
    if (boundary && (boundary[1][0] === "~" || !boundary[2].includes("`"))) {
      fence = boundary[1];
      continue;
    }
    const task = line.match(TASK_LINE);
    if (task) yield { type: "task", lineIndex, indent: task[1], checked: task[2] !== " ", text: task[3] };
  }
}

export function splitTasks(source) {
  const lines = source.split(/\r?\n/);
  const sections = [];
  let start = 0;
  for (const task of taskLines(lines)) {
    if (start < task.lineIndex) {
      sections.push({ type: "markdown", lineIndex: start, text: lines.slice(start, task.lineIndex).join("\n") });
    }
    sections.push(task);
    start = task.lineIndex + 1;
  }
  if (start < lines.length) {
    sections.push({ type: "markdown", lineIndex: start, text: lines.slice(start).join("\n") });
  }
  return sections;
}

export function toggleTask(source, lineIndex) {
  const pieces = source.split(/(\r?\n)/);
  for (const task of taskLines(pieces.filter((_piece, index) => index % 2 === 0))) {
    if (task.lineIndex > lineIndex) break;
    if (task.lineIndex !== lineIndex) continue;
    const index = lineIndex * 2;
    const mark = task.indent.length + 3;
    pieces[index] = `${pieces[index].slice(0, mark)}${task.checked ? " " : "x"}${pieces[index].slice(mark + 1)}`;
    return { source: pieces.join("") };
  }
  return { error: TEXT.stale };
}
export const ARTIFACTS = ["proposal", "design", "tasks"];

export const TEXT = {
  title: "OpenSpec",
  snapshotSource: "SessionHub",
  cliSource: "本機掃描",
  list: "列表",
  view: "檢視",
  refresh: "重新整理",
  close: "關閉 OpenSpec 面板",
  loading: "載入中…",
  noRoot: "此資料夾沒有 OpenSpec",
  focusProject: "請聚焦位於 OpenSpec 專案內的終端機",
  noCli: "無法執行 OpenSpec CLI，請確認已安裝且位於 PATH",
  noChanges: "目前沒有進行中的 change",
  noArtifact: "此 change 沒有可檢視的文件",
  unreadableArtifact: "檔案無法讀取或超過大小上限",
  remoteReadOnly: "目前的 Herdr 版本只支援在本機切換任務勾選",
  copyCommand: "複製指令",
  stale: "檔案已更新，請再試一次",
  reloadFailed: "重新讀取失敗",
  writeFailed: "寫入失敗",
  copyFailed: "複製失敗",
  copied: "已複製",
  propose: "待 propose",
  apply: "可 apply",
  archive: "可封存",
  inProgress: "進行中",
};
