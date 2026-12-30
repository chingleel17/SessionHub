import { expect, test } from "bun:test";
import type { ProjectGroup, SessionInfo } from "../src/types";
import { rebuildPinnedProjectOrder } from "../src/utils/reorderPinnedProjects";
import {
  buildSidebarProjects,
  isInWorktreeFolder,
  migratePinnedProjectKeys,
  normalizePath,
  reorderOpenProjectGroups,
  sidebarProjectSections,
  withDiscoveredProjects,
} from "../src/utils/sidebarWorktrees";

const mainPath = "C:/Repos/Shared";
const main = normalizePath(mainPath);

function project(path: string, updatedAt?: string, gitMainWorktree?: string): ProjectGroup {
  const session: SessionInfo = {
    id: path, provider: "copilot", cwd: path, updatedAt, sessionDir: path,
    parseError: false, isArchived: false, tags: [], hasPlan: false, hasEvents: false, sourceReadOnly: false,
  };
  return {
    key: normalizePath(path),
    pathLabel: path,
    title: "Shared",
    gitMainWorktree,
    sessions: [session],
    updatedAtLabel: "",
  };
}

test("groups only confirmed worktrees, with an empty navigable parent and independently sorted children", () => {
  const older = project("D:/older", "2026-04-01T05:00:00Z", mainPath);
  const undated = project("D:/first-alphabetically", undefined, mainPath);
  const latestZ = project("D:/Z-latest", "2026-04-02T02:00:00Z", mainPath);
  const latestA = project("D:/A-latest", "2026-04-02T10:00:00+08:00", mainPath);
  const duplicate = project("E:/Shared");
  const sidebar = buildSidebarProjects([older, latestZ, undated, latestA, duplicate]);

  expect(sidebar.byKey.get(main)).toMatchObject({ title: "Shared", pathLabel: mainPath, sessions: [] });
  expect(sidebar.trees.get(main)?.children).toEqual([latestA, latestZ, older, undated]);
  expect(sidebar.trees.get(duplicate.key)).toEqual({ parent: duplicate, children: [] });
  expect(sidebar.byKey.get(latestA.key)?.sessions).toEqual(latestA.sessions);
  expect(sidebar.byKey.get(latestZ.key)?.sessions).toEqual(latestZ.sessions);
});

test("only paths inside conventional worktree folders are recognized", () => {
  for (const path of ["D:/repo/.worktree/a", "D:\\repo\\.worktrees\\a", "D:/repo/.claude/worktrees/a/src"]) {
    expect(isInWorktreeFolder(path)).toBe(true);
  }
  for (const path of ["D:/repo", "D:/worktrees/a", "D:/repo/.worktree", "D:/repo/.worktree-notes/a", "D:/repo/.claude"]) {
    expect(isInWorktreeFolder(path)).toBe(false);
  }
});

test("an unpinned group lists only opened children; a pinned group lists all known children once", () => {
  const root = project(mainPath);
  const first = project("D:/first", undefined, mainPath);
  const second = project("E:/second", undefined, mainPath);
  const sidebar = buildSidebarProjects([first, second, root]);

  expect(sidebarProjectSections(sidebar, [], [first.key]).openTrees).toEqual([{ parent: root, children: [first] }]);
  expect(sidebarProjectSections(sidebar, [], []).openTrees).toEqual([]);
  expect(sidebarProjectSections(sidebar, [main], [first.key])).toEqual({
    pinnedTrees: [{ parent: root, children: [first, second] }],
    openTrees: [],
  });
  expect(sidebarProjectSections(sidebar, [], [first.key, second.key]).openTrees[0].children).toEqual([first, second]);
});

test("migrates pins in first-seen order and preserves unavailable slots through a whole-group reorder", () => {
  const child = project("D:/external", undefined, mainPath);
  const other = project("C:/other");
  const sidebar = buildSidebarProjects([child, other]);
  const migrated = migratePinnedProjectKeys(
    ["D:/External:feature/path", "E:/hidden", "C:/Other:trunk", "C:/Repos/Shared", "D:/External"],
    sidebar.groupKeys,
  );
  const hidden = normalizePath("E:/hidden");
  expect(migrated).toEqual([main, hidden, other.key]);
  expect(sidebarProjectSections(sidebar, migrated, []).pinnedTrees.map(({ parent }) => parent.key)).toEqual([main, other.key]);
  expect(rebuildPinnedProjectOrder(migrated, [main, other.key], [other.key, main])).toEqual([other.key, hidden, main]);
  const otherChild = project("D:/external-2", undefined, mainPath);
  const grouped = buildSidebarProjects([child, otherChild, other]);
  expect(reorderOpenProjectGroups([child.key, other.key, otherChild.key], [other.key, main], grouped.groupKeys))
    .toEqual([other.key, child.key, otherChild.key]);
});

test("worktrees and folders without sessions join their group; projects with sessions keep their data", () => {
  const root = project(mainPath, "2026-04-01T05:00:00Z", mainPath);
  const projects = withDiscoveredProjects([root], [
    { rootPath: mainPath, repoName: "Shared", mainWorktree: mainPath, worktrees: [
      { path: mainPath, branch: "other" }, { path: "C:/Repos/Shared/.worktree/new", branch: "feature/new" },
    ] },
    { rootPath: "D:/Cloned", repoName: "Cloned", mainWorktree: null, worktrees: [{ path: "D:/Cloned", branch: null }] },
  ]);
  const sidebar = buildSidebarProjects(projects);
  const added = normalizePath("C:/Repos/Shared/.worktree/new");
  const cloned = normalizePath("D:/Cloned");

  expect(sidebar.byKey.get(main)).toBe(root);
  expect(sidebar.trees.get(main)?.children).toMatchObject([{ key: added, branchLabel: "feature/new", sessions: [] }]);
  const pinned = sidebarProjectSections(sidebar, [main, cloned], []).pinnedTrees;
  expect(pinned.map(({ parent, children }) => [parent.key, children.length])).toEqual([[main, 1], [cloned, 0]]);
  expect(sidebarProjectSections(sidebar, [], [main]).openTrees[0].children).toEqual([]);
});
