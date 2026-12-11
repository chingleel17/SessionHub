import type { ProjectGroup, SessionInfo } from "../types";

export type SessionIdentity = Pick<SessionInfo, "provider" | "id">;

function isSameSession(session: SessionIdentity, target: SessionIdentity) {
  return session.provider === target.provider && session.id === target.id;
}

export function findSessionSource(sessions: SessionInfo[] | undefined, target: SessionIdentity) {
  return sessions?.find((session) => isSameSession(session, target));
}

export function filterVisibleSessions(sessions: SessionInfo[] | undefined, showArchived: boolean) {
  return showArchived ? sessions : sessions?.filter((session) => !session.isArchived);
}

export function includeSourceProject(projects: ProjectGroup[], sourceProject: ProjectGroup): ProjectGroup[] {
  if (!projects.some(({ key }) => key === sourceProject.key)) return [...projects, sourceProject];
  return projects.map((project) => project.key === sourceProject.key
    ? { ...project, sessions: [...project.sessions, ...sourceProject.sessions] }
    : project);
}

export function prioritizeSessionSource(sessions: SessionInfo[], source: SessionInfo | undefined): SessionInfo[] {
  return source ? [source, ...sessions.filter((session) => !isSameSession(session, source))] : sessions;
}
