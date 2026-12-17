import { useQueries } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { SessionInfo, SessionStats, SessionTodo } from "../types";

type TodoSession = Pick<SessionInfo, "provider" | "sessionDir">;
export type SessionTodoReader = (sessionDir: string) => Promise<SessionTodo[]>;

const EMPTY_TODOS: SessionTodo[] = [];

function todoDirectory(session: TodoSession) {
  return session.provider === "copilot" && session.sessionDir?.trim() ? session.sessionDir : null;
}

type VisibleSessionTodosProps = {
  sessions: readonly TodoSession[];
  stats: Readonly<Record<string, SessionStats | undefined>>;
  onRead: SessionTodoReader;
  children: (getTodos: (session: TodoSession) => { todos: SessionTodo[]; isLoading: boolean }) => ReactNode;
};

export function VisibleSessionTodos({ sessions, stats, onRead, children }: VisibleSessionTodosProps) {
  const directories = new Set<string>();
  for (const session of sessions) {
    const directory = todoDirectory(session);
    if (directory) directories.add(directory);
  }

  const queryDirectories = [...directories];
  const results = useQueries({
    queries: queryDirectories.map((sessionDir) => ({
      queryKey: ["session_todos", sessionDir],
      queryFn: () => onRead(sessionDir),
      staleTime: 60_000,
      refetchInterval: (): number | false => stats[sessionDir]?.isLive ? 30_000 : false,
    })),
  });
  const byDirectory = new Map(queryDirectories.map((directory, index) => [directory, results[index]]));

  return children((session) => {
    const directory = todoDirectory(session);
    const result = directory ? byDirectory.get(directory) : undefined;
    return { todos: result?.data ?? EMPTY_TODOS, isLoading: result?.isLoading ?? false };
  });
}
