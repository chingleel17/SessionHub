import { expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

import { AnalyticsSessionDrawer } from "../src/components/AnalyticsSessionDrawer";
import { AnalyticsSessionList } from "../src/components/AnalyticsSessionList";
import { SessionStatsPanel } from "../src/components/SessionStatsPanel";
import { I18nProvider } from "../src/i18n/I18nProvider";
import type { AnalyticsQuery, AnalyticsSessionDetail, AnalyticsValues, AnalyticsWorkspaceSnapshot, ProjectGroup, SessionInfo, SessionStats } from "../src/types";
import { isConsistentAnalyticsSnapshot, restrictAnalyticsProviders, selectAnalyticsSnapshot } from "../src/utils/analyticsWorkspace";
import { formatDateTime } from "../src/utils/formatDate";
import { formatDuration } from "../src/utils/formatDuration";
import { filterVisibleSessions, findSessionSource, includeSourceProject, prioritizeSessionSource } from "../src/utils/sessionCatalog";
import { getSessionStatsDirectories, loadSessionStats, SESSION_STATS_STALE_TIME } from "../src/utils/sessionStatsCache";
import { getSessionTitle } from "../src/utils/sessionTitle";

const stats: SessionStats = {
  outputTokens: 25, inputTokens: 10, interactionCount: 2, toolCallCount: 7,
  durationMinutes: 1, modelsUsed: [], reasoningCount: 0, toolBreakdown: { read: 5, grep: 2 },
  modelMetrics: {}, isLive: false,
};
const session = { id: "complete-session-id", provider: "opencode", sessionDir: "D:/opencode/session" };
const bulkKey = ["session_stats_all", [session.sessionDir]] as const;
const unknown = { knownValue: null, eligibleEventCount: 0, missingFieldEventCount: 1, priceVersions: [] };
const values: AnalyticsValues = {
  totalTokens: unknown, inputTokens: unknown, outputTokens: unknown, cacheReadTokens: unknown,
  cacheWriteTokens: unknown, reasoningTokens: unknown, estimatedUsd: unknown,
  copilotPoints: { ...unknown, knownValue: 0 },
};
const detail: AnalyticsSessionDetail = {
  provider: session.provider, sessionId: session.id, modelProviderIds: ["github-copilot"], cwd: null,
  model: "fixture-model", firstEventAt: "2026-04-09T08:00:00.000Z", lastEventAt: "2026-04-11T08:00:00.000Z",
  durationMinutes: 9,
  values, rangeHasCopilot: true, sessionSummaryOnly: null, summaryHasCopilot: false, status: "complete",
};

test("workspace keeps a matching successful snapshot while refreshing and accepts a ready empty result", () => {
  const makeSnapshot = (revision: number, items: AnalyticsSessionDetail[]): AnalyticsWorkspaceSnapshot => ({
    report: {
      summary: values, previousSummary: null, comparison: { status: "no_change", percentChange: 0, reason: null },
      series: [], projectRanking: [], modelRanking: [], platformRanking: [], supplierRanking: [],
      coverage: { metrics: {}, providers: [] }, sessionSummaryOnly: [], revision,
      generatedAt: "2026-04-10T00:00:00Z", timeZone: "UTC",
    },
    sessionPage: { items, page: 2, pageSize: 10, revision, status: "ready", totalCount: items.length },
    durationRevision: 0,
  });
  const first = makeSnapshot(1, [detail]);
  const retained = { key: "project-a:page-2", snapshot: first };
  expect(selectAnalyticsSnapshot(retained.key, undefined, retained)).toBe(first);
  expect(selectAnalyticsSnapshot("project-a:page-1", undefined, retained)).toBeUndefined();
  expect(selectAnalyticsSnapshot("project-b:page-2", undefined, retained)).toBeUndefined();
  const empty = makeSnapshot(3, []);
  expect(isConsistentAnalyticsSnapshot(empty, 3, 2, 10)).toBe(true);
  expect(isConsistentAnalyticsSnapshot(empty, 4, 2, 10)).toBe(false);
  expect(isConsistentAnalyticsSnapshot(empty, 3, 1, 10)).toBe(false);
  expect(isConsistentAnalyticsSnapshot({ report: empty.report, sessionPage: first.sessionPage }, 3, 2, 10)).toBe(false);
  expect(selectAnalyticsSnapshot(retained.key, empty, retained)?.sessionPage.items).toEqual([]);
});

test("an existing analytics filter cannot query a provider that has been disabled", () => {
  const query: AnalyticsQuery = {
    startDate: "2026-04-10", endDate: "2026-04-11", timeZone: "UTC",
    groupBy: "day", providers: ["opencode", "codex"], cwd: null, model: null, cwds: [], models: [],
    includeArchived: true, metric: "tokens", tokenField: "total", breakdown: "total",
  };
  expect(restrictAnalyticsProviders(query, ["codex", "claude"])).toEqual({ ...query, providers: ["codex"] });
  expect(restrictAnalyticsProviders(query, []).providers).toEqual([]);
  expect(query.providers).toEqual(["opencode", "codex"]);
});

test("session list exposes sortable headers and renders project durations including zero and unknown", async () => {
  const browser = new Window({ url: "http://localhost" });
  browser.localStorage.setItem("app-locale", "en-US");
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: browser.localStorage });
  const items = [detail, { ...detail, sessionId: "zero", durationMinutes: 0 },
    { ...detail, sessionId: "missing", durationMinutes: null }];
  try {
    const renderList = (rows: AnalyticsSessionDetail[], totalCount: number) => renderToStaticMarkup(
      <I18nProvider>
        <AnalyticsSessionList page={{ items: rows, page: 2, pageSize: 10, revision: 1, status: "ready", totalCount }}
          pageNumber={2} pageSize={10} isLoading={false} sort="event_time_desc" metric="tokens" tokenField="total"
          onSortChange={() => undefined}
          onPageChange={() => undefined} onPageSizeChange={() => undefined} onSelect={() => undefined}
        />
      </I18nProvider>,
    );
    browser.document.body.innerHTML = renderList(items, 13);
    expect([...browser.document.querySelectorAll("th button")].map((button) => button.textContent))
      .toEqual(["Model", "Range usage", "Last event", "Session duration"]);
    expect(browser.document.querySelector("th[aria-sort=descending]")?.textContent).toBe("Last event");
    expect([...browser.document.querySelectorAll("tbody tr")].map((row) => row.cells[6].textContent))
      .toEqual([formatDuration(9), "0m", "Unknown"]);
    expect(renderList([], 5)).toContain("This page no longer contains sessions");
    expect(renderList([], 0)).toContain("No session rows for the current filters");
  } finally {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else Reflect.deleteProperty(globalThis, "localStorage");
    await browser.happyDOM.close();
  }
});

