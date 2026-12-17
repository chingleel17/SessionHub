import { expect, spyOn, test } from "bun:test";
import { QueryClientProvider } from "@tanstack/react-query";
import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";
import DOMPurify from "dompurify";
import { act } from "react";
import App from "../src/App";
import { I18nProvider } from "../src/i18n/I18nProvider";
import type { OpenSpecData, SisyphusData } from "../src/types";
import { createAppQueryClient } from "../src/utils/createAppQueryClient";
import { normalizePath } from "../src/utils/sidebarWorktrees";
import { withInteractionDom } from "./interactionWorkloadDom";
import { interactionFixture } from "./interactionWorkloadFixtures";

const project = "C:/synthetic/primary";
const SESSIONS_TAB = 0;
const PLANS_TAB = 1;

type Section = "active" | "specs" | "archived";
type Layer = "plans" | Section;

/** 每次掃描都記下開始當時的磁碟版本，用來分辨畫面採用的是舊結果或新結果。 */
async function withPlansApp(run: (app: {
  container: HTMLElement;
  reads: string[];
  writes: string[];
  hold: (...layers: Layer[]) => void;
  release: () => Promise<void>;
  openTab: (index: number) => Promise<void>;
  changeFiles: () => Promise<void>;
  settle: () => Promise<void>;
  versions: () => Record<Layer, string | null | undefined>;
  progress: () => number | undefined;
}) => Promise<void>) {
  const sessions = interactionFixture(1, 0).sessions.map((session) => ({
    ...session, cwd: project, repoRoot: project, hasEvents: true,
  }));
  const client = createAppQueryClient();
  const originalSanitize = DOMPurify.sanitize;
  const originalElement = Object.getOwnPropertyDescriptor(globalThis, "Element");
  const reads: string[] = [];
  const writes: string[] = [];
  const held = new Set<Layer>();
  let pending: (() => void)[] = [];
  let disk = 1;

  // 保留少量延遲，讓分層查詢能像實際 IPC 一樣經過讀取中的狀態。
  async function scan<T>(layer: Layer, make: (version: string) => T): Promise<T> {
    const version = `v${disk}`;
    reads.push(`${layer}@${version}`);
    if (held.has(layer)) await new Promise<void>((resolve) => { pending.push(resolve); });
    else await Bun.sleep(5);
    return make(version);
  }
  const settle = async () => {
    for (let i = 0; i < 10; i++) await act(async () => { await Bun.sleep(10); });
  };
  const cached = <T,>(...key: string[]) => client.getQueryData<T>(key);

  try {
    await withInteractionDom(async (root, container) => {
      DOMPurify.sanitize = DOMPurify(window).sanitize;
      // 任務核取方塊的點擊處理會用全域 Element 判斷目標。
      Object.defineProperty(globalThis, "Element", { value: window.Element, configurable: true });
      mockIPC((command, args) => {
        switch (command) {
          case "get_settings":
            return { copilotRoot: "", opencodeRoot: "", codexRoot: "", enabledProviders: ["copilot"],
              showArchived: false, analyticsPanelCollapsed: true, showStatusBar: true };
          case "get_sessions_cached": return sessions;
          case "get_sessions":
            return { sessions, analyticsRevision: 1, failedProviders: [], hasSnapshot: true };
          case "get_project_plans":
            return scan("plans", (version): SisyphusData => ({ activePlan: { activePlan: null, planName: version, agent: null, sessionIds: [], startedAt: null }, plans: [], notepads: [], evidenceFiles: [], draftFiles: [] }));
          case "get_project_specs": {
            const { section } = args as { section: Section };
            return scan(section, (version): OpenSpecData => ({
              schema: version,
              activeChanges: section === "active" ? [{
                name: "demo-change", hasProposal: false, hasDesign: false, hasTasks: true,
                taskProgress: { done: 0, total: 1, status: "not_started" }, specsCount: 0, specs: [], extraFiles: [],
              }] : [],
              specs: [], archivedChanges: [],
            }));
          }
          case "read_openspec_file": return "- [ ] Synthetic task";
          case "write_openspec_file":
            writes.push((args as { content: string }).content);
            return null;
          case "get_all_session_stats": return {};
          case "get_provider_quota":
          case "get_quota_snapshots":
          case "get_session_activity_statuses":
          case "read_session_todos": return [];
          case "get_reset_credit_automation_status": return null;
          default: return true;
        }
      }, { shouldMockEvents: true });

      await act(async () => root.render(<QueryClientProvider client={client}><I18nProvider><App /></I18nProvider></QueryClientProvider>));
      await settle();
      await act(async () => { await emit("navigate-main-view", normalizePath(project)); });
      await settle();

      const pathLabel = client.getQueryCache().findAll({ queryKey: ["project_plans"] })
        .map((query) => String(query.queryKey[1])).find(Boolean) ?? "";
      const spec = (section: Section) => cached<OpenSpecData>("project_specs", pathLabel, section);
      await run({
        container, reads, writes, settle,
        hold: (...layers) => layers.forEach((layer) => held.add(layer)),
        release: async () => {
          held.clear();
          const waiting = pending;
          pending = [];
          await act(async () => waiting.forEach((resolve) => resolve()));
          await settle();
        },
        openTab: async (index) => {
          await act(async () => container.querySelectorAll<HTMLButtonElement>(".sub-tab-item")[index].click());
          await settle();
        },
        changeFiles: async () => {
          disk++;
          await act(async () => {
            await emit("project-files-changed", project);
            await Bun.sleep(130);
          });
          await settle();
        },
        versions: () => ({
          plans: cached<SisyphusData>("project_plans", pathLabel)?.activePlan?.planName,
          active: spec("active")?.schema,
          specs: spec("specs")?.schema,
          archived: spec("archived")?.schema,
        }),
        progress: () => spec("active")?.activeChanges[0]?.taskProgress?.done,
      });
    });
  } finally {
    DOMPurify.sanitize = originalSanitize;
    if (originalElement) Object.defineProperty(globalThis, "Element", originalElement);
    else Reflect.deleteProperty(globalThis, "Element");
    client.clear();
  }
}

