import { expect, mock, spyOn, test } from "bun:test";
import { environmentManager, QueryClientProvider, timeoutManager, useQueries } from "@tanstack/react-query";
import { act } from "react";
import { VisibleSessionTodos, type SessionTodoReader } from "../src/lib/sessionTodos";
import type { SessionInfo, SessionStats, SessionTodo } from "../src/types";
import { createAppQueryClient } from "../src/utils/createAppQueryClient";
import { paginateProjectSessions } from "../src/utils/projectSessions";
import { withInteractionDom } from "./interactionWorkloadDom";
import { interactionFixture, workloadSizes } from "./interactionWorkloadFixtures";

// Reference: cbb5917:src/App.tsx, TODO observers on the full catalog (all idle here).
function C2TodoQueries({ sessions, onRead }: { sessions: SessionInfo[]; onRead: SessionTodoReader }) {
  useQueries({ queries: sessions.map((session) => ({
    queryKey: ["session_todos", session.sessionDir],
    queryFn: () => onRead(session.sessionDir),
    enabled: session.provider === "copilot" && Boolean(session.sessionDir),
    staleTime: 60_000,
  })) });
  return null;
}

const settleQueries = () => act(async () => { await Bun.sleep(5); });

test.each(workloadSizes)("C2 TODO 工作量對照：%i 個 Sessions / %i 份規格", async (sessionCount, specCount) => {
  const fixture = interactionFixture(sessionCount, specCount);
  const { sessions, specs } = fixture;
  const page = paginateProjectSessions(sessions, 1).paginatedSessions;
  const c2 = createAppQueryClient();
  const optimized = createAppQueryClient();
  const c2Read = mock(async () => []);
  const optimizedRead = mock(async () => []);
  try {
    await withInteractionDom(async (root) => {
      await act(async () => root.render(
        <>
          <QueryClientProvider client={c2}>
            <C2TodoQueries sessions={sessions} onRead={c2Read} />
          </QueryClientProvider>
          <QueryClientProvider client={optimized}>
            <VisibleSessionTodos sessions={page} stats={{}} onRead={optimizedRead}>{() => null}</VisibleSessionTodos>
          </QueryClientProvider>
          <span hidden>{specs.specs.length}</span>
        </>,
      ));
      const c2Queries = c2.getQueryCache().findAll({ queryKey: ["session_todos"] }).length;
      const optimizedQueries = optimized.getQueryCache().findAll({ queryKey: ["session_todos"] }).length;
      expect([c2Queries, optimizedQueries]).toEqual([sessionCount, 20]);
      expect([c2Read.mock.calls.length, optimizedRead.mock.calls.length]).toEqual([sessionCount, 20]);
      console.log(`[TODO] sessions=${sessionCount} specs=${specs.specs.length} queries=${c2Queries}→${optimizedQueries} reads=${c2Read.mock.calls.length}→${optimizedRead.mock.calls.length}`);
    });
  } finally {
    c2.clear();
    optimized.clear();
  }
});

test("TODO 依目錄去重、切頁後停止舊輪詢、晚到結果不覆蓋詳情且可重用快取", async () => {
  const { sessions } = interactionFixture(60, 15);
  const [first, second] = sessions;
  const detail = { ...sessions[45], id: first.id, sessionDir: "synthetic/other-project/off-page" };
  const duplicate = { ...first, id: "another-id" };
  const otherProvider = { ...first, id: "claude", provider: "claude" };
  const invalid = { ...second, id: "invalid", sessionDir: " \t" };
  const live: SessionStats = {
    outputTokens: 0, inputTokens: 0, interactionCount: 0, toolCallCount: 0, durationMinutes: 0,
    modelsUsed: [], reasoningCount: 0, toolBreakdown: {}, modelMetrics: {}, isLive: true,
  };
  const stats = { [first.sessionDir]: live, [detail.sessionDir]: live };
  const pending = Promise.withResolvers<SessionTodo[]>();
  const todo = (title: string): SessionTodo => ({ id: title, title, status: "pending" });
  const onRead = mock((dir: string) => dir === first.sessionDir
    ? pending.promise
    : Promise.resolve(dir === detail.sessionDir ? [todo("detail")] : []));
  const client = createAppQueryClient();
  const scheduled = new Map<number, () => void>();
  let nextTimer = 0;
  const setInterval = spyOn(timeoutManager, "setInterval").mockImplementation((callback, delay) => {
    expect(delay).toBe(30_000);
    scheduled.set(++nextTimer, callback);
    return nextTimer;
  });
  const clearInterval = spyOn(timeoutManager, "clearInterval").mockImplementation((timer) => {
    if (typeof timer === "number") scheduled.delete(timer);
  });
  const isServer = spyOn(environmentManager, "isServer").mockReturnValue(false);
  const query = (session: SessionInfo) => client.getQueryCache().find({ queryKey: ["session_todos", session.sessionDir] });
  try {
    await withInteractionDom(async (root, container) => {
      const render = (visible: SessionInfo[]) => act(async () => root.render(
        <QueryClientProvider client={client}>
          <VisibleSessionTodos sessions={visible} stats={stats} onRead={onRead}>
            {(getTodos) => visible.map((session) => {
              const { todos, isLoading } = getTodos(session);
              return <output key={session.id}>{isLoading ? "loading" : todos.map((item) => item.title).join(",") || "empty"}</output>;
            })}
          </VisibleSessionTodos>
        </QueryClientProvider>,
      ));
      const text = () => [...container.querySelectorAll("output")].map((item) => item.textContent);

      await render([first, duplicate, second, otherProvider, invalid]);
      await settleQueries();
      expect(onRead.mock.calls).toEqual([[first.sessionDir], [second.sessionDir]]);
      expect(text()).toEqual(["loading", "loading", "empty", "empty", "empty"]);
      expect(query(first)?.getObserversCount()).toBe(1);
      expect(scheduled.size).toBe(1);

      await render([detail]);
      await settleQueries();
      expect(text()).toEqual(["detail"]);
      expect(query(first)?.getObserversCount()).toBe(0);
      expect(query(second)?.getObserversCount()).toBe(0);
      expect(scheduled.size).toBe(1);

      await act(async () => { pending.resolve([todo("late-old")]); });
      expect(query(first)?.state.data).toEqual([todo("late-old")]);
      expect(text()).toEqual(["detail"]);
      await act(async () => { for (const poll of [...scheduled.values()]) poll(); });
      expect(onRead.mock.calls).toEqual([[first.sessionDir], [second.sessionDir], [detail.sessionDir], [detail.sessionDir]]);

      await render([first, duplicate]);
      expect(text()).toEqual(["late-old", "late-old"]);
      expect(onRead).toHaveBeenCalledTimes(4);
      await render([]);
      expect(scheduled.size).toBe(0);
    });
  } finally {
    client.clear();
    setInterval.mockRestore();
    clearInterval.mockRestore();
    isServer.mockRestore();
  }
});
