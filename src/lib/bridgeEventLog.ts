import type { BridgeEventLogEntry } from "../types";

const MAX_LOG = 100;
const BATCH_MS = 200;
const LAST_EVENT_TTL_MS = 5 * 60 * 1000;

export function createBridgeEventLog() {
  let history: BridgeEventLogEntry[] = [];
  let latest: { entry: BridgeEventLogEntry; receivedAt: Date } | null = null;
  let pending: BridgeEventLogEntry[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  const historyListeners = new Set<() => void>();
  const latestListeners = new Set<() => void>();

  function flush() {
    flushTimer = undefined;
    const entry = pending[pending.length - 1];
    history = [...history, ...pending].slice(-MAX_LOG);
    pending = [];
    latest = { entry, receivedAt: new Date() };
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(() => {
      expiryTimer = undefined;
      latest = null;
      latestListeners.forEach((notify) => notify());
    }, LAST_EVENT_TTL_MS);
    historyListeners.forEach((notify) => notify());
    latestListeners.forEach((notify) => notify());
  }

  return {
    enqueue(entry: BridgeEventLogEntry) {
      pending.push(entry);
      if (flushTimer === undefined) flushTimer = setTimeout(flush, BATCH_MS);
    },
    getHistory: () => history,
    getLatest: () => latest,
    subscribeHistory(notify: () => void) {
      historyListeners.add(notify);
      return () => { historyListeners.delete(notify); };
    },
    subscribeLatest(notify: () => void) {
      latestListeners.add(notify);
      return () => { latestListeners.delete(notify); };
    },
    clearHistory() {
      if (history.length === 0) return;
      history = [];
      historyListeners.forEach((notify) => notify());
    },
    stop() {
      clearTimeout(flushTimer);
      clearTimeout(expiryTimer);
      flushTimer = undefined;
      expiryTimer = undefined;
      pending = [];
      if (latest) {
        latest = null;
        latestListeners.forEach((notify) => notify());
      }
    },
  };
}

export type BridgeEventLog = ReturnType<typeof createBridgeEventLog>;
