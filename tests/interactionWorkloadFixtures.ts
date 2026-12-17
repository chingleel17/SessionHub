import type { OpenSpecData, SessionInfo } from "../src/types";

export function interactionFixture(sessionCount: number, specCount: number) {
  const sessions: SessionInfo[] = Array.from({ length: sessionCount }, (_, index) => ({
    id: `session-${index}`,
    provider: "copilot",
    sessionDir: `synthetic/sessions/${index}`,
    summary: index % 4 < 2 ? `Needle ${index}` : `Other ${index}`,
    createdAt: new Date(Date.UTC(2026, 10, (index % 28) + 1)).toISOString(),
    updatedAt: new Date(Date.UTC(2026, 11, (index % 28) + 1)).toISOString(),
    tags: index % 5 ? ["work"] : ["other"],
    hasEvents: index % 4 !== 0 && index % 4 !== 3,
    hasPlan: false,
    parseError: false,
    isArchived: false,
    sourceReadOnly: false,
  }));
  const specs: OpenSpecData = {
    schema: "spec-driven",
    activeChanges: [],
    archivedChanges: [],
    specs: Array.from({ length: specCount }, (_, index) => ({
      name: `spec-${index}`,
      path: `synthetic/openspec/specs/spec-${index}/spec.md`,
    })),
  };
  return { sessions, specs };
}

export const workloadSizes = [[60, 15], [800, 15], [800, 175]] as const;
