import type { QueryClient } from "@tanstack/react-query";
import type { SessionInfo, SessionStats } from "../types";

export const SESSION_STATS_STALE_TIME = 60_000;

type SessionStatsSource = Pick<SessionInfo, "id" | "provider" | "sessionDir">;

function sessionStatsQueryKey(session: SessionStatsSource) {
  return ["session_stats", session.provider, session.id, session.sessionDir] as const;
}

export function supportsSessionStats(session: SessionStatsSource): boolean {
  return Boolean(session.sessionDir) && ["copilot", "claude", "opencode"].includes(session.provider);
}

export function getSessionStatsDirectories(catalog: SessionInfo[] | undefined): string[] {
  return (catalog ?? [])
    .filter((session) => supportsSessionStats(session) && (!session.isArchived || session.hasEvents))
    .map((session) => session.sessionDir)
    .sort((left, right) => left.localeCompare(right));
}

export async function loadSessionStats(
  client: QueryClient,
  bulkKey: readonly unknown[],
  session: SessionStatsSource | undefined,
  readStats: (sessionDir: string) => Promise<SessionStats | null>,
): Promise<SessionStats | null> {
  if (!session || !supportsSessionStats(session)) {
    return null;
  }

  const bulk = client.getQueryState<Record<string, SessionStats>>(bulkKey);
  const cached = bulk?.data?.[session.sessionDir];
  if (cached && bulk && !bulk.isInvalidated &&
      Date.now() - bulk.dataUpdatedAt < SESSION_STATS_STALE_TIME) {
    return cached;
  }

  return client.fetchQuery({
    queryKey: sessionStatsQueryKey(session),
    queryFn: () => readStats(session.sessionDir),
    staleTime: SESSION_STATS_STALE_TIME,
    retry: false,
  });
}
