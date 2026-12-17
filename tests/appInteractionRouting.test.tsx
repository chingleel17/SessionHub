import { expect, spyOn, test } from "bun:test";
import { QueryClientProvider } from "@tanstack/react-query";
import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";
import DOMPurify from "dompurify";
import { act } from "react";
import App from "../src/App";
import { I18nProvider } from "../src/i18n/I18nProvider";
import { normalizePath } from "../src/utils/sidebarWorktrees";
import { createAppQueryClient } from "../src/utils/createAppQueryClient";
import { withInteractionDom } from "./interactionWorkloadDom";
import { interactionFixture } from "./interactionWorkloadFixtures";

test("App 離線路由：首頁不讀 TODO、只讀當頁，Bridge 紀錄與 Session 更新分開處理", async () => {
  const project = "C:/synthetic/primary";
  const fixture = interactionFixture(60, 15);
  const sessions = fixture.sessions.map((session) => ({
    ...session, cwd: project, repoRoot: project, hasEvents: true,
  }));
  const client = createAppQueryClient();
  const todoReads: string[] = [];
  const projectReads: string[] = [];
  const originalSanitize = DOMPurify.sanitize;
  let scans = 0;
  const settle = () => act(async () => { await Bun.sleep(10); });

  try {
    await withInteractionDom(async (root, container) => {
      DOMPurify.sanitize = DOMPurify(window).sanitize;
      mockIPC((command, args) => {
        switch (command) {
          case "get_settings":
            return { copilotRoot: "", opencodeRoot: "", codexRoot: "", enabledProviders: ["copilot"],
              showArchived: false, analyticsPanelCollapsed: true, showStatusBar: true };
          case "get_sessions_cached": return sessions;
          case "get_sessions":
            scans++;
            return { sessions, analyticsRevision: scans, failedProviders: [], hasSnapshot: true };
          case "get_project_plans":
            projectReads.push("plans");
            return { plans: [], notepads: [], draftFiles: [] };
          case "get_project_specs":
            projectReads.push((args as { section: string }).section);
            return fixture.specs;
          case "get_all_session_stats": return {};
          case "get_provider_quota":
          case "get_quota_snapshots":
          case "get_session_activity_statuses": return [];
          case "get_reset_credit_automation_status": return null;
          case "read_session_todos": {
            const { sessionDir } = args as { sessionDir: string };
            todoReads.push(sessionDir);
            return [{ id: sessionDir, title: "Synthetic TODO", status: "pending" }];
          }
          default: return true;
        }
      }, { shouldMockEvents: true });

      await act(async () => root.render(<QueryClientProvider client={client}><I18nProvider><App /></I18nProvider></QueryClientProvider>));
      await settle();
      await settle();
      expect(scans).toBeGreaterThan(0);
      expect(todoReads).toHaveLength(0);

      await act(async () => { await emit("navigate-main-view", normalizePath(project)); });
      await settle();
      expect(container.querySelectorAll(".session-card")).toHaveLength(20);
      expect(todoReads).toHaveLength(20);

      const nextPage = container.querySelector<HTMLButtonElement>(".session-pagination-btn:last-child");
      expect(nextPage).not.toBeNull();
      await act(async () => nextPage?.click());
      await settle();
      expect(todoReads).toHaveLength(40);
      expect(new Set(todoReads).size).toBe(40);
      expect(projectReads).toEqual([]);

      const scansBeforeBridge = scans;
      await act(async () => {
        await emit("provider-bridge-event-logged", { id: "event", provider: "copilot", eventType: "synthetic-only",
          timestamp: "2026-12-17T00:00:00Z", status: "skipped_dedup" });
        await Bun.sleep(220);
      });
      expect(container.querySelector(".global-status-bar-type")?.textContent).toBe("synthetic-only");
      expect(scans).toBe(scansBeforeBridge);
      expect(todoReads).toHaveLength(40);

      // 開啟無關的對話框時，不應重新格式化當頁 20 張卡片的日期。
      await settle();
      const formats = spyOn(Date.prototype, "toLocaleString");
      try {
        await act(async () => container.querySelector<HTMLButtonElement>(".global-status-bar-event")!.click());
        expect(container.querySelector(".event-log-type")?.textContent).toBe("synthetic-only");
        expect(formats.mock.calls.filter(([, options]) => options?.year === "numeric")).toHaveLength(0);
      } finally {
        formats.mockRestore();
      }
      await act(async () => container.querySelector<HTMLButtonElement>(".event-monitor-header-actions button:last-child")!.click());

      const selectTab = async (index: number) => {
        await act(async () => container.querySelectorAll<HTMLButtonElement>(".sub-tab-item")[index].click());
        for (let i = 0; i < 3; i++) await settle();
      };
      await selectTab(1);
      expect(projectReads).toEqual(["plans", "active", "specs", "archived"]);
      await selectTab(0);
      projectReads.length = 0;
      await act(async () => {
        await emit("project-files-changed", project);
        await Bun.sleep(130);
      });
      expect(projectReads).toEqual([]);
      await selectTab(1);
      expect(projectReads).toEqual(["plans", "active", "specs", "archived"]);

      // 卡片略過重繪後，點擊仍須使用最新的分頁狀態，不能蓋掉先前開啟的詳情。
      for (const index of [0, 1]) {
        await selectTab(0);
        await act(async () => container.querySelectorAll<HTMLButtonElement>(".stats-badge-todo-summary")[index].click());
        await settle();
        expect(container.querySelectorAll(".sub-tab-item--closeable")).toHaveLength(index + 1);
      }

      await act(async () => { await emit("copilot-sessions-updated"); });
      await settle();
      expect(scans).toBe(scansBeforeBridge + 1);
    });
  } finally {
    DOMPurify.sanitize = originalSanitize;
    client.clear();
  }
});
