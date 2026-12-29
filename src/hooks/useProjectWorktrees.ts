import { useCallback, useEffect, useRef, useState } from "react";
import type { ProjectWorktrees } from "../types";

const MIN_REFRESH_INTERVAL_MS = 10_000;

/**
 * 查詢已知專案目前的 Git 工作樹。路徑變更時立即查詢；視窗取得焦點與其他時機由呼叫端觸發，
 * 未指定 force 時會略過短時間內的重複查詢。
 */
export function useProjectWorktrees(
  paths: string[],
  load: (paths: string[]) => Promise<ProjectWorktrees[]>,
) {
  const [discovered, setDiscovered] = useState<ProjectWorktrees[]>([]);
  const latest = useRef({ paths, load });
  latest.current = { paths, load };
  const revision = useRef(0);
  const lastStartedAt = useRef(-Infinity);

  const refresh = useCallback(async (force = false) => {
    const now = performance.now();
    if (!force && now - lastStartedAt.current < MIN_REFRESH_INTERVAL_MS) return;
    const request = ++revision.current;
    lastStartedAt.current = now;
    const { paths: current, load: run } = latest.current;
    try {
      const next = current.length > 0 ? await run(current) : [];
      if (revision.current === request) setDiscovered(next);
    } catch (error) {
      // 背景更新失敗時保留上次結果，下次觸發再試。
      console.warn("failed to list project worktrees", error);
    }
  }, []);

  const add = useCallback((project: ProjectWorktrees) => {
    revision.current += 1;
    setDiscovered((current) => [...current, project]);
  }, []);

  const pathsKey = paths.join("\n");
  useEffect(() => {
    void refresh(true);
  }, [pathsKey, refresh]);

  useEffect(() => {
    const handleFocus = () => void refresh();
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [refresh]);

  return { discovered, refresh, add };
}
