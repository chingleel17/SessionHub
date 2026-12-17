import type { SessionInfo, SortKey } from "../types";
import { prioritizeSessionSource } from "./sessionCatalog";

export type SessionUpdatedRange = "all" | "week" | "month" | "custom";
type UpdatedRangeBounds = { start: number | null; end: number | null };

const SESSIONS_PAGE_SIZE = 20;

export function getUpdatedRangeBounds(range: SessionUpdatedRange, customStart: string, customEnd: string): UpdatedRangeBounds | null {
  const now = new Date();
  if (range === "week") {
    const start = new Date(now);
    start.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    start.setHours(0, 0, 0, 0);
    return { start: start.getTime(), end: null };
  }
  if (range === "month") {
    return { start: new Date(now.getFullYear(), now.getMonth(), 1).getTime(), end: null };
  }
  if (range !== "custom") return { start: null, end: null };
  if (customStart && customEnd && customStart > customEnd) return null;
  const start = customStart ? new Date(`${customStart}T00:00:00`).getTime() : null;
  const end = customEnd ? new Date(`${customEnd}T23:59:59.999`).getTime() : null;
  return { start, end };
}

export function matchesSessionFilters(
  session: SessionInfo,
  providers: string[],
  tags: string[],
  bounds: UpdatedRangeBounds | null,
): boolean {
  if (providers.length > 0 && !providers.includes(session.provider)) return false;
  if (!tags.every((tag) => session.tags.includes(tag))) return false;
  if (bounds === null) return true;
  const updatedAt = Date.parse(session.updatedAt ?? "");
  return !Number.isNaN(updatedAt)
    && (bounds.start === null || updatedAt >= bounds.start)
    && (bounds.end === null || updatedAt <= bounds.end);
}

type ProjectSessionFilters = {
  searchTerm: string;
  sortKey: SortKey;
  selectedTags: string[];
  showEmptySessions: boolean;
  selectedProviders: string[];
  updatedRange: SessionUpdatedRange;
  customRange: { start: string; end: string };
  contentMatchIds: Set<string> | null;
  analyticsSource?: SessionInfo;
};

export function selectProjectSessions(sessions: SessionInfo[], filters: ProjectSessionFilters) {
  const { searchTerm, sortKey, selectedTags, showEmptySessions, selectedProviders, updatedRange,
    customRange, contentMatchIds, analyticsSource } = filters;
  const term = searchTerm.trim().toLowerCase();
  const bounds = getUpdatedRangeBounds(updatedRange, customRange.start, customRange.end);
  const visible: SessionInfo[] = [];
  let hiddenCount = 0;

  for (const session of sessions) {
    if (!matchesSessionFilters(session, selectedProviders, selectedTags, bounds)) continue;
    const matchesMetadata = !term || [session.id, session.summary ?? "", session.notes ?? "", session.tags.join(" ")]
      .some((value) => value.toLowerCase().includes(term));
    // The hidden count is based on metadata, even when content search is on.
    if (!session.hasEvents && matchesMetadata) hiddenCount++;
    if ((showEmptySessions || session.hasEvents) && (matchesMetadata || contentMatchIds?.has(session.id))) {
      visible.push(session);
    }
  }

  visible.sort((left, right) => {
    switch (sortKey) {
      case "createdAt":
        return (right.createdAt ?? "").localeCompare(left.createdAt ?? "");
      case "summary":
        return (left.summary?.trim() || left.id).localeCompare(right.summary?.trim() || right.id);
      default:
        return (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "");
    }
  });

  return { filteredSessions: prioritizeSessionSource(visible, analyticsSource), hiddenCount };
}

export function paginateProjectSessions(sessions: SessionInfo[], page: number) {
  const start = (page - 1) * SESSIONS_PAGE_SIZE;
  const end = Math.min(start + SESSIONS_PAGE_SIZE, sessions.length);
  return {
    paginatedSessions: sessions.slice(start, end),
    totalPages: Math.ceil(sessions.length / SESSIONS_PAGE_SIZE),
    pageStart: sessions.length === 0 ? 0 : start + 1,
    pageEnd: end,
  };
}
