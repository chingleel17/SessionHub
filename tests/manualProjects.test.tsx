import { expect, test } from "bun:test";
import { QueryClientProvider } from "@tanstack/react-query";
import { mockIPC } from "@tauri-apps/api/mocks";
import DOMPurify from "dompurify";
import { act } from "react";
import App from "../src/App";
import { I18nProvider } from "../src/i18n/I18nProvider";
import type { ProjectWorktrees } from "../src/types";
import { normalizePath } from "../src/utils/sidebarWorktrees";
import { createAppQueryClient } from "../src/utils/createAppQueryClient";
import { withInteractionDom } from "./interactionWorkloadDom";

test("選取器可搜尋、隱藏專案，選擇資料夾後直接開啟，並還原沒有 Session 的釘選", async () => {
  const repo = (path: string, repoName: string, linked: string[] = []): ProjectWorktrees => ({
    rootPath: path, repoName, mainWorktree: path,
    worktrees: [{ path, branch: "main" }, ...linked.map((child) => ({ path: child, branch: "feature/new" }))],
  });
  const repos = new Map([
    ["D:/Pinned", repo("D:/Pinned", "Pinned", ["D:/Pinned/.worktree/new"])],
    ["D:/Cloned", repo("D:/Cloned", "Cloned")],
    ...["D:/Alpha", "D:/Beta", "D:/Beta/.worktrees/linked", "D:/Gone", "C:/Temp/job"].map((path) => [path, repo(path, path.split("/").pop()!)] as const),
  ]);
  const client = createAppQueryClient();
  const saved: unknown[] = [];
  let picked: string | null = null;
  const originalSanitize = DOMPurify.sanitize;
  const settle = () => act(async () => { await Bun.sleep(20); });

  try {
    await withInteractionDom(async (root, container) => {
      DOMPurify.sanitize = DOMPurify(window).sanitize;
      mockIPC((command, args) => {
        switch (command) {
          case "get_settings":
            return { copilotRoot: "", opencodeRoot: "", codexRoot: "", enabledProviders: ["copilot"],
              showArchived: false, analyticsPanelCollapsed: true, showStatusBar: false,
              pinnedProjects: [normalizePath("D:/Pinned")], manualProjects: [...repos.keys()].filter((path) => path !== "D:/Cloned"),
              hiddenProjects: [normalizePath("D:/Cloned")] };
          case "get_sessions_cached": return [];
          case "get_sessions": return { sessions: [], analyticsRevision: 1, failedProviders: [], hasSnapshot: true };
          case "list_project_worktrees":
            return (args as { paths: string[] }).paths.flatMap((path) => repos.get(path) ?? []);
          case "get_project_path_states": return { missing: ["D:/Gone"], temporary: ["C:/Temp/job"] };
          case "plugin:dialog|open": return picked;
          case "save_sidebar_preferences": saved.push(args); return null;
          case "get_all_session_stats": return {};
          case "get_provider_quota":
          case "get_quota_snapshots":
          case "get_session_activity_statuses": return [];
          case "get_reset_credit_automation_status": return null;
          default: return true;
        }
      }, { shouldMockEvents: true });

      await act(async () => root.render(<QueryClientProvider client={client}><I18nProvider><App /></I18nProvider></QueryClientProvider>));
      for (let i = 0; i < 4; i++) await settle();
      const labels = (selector: string) =>
        [...container.querySelectorAll(`${selector} .sidebar-worktree-parent .sidebar-pinned-item-label`)].map((label) => label.textContent);
      expect(labels(".sidebar-pinned-section")).toEqual(["Pinned"]);
      expect(container.querySelectorAll(".sidebar-worktree-toggle").length).toBe(1);

      await act(async () => container.querySelector<HTMLButtonElement>(".sidebar-project-new")!.click());
      await settle();
      const browse = async (path: string | null) => {
        picked = path;
        await act(async () => container.querySelector<HTMLButtonElement>(".project-picker-toolbar button")!.click());
        for (let i = 0; i < 3; i++) await settle();
      };
      const candidates = () => [...container.querySelectorAll(".project-picker-item strong")].map((title) => title.textContent).sort();
      // react-dom 在建立 DOM 前就已載入，不會監聽 input 事件，因此直接呼叫元件的 onChange。
      const search = (value: string) => act(async () => {
        const input = container.querySelector(".project-picker-toolbar input") as unknown as Record<string, { onChange: (event: unknown) => void }>;
        const propsKey = Object.keys(container.querySelector("button")!).find((key) => key.startsWith("__reactProps$"))!;
        input[propsKey].onChange({ target: { value } });
      });
      const toggleShowHidden = () => act(async () =>
        container.querySelector<HTMLInputElement>(".project-picker-hidden-toggle input")!.click());

      // 暫存、已刪除與 worktree 存放目錄預設不顯示。
      expect(candidates()).toEqual(["Alpha", "Beta"]);
      await search("d:/ALPHA main");
      expect(candidates()).toEqual(["Alpha"]);
      await act(async () => container.querySelector<HTMLButtonElement>(".project-picker-item .ui-icon-button")!.click());
      await settle();
      expect(saved).toEqual([{ hiddenProjects: [normalizePath("D:/Cloned"), normalizePath("D:/Alpha")] }]);
      expect(candidates()).toEqual([]);
      await search("");
      await toggleShowHidden();
      expect(candidates()).toEqual(["Alpha", "Beta", "Gone", "Pinned", "job", "linked"]);
      await toggleShowHidden();
      expect(candidates()).toEqual(["Beta"]);
      saved.length = 0;

      await browse(null);
      await browse("D:/Missing");
      expect(saved).toEqual([]);
      expect(container.querySelector(".toast-banner") !== null).toBe(true);

      await browse("D:/Cloned");
      expect(saved).toHaveLength(2);
      expect((saved[0] as { manualProjects: string[] }).manualProjects.at(-1)).toBe("D:/Cloned");
      expect(saved[1]).toEqual({ hiddenProjects: [normalizePath("D:/Alpha")] });
      expect(container.querySelector(".project-picker-dialog") === null).toBe(true);
      expect(container.querySelector(".workspace-title")?.textContent).toContain("Cloned");
      expect(container.querySelectorAll(".project-page").length).toBe(1);
    });
  } finally {
    DOMPurify.sanitize = originalSanitize;
    client.clear();
  }
});
