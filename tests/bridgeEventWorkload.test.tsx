import { expect, spyOn, test } from "bun:test";
import { act, useEffect, useState } from "react";
import { BridgeEventMonitorDialog } from "../src/components/BridgeEventMonitorDialog";
import { StatusBar } from "../src/components/StatusBar";
import { I18nProvider } from "../src/i18n/I18nProvider";
import { createBridgeEventLog } from "../src/lib/bridgeEventLog";
import type { BridgeEventLogEntry } from "../src/types";
import { withInteractionDom } from "./interactionWorkloadDom";

function entry(id: number): BridgeEventLogEntry {
  return {
    id: String(id), provider: "copilot", eventType: `synthetic-${id}`, timestamp: "2026-12-17T00:00:00Z",
    cwd: null, sessionId: null, title: null, error: null, status: "skipped_dedup",
  };
}

function bridgeClock() {
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const timers = new Map<number, { at: number; run: () => void }>();
  let now = 0;
  let nextId = 0;
  const set = spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void, delay?: number, ...args: unknown[]) => {
    if (delay !== 200 && delay !== 300_000) return realSetTimeout(callback, delay, ...args);
    timers.set(--nextId, { at: now + delay, run: callback });
    return nextId;
  }) as typeof setTimeout);
  const clear = spyOn(globalThis, "clearTimeout").mockImplementation((id) => {
    if (typeof id !== "number" || id >= 0) realClearTimeout(id);
    else timers.delete(id);
  });
  return {
    advance(delay: number) {
      const until = now + delay;
      for (const [id, timer] of [...timers].sort((left, right) => left[1].at - right[1].at)) {
        if (timer.at > until || !timers.delete(id)) continue;
        now = timer.at;
        timer.run();
      }
      now = until;
    },
    restore() { set.mockRestore(); clear.mockRestore(); },
  };
}

test("Bridge：閉合與開啟時的批次通知、渲染隔離、上限、清除與到期", async () => {
  const log = createBridgeEventLog();
  const clock = bridgeClock();
  const updates = { c2Root: 0, c2Project: 0, root: 0, project: 0, latest: 0, history: 0 };
  const subscribeHistory = log.subscribeHistory;
  const subscribeLatest = log.subscribeLatest;
  let monitorSubscriptions = 0;
  log.subscribeHistory = (notify) => {
    monitorSubscriptions++;
    const unsubscribe = subscribeHistory(() => { updates.history++; notify(); });
    return () => { monitorSubscriptions--; unsubscribe(); };
  };
  log.subscribeLatest = (notify) => subscribeLatest(() => { updates.latest++; notify(); });

  function Project({ baseline }: { baseline?: boolean }) {
    if (baseline) updates.c2Project++;
    else updates.project++;
    return <main>Synthetic project</main>;
  }

  // C2 put both Bridge snapshots in root state, even with the monitor closed.
  function C2Root() {
    updates.c2Root++;
    const [, setHistory] = useState(log.getHistory);
    const [, setLatest] = useState(log.getLatest);
    useEffect(() => {
      const stopHistory = subscribeHistory(() => setHistory(log.getHistory()));
      const stopLatest = subscribeLatest(() => setLatest(log.getLatest()));
      return () => { stopHistory(); stopLatest(); };
    }, []);
    return <Project baseline />;
  }

  function IsolatedRoot() {
    updates.root++;
    const [open, setOpen] = useState(false);
    return (
      <>
        <Project />
        <StatusBar eventLog={log} onOpenEventMonitor={() => setOpen(true)}
          activeSessions={0} waitingSessions={0} idleSessions={0} doneSessions={0} isLoadingSessions={false} />
        {open ? <BridgeEventMonitorDialog eventLog={log} onClose={() => setOpen(false)} /> : null}
      </>
    );
  }

  try {
    await withInteractionDom(async (root, container) => {
      await act(async () => root.render(<I18nProvider><C2Root /><IsolatedRoot /></I18nProvider>));
      const click = async (selector: string) => {
        const button = container.querySelector<HTMLButtonElement>(selector);
        expect(button).not.toBeNull();
        await act(async () => button?.click());
      };
      const status = () => container.querySelector(".global-status-bar-type")?.textContent;
      const rows = () => [...container.querySelectorAll(".event-log-type")].map((node) => node.textContent);
      const advance = (ms: number) => act(async () => { clock.advance(ms); });
      const before = { ...updates };
      expect(monitorSubscriptions).toBe(0);

      let historyTimeReads = 0;
      for (let id = 1; id <= 120; id++) {
        const event = entry(id);
        log.enqueue({
          ...event,
          get timestamp() { historyTimeReads++; return event.timestamp; },
        });
      }
      await advance(199);
      expect(updates).toEqual(before);
      await advance(1);
      expect(status()).toBe("synthetic-120");
      expect(updates.latest - before.latest).toBe(1);
      expect(updates.history - before.history).toBe(0);
      expect([updates.c2Root - before.c2Root, updates.c2Project - before.c2Project]).toEqual([1, 1]);
      expect([updates.root - before.root, updates.project - before.project]).toEqual([0, 0]);
      console.log("[Bridge closed] events=120 batches=1 latest=1 history=0 root/project renders=1/1→0/0");

      expect(historyTimeReads).toBe(0);
      await click(".global-status-bar-event");
      expect(monitorSubscriptions).toBe(1);
      expect(rows()).toEqual(Array.from({ length: 100 }, (_, index) => `synthetic-${120 - index}`));
      expect(historyTimeReads).toBe(100);
      const opened = { ...updates };
      log.enqueue(entry(121));
      log.enqueue(entry(122));
      await advance(200);
      expect(rows().slice(0, 2)).toEqual(["synthetic-122", "synthetic-121"]);
      expect(historyTimeReads).toBe(100);
      expect(rows()).toHaveLength(100);
      expect(updates.history - opened.history).toBe(1);
      expect(updates.latest - opened.latest).toBe(1);
      expect([updates.c2Root - opened.c2Root, updates.c2Project - opened.c2Project]).toEqual([1, 1]);
      expect([updates.root - opened.root, updates.project - opened.project]).toEqual([0, 0]);
      console.log("[Bridge open] events=2 batches=1 latest=1 history=1 root/project renders=1/1→0/0");

      await click(".event-monitor-clear-btn");
      expect(rows()).toEqual([]);
      expect(status()).toBe("synthetic-122");
      await click(".event-monitor-header-actions button:last-child");
      expect(monitorSubscriptions).toBe(0);
      log.enqueue(entry(123));
      await advance(200);
      await click(".global-status-bar-event");
      expect(monitorSubscriptions).toBe(1);
      expect(rows()).toEqual(["synthetic-123"]);
      const last = { ...updates };
      await advance(299_999);
      expect(status()).toBe("synthetic-123");
      await advance(1);
      expect(status()).toBeUndefined();
      expect(rows()).toEqual(["synthetic-123"]);
      expect(updates.history).toBe(last.history);
      expect([updates.root, updates.project]).toEqual([last.root, last.project]);
      log.enqueue(entry(124));
      await act(async () => log.stop());
      await advance(200);
      expect(rows()).toEqual(["synthetic-123"]);
    });
    expect(monitorSubscriptions).toBe(0);
  } finally {
    log.stop();
    clock.restore();
  }
});
