export function createSessionRefresh() {
  let pendingRefresh: Promise<unknown> | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  return {
    scan<T>(signal: AbortSignal, read: (manual: boolean) => Promise<T>): Promise<T> {
      // 取消查詢不會中止 IPC；等待前一次讀取結束，再讓新查詢更新快取。
      const result = queue.then(() => {
        signal.throwIfAborted();
        return read(pendingRefresh !== undefined);
      });
      queue = result.catch(() => undefined);
      return result;
    },
    refresh(reload: () => Promise<unknown>): Promise<unknown> {
      pendingRefresh ??= Promise.resolve().then(reload).finally(() => {
        pendingRefresh = undefined;
      });
      return pendingRefresh;
    },
  };
}
