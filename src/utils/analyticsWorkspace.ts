import type { AnalyticsQuery, AnalyticsWorkspaceSnapshot } from "../types";

export function restrictAnalyticsProviders(query: AnalyticsQuery, enabled: readonly string[]): AnalyticsQuery {
  const providers = query.providers.filter((provider) => enabled.includes(provider));
  return providers.length === query.providers.length ? query : { ...query, providers };
}

export type RetainedAnalyticsSnapshot = {
  key: string;
  snapshot: AnalyticsWorkspaceSnapshot;
};

export function selectAnalyticsSnapshot(
  key: string,
  current: AnalyticsWorkspaceSnapshot | undefined,
  retained: RetainedAnalyticsSnapshot | null,
): AnalyticsWorkspaceSnapshot | undefined {
  return current ?? (retained?.key === key ? retained.snapshot : undefined);
}

export function isConsistentAnalyticsSnapshot(
  snapshot: AnalyticsWorkspaceSnapshot,
  minimumRevision: number,
  page: number,
  pageSize: number,
): boolean {
  const { report, sessionPage } = snapshot;
  return report.revision >= minimumRevision
    && sessionPage.status === "ready"
    && sessionPage.revision === report.revision
    && sessionPage.page === page
    && sessionPage.pageSize === pageSize;
}
