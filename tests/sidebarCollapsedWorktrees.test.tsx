import { expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Window } from "happy-dom";
import { Sidebar } from "../src/components/Sidebar";
import { I18nProvider } from "../src/i18n/I18nProvider";
import type { ProjectGroup } from "../src/types";

test("collapsed sidebar hides worktrees, marks the active parent and restores expansion", async () => {
  const browser = new Window({ url: "http://localhost", width: 1280 });
  browser.localStorage.setItem("app-locale", "zh-TW");
  const globals = {
    window: browser,
    document: browser.document,
    localStorage: browser.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(globals)) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const project = (key: string, branchLabel: string): ProjectGroup => ({
    key, title: key, pathLabel: `C:\\${key}`, branchLabel, sessions: [], updatedAtLabel: "",
  });
  const trees = (prefix: string) => [{
    parent: project(`${prefix}-main`, "main"),
    children: [project(`${prefix}-child`, "feature")],
  }];
  const saves: string[][] = [];
  const noop = () => undefined;
  const shell = document.createElement("main");
  document.body.append(shell);
  const root = createRoot(shell);
  const render = (collapsed: boolean, activeView: string) => act(async () => root.render(
    <I18nProvider>
      <Sidebar
        activeView={activeView}
        isSidebarCollapsed={collapsed}
        realtimeStatus="active"
        lastRealtimeSyncAt={null}
        sessionsIsFetching={false}
        pinnedTrees={trees("pinned")}
        openTrees={trees("open")}
        initialExpandedGroups={["pinned-main", "open-main"]}
        worktreeReveal={null}
        onSaveExpandedGroups={async (keys) => { saves.push(keys); }}
        onExpansionError={noop}
        openProjectKeys={["open-main", "open-child"]}
        onNavigate={noop}
        onOpenProject={noop}
        onCloseProject={noop}
        onClearOpenProjects={noop}
        onReorderOpenProjects={noop}
        onReorderPinnedProjects={noop}
        onPinProject={noop}
        onTogglePinProject={noop}
        onOpenProjectFolder={noop}
        onCopyProjectPath={noop}
        onCollapseToggle={noop}
        onRefresh={noop}
        onConfigurePath={noop}
        onRequestProjectPicker={noop}
      />
    </I18nProvider>,
  ));
  const count = (selector: string) => shell.querySelectorAll(selector).length;
  const activeRows = () => [...shell.querySelectorAll(".sidebar-worktree-tree .sidebar-link.active")]
    .map((link) => [link.parentElement!.classList.contains("sidebar-worktree-child"), link.getAttribute("aria-current")]);
  try {
    for (const child of ["pinned-child", "open-child"]) {
      await render(false, child);
      expect(count(".sidebar-worktree-toggle")).toBe(2);
      expect(count(".sidebar-worktree-child")).toBe(2);
      expect(activeRows()).toEqual([[true, "page"]]);

      await render(true, child);
      expect(count(".sidebar-worktree-parent")).toBe(2);
      expect(count(".sidebar-worktree-toggle")).toBe(0);
      expect(count(".sidebar-worktree-children")).toBe(0);
      expect(count(".sidebar-worktree-child")).toBe(0);
      expect(activeRows()).toEqual([[false, "true"]]);
    }

    await render(true, "open-main");
    expect(activeRows()).toEqual([[false, "page"]]);

    await render(false, "open-child");
    expect(count(".sidebar-worktree-child")).toBe(2);
    expect(saves).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
