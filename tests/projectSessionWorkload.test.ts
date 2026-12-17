import { expect, spyOn, test } from "bun:test";
import type { SessionInfo, SortKey } from "../src/types";
import { paginateProjectSessions, selectProjectSessions } from "../src/utils/projectSessions";
import { interactionFixture, workloadSizes } from "./interactionWorkloadFixtures";

type Filters = Parameters<typeof selectProjectSessions>[1];
const filters: Filters = {
  searchTerm: " NEEDLE ",
  selectedProviders: ["copilot"],
  selectedTags: ["work"],
  updatedRange: "custom",
  customRange: { start: "2026-12-02", end: "2026-12-27" },
  sortKey: "updatedAt",
  showEmptySessions: false,
  contentMatchIds: new Set(["session-2", "session-3", "session-6", "session-7"]),
};

// Reference: cbb5917:src/components/ProjectView.tsx, the three filter/sort calls.
function c2ProjectSessions(sessions: SessionInfo[], options: Filters) {
  function filterAndSort(showEmpty: boolean, contentMatches: Set<string> | null) {
    const term = options.searchTerm.trim().toLowerCase();
    const start = Date.parse(`${options.customRange.start}T00:00:00`);
    const end = Date.parse(`${options.customRange.end}T23:59:59.999`);
    return sessions.filter((session) => {
      const updated = Date.parse(session.updatedAt ?? "");
      return options.selectedProviders.includes(session.provider)
        && (showEmpty || session.hasEvents)
        && updated >= start && updated <= end
        && options.selectedTags.every((tag) => session.tags.includes(tag))
        && (!term || [session.id, session.summary ?? "", session.notes ?? "", session.tags.join(" ")]
          .some((value) => value.toLowerCase().includes(term)) || contentMatches?.has(session.id));
    }).sort((left, right) => {
      if (options.sortKey === "summary") {
        return (left.summary?.trim() || left.id).localeCompare(right.summary?.trim() || right.id);
      }
      return (right[options.sortKey] ?? "").localeCompare(left[options.sortKey] ?? "");
    });
  }

  const sorted = filterAndSort(options.showEmptySessions, options.contentMatchIds);
  const source = options.analyticsSource;
  const filteredSessions = source ? [
    source,
    ...sorted.filter((session) => session.id !== source.id || session.provider !== source.provider),
  ] : sorted;
  return {
    filteredSessions,
    hiddenCount: filterAndSort(true, null).length - filterAndSort(false, null).length,
  };
}

function countSorts(run: () => ReturnType<typeof selectProjectSessions>) {
  const sort = spyOn(Array.prototype, "sort");
  try {
    const result = run();
    return { result, sorts: sort.mock.calls.length };
  } finally {
    sort.mockRestore();
  }
}

test.each(workloadSizes)("C2 篩選對照：%i 個 Sessions / %i 份規格", (sessionCount, specCount) => {
  const { sessions, specs } = interactionFixture(sessionCount, specCount);
  const options = { ...filters, analyticsSource: sessions[2] };
  const before = countSorts(() => c2ProjectSessions(sessions, options));
  const after = countSorts(() => selectProjectSessions(sessions, options));
  expect(after.result).toEqual(before.result);
  expect([before.sorts, after.sorts]).toEqual([3, 1]);
  const page = paginateProjectSessions(after.result.filteredSessions, 1);
  expect(page.paginatedSessions).toEqual(before.result.filteredSessions.slice(0, 20));
  console.log(`[sort] sessions=${sessionCount} specs=${specs.specs.length} sorts=3→1 matches=${after.result.filteredSessions.length} hidden=${after.result.hiddenCount}`);
});

test("三種排序、合併內容命中、來源去重與保留舊分頁邊界", () => {
  const { sessions } = interactionFixture(800, 15);
  sessions[12] = { ...sessions[12], updatedAt: null };
  sessions[13] = { ...sessions[13], provider: "claude" };
  sessions[14] = { ...sessions[14], tags: [] };
  for (const sortKey of ["updatedAt", "createdAt", "summary"] satisfies SortKey[]) {
    for (const showEmptySessions of [true, false]) {
      for (const analyticsSource of [sessions[2], sessions[10], undefined]) {
        const options = { ...filters, sortKey, showEmptySessions, analyticsSource };
        const actual = selectProjectSessions(sessions, options);
        expect(actual).toEqual(c2ProjectSessions(sessions, options));
        expect(actual.filteredSessions).toContain(sessions[6]); // 僅內容命中
        expect(actual.filteredSessions.includes(sessions[7])).toBe(showEmptySessions);
        expect(actual.hiddenCount).toBe(selectProjectSessions(sessions, { ...options, contentMatchIds: null }).hiddenCount);
        if (analyticsSource) {
          expect(actual.filteredSessions[0]).toBe(analyticsSource);
          expect(actual.filteredSessions.filter((session) => session.id === analyticsSource.id)).toHaveLength(1);
        }
        const second = paginateProjectSessions(actual.filteredSessions, 2);
        expect(second.paginatedSessions).toEqual(actual.filteredSessions.slice(20, 40));
        expect([second.pageStart, second.pageEnd]).toEqual([21, 40]);
        expect(second.totalPages).toBe(Math.ceil(actual.filteredSessions.length / 20));
      }
    }
  }
  expect(paginateProjectSessions([], 1)).toEqual({ paginatedSessions: [], pageStart: 0, pageEnd: 0, totalPages: 0 });
});