test("analytics finds a hidden archive by platform and ID without exposing other archives or preloading stats", async () => {
  const archived: SessionInfo = {
    ...session, cwd: "D:/archived-project", sessionDir: "D:/opencode/archives/ses_fixture",
    summary: "Archived analytics work", isArchived: true,
    parseError: false, tags: [], hasPlan: false, hasEvents: true, sourceReadOnly: false,
  };
  const visible = { ...archived, provider: "claude", cwd: "D:/different-project",
    sessionDir: "D:/claude/fixture.jsonl", summary: "Same ID, other platform", isArchived: false };
  const unrelated = { ...archived, id: "another-archived-id" };
  const catalog = [visible, unrelated, archived];
  const project = (item: SessionInfo): ProjectGroup => ({
    key: item.cwd!, title: item.cwd!, pathLabel: item.cwd!, sessions: [item], updatedAtLabel: "",
  });
  const listProjects = filterVisibleSessions(catalog, false)!.map(project);
  const source = findSessionSource(catalog, { provider: archived.provider, id: archived.id })!;
  expect(findSessionSource(catalog, { provider: "copilot", id: archived.id })).toBeUndefined();
  expect(getSessionTitle(source)).toBe("Archived analytics work");
  expect(listProjects.flatMap(({ sessions }) => sessions)).toEqual([visible]);
  expect(getSessionStatsDirectories([visible, archived, { ...unrelated, hasEvents: false }]))
    .toEqual([visible.sessionDir, archived.sessionDir]);
  const navigationProjects = includeSourceProject(listProjects, project(source));
  expect(navigationProjects.find(({ key }) => key === source.cwd)?.sessions).toEqual([archived]);
  expect(listProjects).toHaveLength(1);
  const sameProject = project({ ...visible, cwd: archived.cwd });
  expect(includeSourceProject([sameProject], project(source))[0].sessions).toEqual([...sameProject.sessions, archived]);
  expect(prioritizeSessionSource([], source)).toEqual([archived]);
  expect(prioritizeSessionSource([visible, archived], source)).toEqual([archived, visible]);

  const client = new QueryClient();
  const reads: string[] = [];
  const onExpand = () => loadSessionStats(client, bulkKey, source, async (dir) => {
    reads.push(dir);
    return stats;
  });
  try {
    expect(reads).toEqual([]);
    expect((await onExpand())?.toolCallCount).toBe(7);
    expect(await onExpand()).toBe(stats);
    expect(reads).toEqual([archived.sessionDir]);
    expect(await loadSessionStats(client, bulkKey, { ...source, sessionDir: "missing-source" }, async () => null)).toBeNull();
  } finally {
    client.clear();
  }
});

test("tool stats reuse fresh project data and only load the selected session on a cache miss", async () => {
  const client = new QueryClient();
  const calls: string[] = [];
  const read = async (dir: string) => {
    calls.push(dir);
    return stats;
  };
  try {
    client.setQueryData(bulkKey, { [session.sessionDir]: stats });
    expect(await loadSessionStats(client, bulkKey, session, read)).toBe(stats);
    expect(await loadSessionStats(client, bulkKey, undefined, read)).toBeNull();
    expect(await loadSessionStats(client, bulkKey, { ...session, provider: "codex" }, read)).toBeNull();
    expect(calls).toEqual([]);
    client.setQueryData(bulkKey, { [session.sessionDir]: stats }, {
      updatedAt: Date.now() - SESSION_STATS_STALE_TIME - 1,
    });
    await Promise.all([
      loadSessionStats(client, bulkKey, session, read),
      loadSessionStats(client, bulkKey, session, read),
    ]);
    expect(await loadSessionStats(client, bulkKey, session, read)).toBe(stats);
    expect(calls).toEqual([session.sessionDir]);
    await loadSessionStats(client, bulkKey, { ...session, provider: "claude", sessionDir: "D:/claude/session.jsonl" }, read);
    expect(calls).toEqual([session.sessionDir, "D:/claude/session.jsonl"]);
  } finally {
    client.clear();
  }
});

