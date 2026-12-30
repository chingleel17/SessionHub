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
    Node: browser.Node,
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
  const opened: string[] = [];
  let menuOpens = 0;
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
        onOpenProject={(key) => opened.push(key)}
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
        onWorktreeMenuOpen={() => { menuOpens += 1; }}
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

    // 滑鼠停留才彈出選單，移開後關閉。
    const menu = () => document.querySelector<HTMLElement>(".sidebar-worktree-menu");
    const items = () => [...menu()!.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const link = shell.querySelector<HTMLElement>(".sidebar-pinned-section .sidebar-link")!;
    // React 以 pointerover／pointerout 合成 enter／leave。
    const pointer = (name: string) => act(async () => {
      link.dispatchEvent(new browser.PointerEvent(name, { bubbles: true, pointerType: "mouse" }) as unknown as Event);
    });
    const wait = (ms: number) => act(async () => { await Bun.sleep(ms); });
    const key = (target: Element, name: string) => act(async () => {
      target.dispatchEvent(new browser.KeyboardEvent("keydown", { key: name, bubbles: true }) as unknown as Event);
    });
    await pointer("pointerover");
    expect(menu() === null).toBe(true);
    await pointer("pointerout");
    await wait(260);
    expect(menu() === null).toBe(true);

    await pointer("pointerover");
    await wait(260);
    expect(items().map((item) => item.textContent)).toEqual(["main主目錄 · 尚無 session", "feature尚無 session"]);
    expect(menuOpens).toBe(1);
    await pointer("pointerout");
    await wait(260);
    expect(menu() === null).toBe(true);

    // 鍵盤：→ 開啟並移入焦點，Esc 關閉並還原焦點，選取後開啟該工作樹。
    await key(link, "ArrowRight");
    expect(document.activeElement === items()[0]).toBe(true);
    await key(items()[0], "Escape");
    expect(menu() === null).toBe(true);
    expect(document.activeElement === link).toBe(true);
    await key(link, "ArrowRight");
    await act(async () => items()[1].click());
    expect(opened).toEqual(["pinned-child"]);
    expect(menu() === null).toBe(true);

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
