import type { SessionInfo } from "../types";

export function getSessionTitle(session: Pick<SessionInfo, "summary" | "id">): string {
  return session.summary?.trim() || session.id;
}