test("drawer presents range details and keeps full-session tool stats isolated from other sessions", async () => {
  const browser = new Window({ url: "http://localhost" });
  browser.localStorage.setItem("app-locale", "en-US");
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window: browser, document: browser.document, navigator: browser.navigator,
    localStorage: browser.localStorage, HTMLElement: browser.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const closeButtonRef = createRef<HTMLButtonElement>();
  const client = new QueryClient();
  let reads = 0;
  const read = async () => {
    reads += 1;
    return stats;
  };
  const load = () => loadSessionStats(client, bulkKey, session, read);
  const render = (row = detail, title = getSessionTitle({ ...session, summary: "  Refine analytics  " }), loader = load) =>
    act(async () => root.render(
      <I18nProvider>
        <SessionStatsPanel stats={stats} />
        <AnalyticsSessionDrawer key={JSON.stringify([row.provider, row.sessionId])}
          detail={row} sessionTitle={title} closeButtonRef={closeButtonRef}
          onClose={() => undefined} onOpenSession={() => undefined} onLoadSessionStats={loader} />
      </I18nProvider>,
    ));
  const drawer = () => container.querySelector('[role="dialog"]')!;
  const toggle = () => drawer().querySelector<HTMLButtonElement>(".collapsible-section-toggle")!;
  const toggleTools = () => act(async () => toggle().click());
  const toolRows = (selector: string) =>
    [...container.querySelectorAll(`${selector} .stats-tool-row`)].map((row) => row.textContent);

  try {
    await render();
    expect(drawer().querySelector("h3")?.textContent).toBe("Refine analytics");
    expect(drawer().textContent).toContain(session.id);
    expect(drawer().textContent).toContain(formatDateTime(detail.firstEventAt, "en-US"));
    expect(drawer().textContent).toContain(formatDateTime(detail.lastEventAt, "en-US"));
    expect(drawer().textContent).toContain("Copilot points0");
    expect(drawer().textContent).toContain("Session duration: 9m");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(reads).toBe(0);
    await toggleTools();
    const wholeSession = toolRows(".analytics-session-tool-breakdown");
    expect(wholeSession).toEqual(["Total7", ...toolRows(".stats-panel")]);
    expect(reads).toBe(1);
    const narrowerRange = { ...detail, firstEventAt: detail.lastEventAt };
    await render(narrowerRange);
    expect(toolRows(".analytics-session-tool-breakdown")).toEqual(wholeSession);
    expect(drawer().textContent).toContain("Session duration: 9m");
    await toggleTools();
    expect(reads).toBe(1);
    await toggleTools();
    expect(reads).toBe(1);

    let finishPrevious!: (value: SessionStats) => void;
    await toggleTools();
    await render(narrowerRange, session.id, () => new Promise((resolve) => { finishPrevious = resolve; }));
    await toggleTools();
    expect(drawer().querySelector('[role="status"]')?.textContent).toContain("Loading");
    const other = { ...detail, provider: "claude", firstEventAt: null, lastEventAt: "invalid", durationMinutes: null,
      rangeHasCopilot: false, summaryHasCopilot: true, sessionSummaryOnly: { ...values, copilotPoints: unknown } };
    let otherAttempts = 0;
    await render(other, getSessionTitle({ ...session, summary: " " }), async () => {
      otherAttempts += 1;
      if (otherAttempts === 1) throw new Error("stats unavailable");
      return { ...stats, toolCallCount: 0, toolBreakdown: {} };
    });
    await act(async () => finishPrevious(stats));
    expect(drawer().querySelector("h3")?.textContent).toBe(session.id);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(toolRows(".analytics-session-tool-breakdown")).toEqual([]);
    expect(drawer().querySelector(".analytics-session-drawer-time")?.textContent)
      .toBe("First usage event in rangeUnknownLast usage event in rangeUnknown");
    expect(drawer().textContent?.match(/Copilot points/g)).toHaveLength(1);
    expect(drawer().textContent).toContain("Copilot pointsUnknown");
    expect(drawer().textContent).toContain("Session duration: Unknown");
    await toggleTools();
    expect(drawer().querySelector('[role="alert"]')?.textContent).toContain("Could not load");
    const retry = [...drawer().querySelectorAll("button")].find((button) => button.textContent === "Retry");
    await act(async () => retry?.click());
    expect(toolRows(".analytics-session-tool-breakdown")).toEqual(["Total0"]);
    expect(otherAttempts).toBe(2);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    await browser.happyDOM.close();
  }
});
