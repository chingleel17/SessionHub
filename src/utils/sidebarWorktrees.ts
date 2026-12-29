import type { ProjectGroup, ProjectWorktrees } from "../types";

export type SidebarProjectTree = {
  parent: ProjectGroup;
  children: ProjectGroup[];
};

export function normalizePath(path: string): string {
  return path.replace(/\//g, "\\").toLowerCase();
}

/** 是否位於慣用的 worktree 存放目錄：.worktree、.worktrees 或 .claude/worktrees。 */
export function isInWorktreeFolder(path: string): boolean {
  return /\\(\.worktrees?|\.claude\\worktrees)\\/.test(normalizePath(path));
}

export function normalizePinnedProjectKey(key: string): string {
  const branchSeparator = key.indexOf(":", /^[a-z]:/i.test(key) ? 2 : 0);
  return normalizePath(branchSeparator === -1 ? key : key.slice(0, branchSeparator));
}

function latestSessionTime(project: ProjectGroup): number {
  return project.sessions.reduce((latest, session) => {
    const timestamp = Date.parse(session.updatedAt ?? session.createdAt ?? "");
    return Number.isNaN(timestamp) ? latest : Math.max(timestamp, latest);
  }, -Infinity);
}

/** 補上 Git 查到但沒有 Session 的工作目錄；已有 Session 的專案維持原資料。 */
export function withDiscoveredProjects(projects: ProjectGroup[], discovered: ProjectWorktrees[]): ProjectGroup[] {
  const byKey = new Map(projects.map((project) => [project.key, project]));
  for (const { repoName, mainWorktree, worktrees } of discovered) {
    for (const { path, branch } of worktrees) {
      const key = normalizePath(path);
      if (byKey.has(key)) continue;
      byKey.set(key, {
        key,
        title: repoName,
        pathLabel: path,
        branchLabel: branch,
        gitMainWorktree: mainWorktree,
        sessions: [],
        updatedAtLabel: "",
      });
    }
  }
  return [...byKey.values()];
}

export function buildSidebarProjects(projects: ProjectGroup[]) {
  const byKey = new Map(projects.map((project) => [project.key, project]));
  const groupKeys = new Map<string, string>();
  const trees = new Map<string, SidebarProjectTree>();

  for (const project of projects) {
    const mainPath = project.gitMainWorktree;
    const groupKey = mainPath ? normalizePath(mainPath) : project.key;
    groupKeys.set(project.key, groupKey);
    let tree = trees.get(groupKey);
    if (!tree) {
      const pathLabel = mainPath ?? project.pathLabel;
      const pathParts = pathLabel.split(/[\\/]/).filter(Boolean);
      const parent = byKey.get(groupKey) ?? {
        key: groupKey,
        title: pathParts[pathParts.length - 1] ?? pathLabel,
        pathLabel,
        gitMainWorktree: mainPath,
        sessions: [],
        updatedAtLabel: "",
      };
      byKey.set(groupKey, parent);
      tree = { parent, children: [] };
      trees.set(groupKey, tree);
    }
    if (project.key !== groupKey) tree.children.push(project);
  }

  for (const tree of trees.values()) {
    const timestamps = new Map(tree.children.map((child) => [child.key, latestSessionTime(child)]));
    tree.children.sort((a, b) =>
      (timestamps.get(b.key) ?? -Infinity) - (timestamps.get(a.key) ?? -Infinity)
      || a.key.localeCompare(b.key));
  }
  return { byKey, groupKeys, trees };
}

export function migratePinnedProjectKeys(keys: string[], groupKeys: ReadonlyMap<string, string>): string[] {
  return [...new Set(keys.map((key) => {
    if (groupKeys.has(key)) return groupKeys.get(key) ?? key;
    const normalized = normalizePinnedProjectKey(key);
    return groupKeys.get(normalized) ?? normalized;
  }))];
}

export function sidebarProjectSections(
  { groupKeys, trees }: ReturnType<typeof buildSidebarProjects>,
  pinnedKeys: string[],
  openKeys: string[],
) {
  const pinned = new Set(pinnedKeys);
  const open = new Set(openKeys);
  const pinnedTrees = pinnedKeys.flatMap((key) => {
    const tree = trees.get(key);
    return tree ? [tree] : [];
  });
  const openGroupKeys = new Set(openKeys.map((key) => groupKeys.get(key) ?? key));
  const openTrees = [...openGroupKeys].flatMap((key) => {
    const tree = trees.get(key);
    return tree && !pinned.has(key)
      ? [{ ...tree, children: tree.children.filter((child) => open.has(child.key)) }]
      : [];
  });
  return { pinnedTrees, openTrees };
}

export function reorderOpenProjectGroups(
  openKeys: string[],
  orderedGroups: string[],
  groupKeys: ReadonlyMap<string, string>,
): string[] {
  const repositioned = new Map(orderedGroups.map((key) => [key, [] as string[]]));
  const groupFor = (key: string) => groupKeys.get(key) ?? key;
  for (const key of openKeys) repositioned.get(groupFor(key))?.push(key);
  const orderedKeys = [...repositioned.values()].flat();
  let index = 0;
  return openKeys.map((key) => repositioned.has(groupFor(key)) ? orderedKeys[index++] : key);
}