const all = (version: string) => ({ plans: version, active: version, specs: version, archived: version });

test("重新掃描途中切走，期間的檔案變更不會被舊結果蓋掉", () => withPlansApp(async (app) => {
  await app.openTab(PLANS_TAB);
  expect(app.versions()).toEqual(all("v1"));
  await app.openTab(SESSIONS_TAB);
  await app.changeFiles();
  app.hold("plans", "active");
  await app.openTab(PLANS_TAB); // 開始讀取 v2，尚未完成
  await app.openTab(SESSIONS_TAB);
  app.reads.length = 0;
  await app.changeFiles(); // 磁碟已是 v3
  await app.release();
  expect(app.reads).toEqual([]); // 其他分頁只標記過期，不掃描

  await app.openTab(PLANS_TAB);
  expect(app.reads).toEqual(["plans@v3", "active@v3", "specs@v3", "archived@v3"]);
  expect(app.versions()).toEqual(all("v3"));
}));

test("首次載入途中切走，期間的檔案變更會在切回時重讀", () => withPlansApp(async (app) => {
  app.hold("plans", "active");
  await app.openTab(PLANS_TAB);
  expect(app.reads).toEqual(["plans@v1", "active@v1"]);
  await app.openTab(SESSIONS_TAB);
  await app.changeFiles();
  await app.release();

  await app.openTab(PLANS_TAB);
  expect(app.versions()).toEqual(all("v2"));
}));

test("停在分頁內，首次載入途中變更會立即重讀", () => withPlansApp(async (app) => {
  app.hold("plans", "active");
  await app.openTab(PLANS_TAB);
  await app.changeFiles();
  await app.release();
  expect(app.versions()).toEqual(all("v2"));
}));

test.each(["specs", "archived"] as const)("%s 層掃描途中變更，仍依序重讀三層", (layer) => withPlansApp(async (app) => {
  await app.openTab(PLANS_TAB);
  app.hold(layer);
  await app.changeFiles();
  expect(app.reads.at(-1)).toBe(`${layer}@v2`);
  app.reads.length = 0;
  await app.changeFiles();
  await app.release();
  expect(app.reads.filter((read) => !read.startsWith("plans"))).toEqual(["active@v3", "specs@v3", "archived@v3"]);
  expect(app.versions()).toEqual(all("v3"));
}));

test("勾選任務後的樂觀進度不受 watcher 影響，保護時間過後才重掃", () => withPlansApp(async (app) => {
  const click = async (button: HTMLElement | null | undefined) => {
    expect(button).toBeTruthy();
    await act(async () => button?.click());
    await app.settle();
  };
  await app.openTab(PLANS_TAB);
  await click([...app.container.querySelectorAll<HTMLButtonElement>(".tree-subgroup-btn")]
    .find((button) => button.textContent?.includes("demo-change")));
  await click(app.container.querySelector<HTMLElement>('button[title="tasks.md"]'));
  app.reads.length = 0;

  const realNow = Date.now;
  let offset = 0;
  const now = spyOn(Date, "now").mockImplementation(() => realNow() + offset);
  try {
    await click(app.container.querySelector<HTMLElement>(".explorer-task-toggle"));
    expect(app.writes).toEqual(["- [x] Synthetic task"]);
    expect(app.progress()).toBe(1);
    await app.changeFiles();
    expect(app.reads).toEqual(["plans@v2"]);
    expect(app.progress()).toBe(1);

    offset = 2_000;
    app.reads.length = 0;
    await app.changeFiles();
    expect(app.reads).toEqual(["plans@v3", "active@v3", "specs@v3", "archived@v3"]);
    expect(app.progress()).toBe(0); // 以掃描結果取代樂觀值
  } finally {
    now.mockRestore();
  }
}));
