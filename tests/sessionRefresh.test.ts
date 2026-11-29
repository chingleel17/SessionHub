import { expect, test } from "bun:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createSessionRefresh } from "../src/lib/sessionRefresh";

test("手動重讀會合併連點，並在來源恢復後取代舊的查詢結果", async () => {
  const client = new QueryClient();
  const refresh = createSessionRefresh();
  const queryKey = ["sessions"];
  type Payload = { sessions: string[]; failedProviders: string[] };
  let releaseOld!: (payload: Payload) => void;
  let started!: () => void;
  const startedPromise = new Promise<void>((resolve) => { started = resolve; });
  const calls: boolean[] = [];
  const observer = new QueryObserver<Payload>(client, {
    queryKey,
    queryFn: ({ signal }) => refresh.scan(signal, async (manual) => {
      calls.push(manual);
      if (calls.length === 1) return { sessions: [], failedProviders: ["opencode"] };
      if (!manual) {
        started();
        return new Promise((resolve) => { releaseOld = resolve; });
      }
      return { sessions: ["Recovered"], failedProviders: [] };
    }),
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    expect((await observer.refetch({ cancelRefetch: false })).data?.failedProviders).toEqual(["opencode"]);
    const old = observer.refetch();
    await startedPromise;
    const reload = () => refresh.refresh(async () => {
      await client.cancelQueries({ queryKey, exact: true });
      return observer.refetch({ cancelRefetch: false });
    });
    const retry = reload();
    expect(reload()).toBe(retry);
    await old;
    releaseOld({ sessions: ["Old"], failedProviders: ["opencode"] });
    await retry;
    expect(observer.getCurrentResult().data).toEqual({ sessions: ["Recovered"], failedProviders: [] });
    expect(observer.getCurrentResult().isFetching).toBe(false);
    expect(calls).toEqual([false, false, true]);
  } finally {
    unsubscribe();
    client.clear();
  }
});
