import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider";
import { compareProviders } from "../utils/providerOrder";
import type {
  AnalyticsReport,
  ProjectGroup,
  QuotaSnapshot,
  SessionActivityStatus,
  SessionInfo,
} from "../types";
import { getProviderAbbr, getProviderLabel } from "../utils/providerLabel";
import { DashboardAnalyticsPanel } from "./DashboardAnalyticsPanel";
import { ArchiveIcon, ChevronRightIcon, DashboardIcon, FocusIcon, FolderIcon, StatsIcon, TerminalIcon } from "./Icons";
import { QuotaOverview } from "./QuotaOverview";
import { IconButton } from "./ui/IconButton";

type Props = {
  sessionsIsLoading: boolean;
  sessionsIsFetching: boolean;
  sessionsIsError: boolean;
  sessionsError: unknown;
  groupedProjects: ProjectGroup[];
  recentSessions: SessionInfo[];
  dashboardPeriod: "week" | "month";
  onPeriodChange: (period: "week" | "month") => void;
  onOpenProject: (projectKey: string) => void;
  onOpenRecentSession: (session: SessionInfo) => void;
  activityStatusMap: Map<string, SessionActivityStatus>;
  onResumeSession: (session: SessionInfo) => void;
  launchingTarget: string | null;
  onFocusTerminal: (session: SessionInfo) => void;
  viewMode: "list" | "kanban";
  onViewModeChange: (mode: "list" | "kanban") => void;
  analyticsReport: AnalyticsReport | undefined;
  analyticsCollapsed: boolean;
  analyticsLoading: boolean;
  analyticsRefreshing: boolean;
  analyticsError: string | null;
  analyticsStale: boolean;
  analyticsTimeZoneUnavailable: boolean;
  analyticsDisplayedPeriod: "week" | "month";
  onAnalyticsRetry: () => void;
  onAnalyticsToggleCollapsed: () => void;
  onOpenAnalytics: (bucket?: { startAt: string; endAt: string }) => void;
  onUseUtcAnalyticsFallback: () => void;
  quotaSnapshots?: QuotaSnapshot[];
  enableQuotaMonitoring?: boolean;
  quotaEnabledProviders?: string[];
  onRefreshQuota?: (provider?: string) => void;
  onConsumeResetCredit?: () => void;
  resetCreditBusy?: boolean;
};

const RECENT_TITLE_MAX_LEN = 80;
const PROJECT_LAST_SESSION_MAX_LEN = 60;
const DONE_INITIAL_LIMIT = 10;
const DONE_LOAD_MORE_STEP = 10;
const KANBAN_COL_WIDTHS_KEY = "sessionhub.kanban.columnWidths";
const KANBAN_COLUMN_COUNT = 4;
const KANBAN_AVERAGE_COLUMN_WIDTH = 100 / KANBAN_COLUMN_COUNT;
const KANBAN_MIN_COLUMN_WIDTH = 10;
const KANBAN_RESIZER_WIDTH = 6;
const KANBAN_TOTAL_RESIZER_WIDTH = KANBAN_RESIZER_WIDTH * (KANBAN_COLUMN_COUNT - 1);
const KANBAN_WIDTH_SUM_TOLERANCE = 0.001;
const KANBAN_DEFAULT_COLUMN_WIDTHS = Array<number>(KANBAN_COLUMN_COUNT).fill(KANBAN_AVERAGE_COLUMN_WIDTH);

function truncate(text: string, maxLen: number): string {
  return text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;
}

function getSessionTitle(session: SessionInfo) {
  return session.summary?.trim() || session.id;
}

function getProjectShortName(cwd?: string | null): string | null {
  if (!cwd) return null;
  const parts = cwd.replace(/\//g, "\\").split("\\").filter(Boolean);
  return parts[parts.length - 1] ?? null;
}

function getSessionProjectName(session: SessionInfo): string | null {
  return session.repoName?.trim() || getProjectShortName(session.repoRoot ?? session.cwd);
}

function formatCompactNumber(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}K`;
  return String(value);
}

function getActivityStatusLabel(t: (k: string) => string, status?: SessionActivityStatus): { label: string; cls: string } {
  if (!status) return { label: t("dashboard.kanban.status.idle"), cls: "kanban-status-idle" };
  switch (status.status) {
    case "active": return { label: t(`dashboard.kanban.detail.${status.detail ?? "working"}`), cls: "kanban-status-active" };
    case "waiting": return { label: t("dashboard.kanban.status.waiting"), cls: "kanban-status-waiting" };
    case "done": return { label: t("dashboard.kanban.status.done"), cls: "kanban-status-done" };
    default: return { label: t("dashboard.kanban.status.idle"), cls: "kanban-status-idle" };
  }
}

export function normalizeColumnWidths(widths: unknown): number[] {
  if (
    !Array.isArray(widths)
    || widths.length !== KANBAN_COLUMN_COUNT
    || widths.some((width) => typeof width !== "number" || !Number.isFinite(width) || width < KANBAN_MIN_COLUMN_WIDTH)
  ) {
    return [...KANBAN_DEFAULT_COLUMN_WIDTHS];
  }

  const normalized = [...widths] as number[];
  const total = normalized.reduce((sum, width) => sum + width, 0);
  if (Math.abs(total - 100) > KANBAN_WIDTH_SUM_TOLERANCE) {
    return [...KANBAN_DEFAULT_COLUMN_WIDTHS];
  }

  const widestIndex = normalized.indexOf(Math.max(...normalized));
  normalized[widestIndex] += 100 - total;
  return normalized;
}

export function resizeAdjacentColumns(startWidths: number[], colIndex: number, deltaPercent: number): number[] {
  const normalized = normalizeColumnWidths(startWidths);
  const adjacentTotal = normalized[colIndex] + normalized[colIndex + 1];
  const newLeft = Math.max(
    KANBAN_MIN_COLUMN_WIDTH,
    Math.min(normalized[colIndex] + deltaPercent, adjacentTotal - KANBAN_MIN_COLUMN_WIDTH),
  );
  normalized[colIndex] = newLeft;
  normalized[colIndex + 1] = adjacentTotal - newLeft;
  return normalizeColumnWidths(normalized);
}

export function loadColumnWidths(): number[] {
  try {
    const stored = localStorage.getItem(KANBAN_COL_WIDTHS_KEY);
    if (stored) {
      return normalizeColumnWidths(JSON.parse(stored) as unknown);
    }
  } catch { /* ignore */ }
  return [...KANBAN_DEFAULT_COLUMN_WIDTHS];
}

export function saveColumnWidths(widths: number[]) {
  try {
    localStorage.setItem(KANBAN_COL_WIDTHS_KEY, JSON.stringify(normalizeColumnWidths(widths)));
  } catch { /* ignore */ }
}

// ─── KanbanProjectCard ────────────────────────────────────────────────────────

const SESSIONS_PER_PROJECT_CARD = 3;
/** 專案卡片標題列可容納的 provider 標籤數，超出者以 +N 呈現以免擠壓專案名。 */
const PROVIDERS_PER_PROJECT_CARD = 2;

function KanbanProjectCard({
  projectName,
  projectKey,
  branchLabel,
  sessions,
  activityStatusMap,
  onResumeSession,
  launchingTarget,
  onFocusTerminal,
  onOpenProject,
}: {
  projectName: string;
  projectKey: string;
  branchLabel: string | null;
  sessions: SessionInfo[];
  activityStatusMap: Map<string, SessionActivityStatus>;
  onResumeSession: (session: SessionInfo) => void;
  launchingTarget: string | null;
  onFocusTerminal: (session: SessionInfo) => void;
  onOpenProject: (key: string) => void;
}) {
  const { t } = useI18n();

  const providers = [...new Set(sessions.map((s) => s.provider))].sort(compareProviders);
  const visibleProviders = providers.slice(0, PROVIDERS_PER_PROJECT_CARD);
  const hiddenProviders = providers.slice(PROVIDERS_PER_PROJECT_CARD);
  const lastUpdated = sessions
    .map((s) => s.updatedAt)
    .filter((v): v is string => Boolean(v))
    .sort()
    .pop();

  const visibleSessions = sessions.slice(0, SESSIONS_PER_PROJECT_CARD);
  const hiddenCount = sessions.length - visibleSessions.length;

  return (
    <div className="kanban-project-card">
      <button
        type="button"
        className="kanban-project-card-header"
        onClick={() => onOpenProject(projectKey)}
        title={t("dashboard.kanban.openProject")}
      >
        <FolderIcon size={15} className="kanban-project-icon" aria-hidden="true" />
        <strong className="kanban-project-name" title={projectName}>{projectName}</strong>
        {branchLabel ? (
          <span className="kanban-project-branch" title={branchLabel}>{branchLabel}</span>
        ) : null}
        <span className="kanban-project-count">{sessions.length}</span>
        <span className="kanban-project-providers">
          {visibleProviders.map((p) => (
            <span
              key={p}
              className={`provider-tag provider-tag--${p}`}
              title={getProviderLabel(p)}
            >
              {getProviderAbbr(p)}
            </span>
          ))}
          {hiddenProviders.length > 0 ? (
            <span
              className="kanban-project-providers-more"
              title={hiddenProviders.map(getProviderLabel).join("、")}
            >
              +{hiddenProviders.length}
            </span>
          ) : null}
        </span>
        {lastUpdated ? <span className="kanban-project-time">{lastUpdated.slice(0, 10)}</span> : null}
        <ChevronRightIcon size={14} className="kanban-project-goto" aria-hidden="true" />
      </button>

      <div className="kanban-project-sessions">
        {visibleSessions.map((session) => {
          const activityStatus = activityStatusMap.get(session.id);
          const { label, cls } = getActivityStatusLabel(t as (k: string) => string, activityStatus);
          const sessionTitle = session.summary?.trim() || session.id;

          return (
            <div key={session.id} className="kanban-session-row">
              <span className={`kanban-activity-badge ${cls}`}>{label}</span>
              <span className="kanban-session-summary" title={sessionTitle}>
                {truncate(sessionTitle, 60)}
              </span>
              <div className="kanban-session-actions">
                <IconButton
                  className="kanban-action-btn"
                  disabled={launchingTarget !== null}
                  aria-busy={launchingTarget === `session:${session.id}` || undefined}
                  onClick={(e) => { e.stopPropagation(); onResumeSession(session); }}
                  label={launchingTarget === `session:${session.id}` ? t("session.actions.opening") : t("session.actions.openTool")}
                >
                  {launchingTarget === `session:${session.id}` ? <span className="ui-button-spinner" aria-hidden="true" /> : <TerminalIcon size={13} />}
                </IconButton>
                <IconButton
                  className="kanban-action-btn"
                  onClick={(e) => { e.stopPropagation(); onFocusTerminal(session); }}
                  label={t("session.actions.focusTerminal")}
                >
                  <FocusIcon size={13} />
                </IconButton>
              </div>
            </div>
          );
        })}
        {hiddenCount > 0 ? (
          <button
            type="button"
            className="kanban-project-more-btn"
            onClick={() => onOpenProject(projectKey)}
          >
            +{hiddenCount} {t("dashboard.kanban.moreSessions")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ─── KanbanBoard ──────────────────────────────────────────────────────────────

type ProjectBucket = { projectName: string; projectKey: string; branchLabel: string | null; sessions: SessionInfo[] };

function KanbanBoard({
  groupedProjects,
  activityStatusMap,
  onResumeSession,
  launchingTarget,
  onFocusTerminal,
  onOpenProject,
}: {
  groupedProjects: ProjectGroup[];
  activityStatusMap: Map<string, SessionActivityStatus>;
  onResumeSession: (session: SessionInfo) => void;
  launchingTarget: string | null;
  onFocusTerminal: (session: SessionInfo) => void;
  onOpenProject: (key: string) => void;
}) {
  const { t } = useI18n();
  const [columnWidths, setColumnWidths] = useState<number[]>(loadColumnWidths);
  const [doneLimit, setDoneLimit] = useState(DONE_INITIAL_LIMIT);
  const boardRef = useRef<HTMLDivElement>(null);
  const widthsRef = useRef(columnWidths);
  const dragRef = useRef<{ colIndex: number; startX: number; startWidths: number[] } | null>(null);

  useEffect(() => { widthsRef.current = columnWidths; }, [columnWidths]);
  useEffect(() => { saveColumnWidths(columnWidths); }, [columnWidths]);
  useEffect(() => { setDoneLimit(DONE_INITIAL_LIMIT); }, [groupedProjects]);

  const columns: { key: string; label: string; buckets: ProjectBucket[] }[] = [
    { key: "active", label: t("dashboard.kanban.column.active"), buckets: [] },
    { key: "waiting", label: t("dashboard.kanban.column.waiting"), buckets: [] },
    { key: "idle", label: t("dashboard.kanban.column.idle"), buckets: [] },
    { key: "done", label: t("dashboard.kanban.column.done"), buckets: [] },
  ];

  for (const project of groupedProjects) {
    const sessionsByStatus = new Map<string, SessionInfo[]>();
    for (const session of project.sessions) {
      const statusKey = session.isArchived ? "done" : (activityStatusMap.get(session.id)?.status ?? "idle");
      const groupedSessions = sessionsByStatus.get(statusKey) ?? [];
      groupedSessions.push(session);
      sessionsByStatus.set(statusKey, groupedSessions);
    }

    for (const [statusKey, sessions] of sessionsByStatus.entries()) {
      const col = columns.find((column) => column.key === statusKey) ?? columns[2];
      col.buckets.push({
        projectName: project.title,
        projectKey: project.key,
        branchLabel: project.branchLabel ?? null,
        sessions,
      });
    }
  }

  for (const col of columns) {
    col.buckets.sort((a, b) => {
      const aTime = a.sessions.map((s) => s.updatedAt).filter(Boolean).sort().pop() ?? "";
      const bTime = b.sessions.map((s) => s.updatedAt).filter(Boolean).sort().pop() ?? "";
      return bTime.localeCompare(aTime);
    });
  }

  const colSessionCounts = columns.map((c) =>
    c.buckets.reduce((sum, b) => sum + b.sessions.length, 0),
  );

  const handleResizerMouseDown = useCallback((colIndex: number, e: React.MouseEvent) => {
    e.preventDefault();
    dragRef.current = { colIndex, startX: e.clientX, startWidths: [...widthsRef.current] };

    const onMouseMove = (me: MouseEvent) => {
      if (!dragRef.current || !boardRef.current) return;
      const { colIndex: ci, startX, startWidths } = dragRef.current;
      const boardWidth = boardRef.current.getBoundingClientRect().width;
      const availableWidth = boardWidth - KANBAN_TOTAL_RESIZER_WIDTH;
      if (availableWidth <= 0) return;
      const deltaPercent = ((me.clientX - startX) / availableWidth) * 100;
      setColumnWidths(resizeAdjacentColumns(startWidths, ci, deltaPercent));
    };

    const onMouseUp = () => {
      dragRef.current = null;
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
    };

    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
  }, []);

  return (
    <div ref={boardRef} className="kanban-board">
      {columns.flatMap((col, idx) => {
        const isDone = col.key === "done";
        const visibleBuckets = isDone ? col.buckets.slice(0, doneLimit) : col.buckets;
        const hasMore = isDone && col.buckets.length > doneLimit;

        const colEl = (
          <div
            key={col.key}
            className="kanban-column"
            style={{ flexGrow: columnWidths[idx] }}
          >
            <div className="kanban-column-header">
              <span className="kanban-column-title">{col.label}</span>
              <span className="kanban-column-count">{colSessionCounts[idx]}</span>
            </div>
            <div className="kanban-column-cards">
              {visibleBuckets.map((bucket) => (
                <KanbanProjectCard
                  key={bucket.projectKey}
                  projectName={bucket.projectName}
                  projectKey={bucket.projectKey}
                  branchLabel={bucket.branchLabel}
                  sessions={bucket.sessions}
                  activityStatusMap={activityStatusMap}
                  onResumeSession={onResumeSession}
                  launchingTarget={launchingTarget}
                  onFocusTerminal={onFocusTerminal}
                  onOpenProject={onOpenProject}
                />
              ))}
              {visibleBuckets.length === 0 ? (
                <p className="kanban-empty">{t("dashboard.kanban.empty")}</p>
              ) : null}
              {hasMore ? (
                <button
                  type="button"
                  className="kanban-load-more-btn"
                  onClick={() => setDoneLimit((v) => v + DONE_LOAD_MORE_STEP)}
                >
                  {t("dashboard.kanban.loadMore")} ({col.buckets.length - doneLimit})
                </button>
              ) : null}
            </div>
          </div>
        );

        if (idx < columns.length - 1) {
          return [
            colEl,
            <div
              key={`resizer-${idx}`}
              className="kanban-column-resizer"
              onMouseDown={(e) => handleResizerMouseDown(idx, e)}
              onDoubleClick={(e) => {
                e.preventDefault();
                setColumnWidths([...KANBAN_DEFAULT_COLUMN_WIDTHS]);
              }}
            />,
          ];
        }
        return [colEl];
      })}
    </div>
  );
}

export function DashboardView({
  sessionsIsLoading,
  sessionsIsFetching,
  sessionsIsError,
  sessionsError,
  groupedProjects,
  recentSessions,
  dashboardPeriod,
  onPeriodChange,
  onOpenProject,
  onOpenRecentSession,
  activityStatusMap,
  onResumeSession,
  launchingTarget,
  onFocusTerminal,
  viewMode,
  onViewModeChange,
  analyticsReport,
  analyticsCollapsed,
  analyticsLoading,
  analyticsRefreshing,
  analyticsError,
  analyticsStale,
  analyticsTimeZoneUnavailable,
  analyticsDisplayedPeriod,
  onAnalyticsRetry,
  onAnalyticsToggleCollapsed,
  onOpenAnalytics,
  onUseUtcAnalyticsFallback,
  quotaSnapshots = [],
  quotaEnabledProviders = [],
  enableQuotaMonitoring = true,
  onRefreshQuota,
  onConsumeResetCredit,
  resetCreditBusy,
}: Props) {
  const { t, locale } = useI18n();

  // Filter quota snapshots by enabled providers
  const filteredQuotaSnapshots = quotaSnapshots.filter((snap) =>
    quotaEnabledProviders.includes(snap.provider),
  );
  const activeProjectCount = groupedProjects.length;
  const allSessions = groupedProjects.flatMap((p) => p.sessions);
  const totalSessionCount = allSessions.length;
  const archivedCount = allSessions.filter((s) => s.isArchived).length;
  const parseErrorCount = allSessions.filter((s) => s.parseError).length;

  const loading = sessionsIsLoading;
  const fetching = sessionsIsFetching;
  const currentReport = analyticsDisplayedPeriod === dashboardPeriod && !analyticsStale ? analyticsReport : undefined;
  const tokens = currentReport?.summary.totalTokens.knownValue;
  const points = currentReport?.summary.copilotPoints.knownValue;
  const interactions = currentReport?.series.reduce((total, bucket) => total + bucket.interactionCount, 0);

  return (
    <section className="dashboard-layout">
      <div className="dashboard-summary">
        <div className="dashboard-segments">
          <div className="dashboard-segment-group" role="group" aria-label={t("dashboard.viewMode.label")}>
            <button type="button" aria-pressed={viewMode === "kanban"} onClick={() => onViewModeChange("kanban")}>
              {t("dashboard.viewMode.kanban")}
            </button>
            <button type="button" aria-pressed={viewMode === "list"} onClick={() => onViewModeChange("list")}>
              {t("dashboard.viewMode.list")}
            </button>
          </div>
          <div className="dashboard-segment-group" role="group" aria-label={t("dashboard.stats.period.label")}>
            <button type="button" aria-pressed={dashboardPeriod === "week"} onClick={() => onPeriodChange("week")}>
              {t("dashboard.stats.period.week")}
            </button>
            <button type="button" aria-pressed={dashboardPeriod === "month"} onClick={() => onPeriodChange("month")}>
              {t("dashboard.stats.period.month")}
            </button>
          </div>
        </div>
        <div className="stat-cards-row">
          <div className="stat-card stat-card--sessions">
            <DashboardIcon className="stat-card-icon" aria-hidden="true" />
            <strong className="stat-card-value">{loading ? "…" : formatCompactNumber(totalSessionCount)}</strong>
            <span className="stat-card-label">{t("dashboard.stats.totalSessions")}</span>
          </div>
          <div className="stat-card stat-card--projects">
            <FolderIcon className="stat-card-icon" aria-hidden="true" />
            <strong className="stat-card-value">{loading ? "…" : activeProjectCount}</strong>
            <span className="stat-card-label">{t("dashboard.stats.activeProjects")}</span>
          </div>
          <div className="stat-card stat-card--archived">
            <ArchiveIcon className="stat-card-icon" aria-hidden="true" />
            <strong className="stat-card-value">{loading ? "…" : archivedCount}</strong>
            <span className="stat-card-label">{t("dashboard.stats.archivedSessions")}</span>
          </div>
          <div className="stat-card stat-card--tokens">
            <StatsIcon className="stat-card-icon" aria-hidden="true" />
            <strong className="stat-card-value">{tokens == null ? "—" : formatCompactNumber(tokens)}</strong>
            <span className="stat-card-label">{t("dashboard.stats.totalTokens")}</span>
          </div>
          <div className="stat-card stat-card--interactions">
            <TerminalIcon className="stat-card-icon" aria-hidden="true" />
            <strong className="stat-card-value">{interactions === undefined ? "—" : formatCompactNumber(interactions)}</strong>
            <span className="stat-card-label">{t("dashboard.stats.totalInteractions")}</span>
          </div>
          <div className="stat-card stat-card--cost">
            <StatsIcon className="stat-card-icon" aria-hidden="true" />
            <strong className="stat-card-value">{points == null ? "—" : new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(points)}</strong>
            <span className="stat-card-label">{t("analytics.summary.copilotPoints")}</span>
          </div>
          {parseErrorCount > 0 ? (
            <div className="stat-card stat-card--errors">
              <span className="stat-card-icon" aria-hidden="true">⚠</span>
              <strong className="stat-card-value">{loading ? "…" : parseErrorCount}</strong>
              <span className="stat-card-label">{t("dashboard.stats.parseErrors")}</span>
            </div>
          ) : null}
        </div>
      </div>

      {sessionsIsError ? (
        <article className="info-card status-card status-card-error">
          <h3>{t("dashboard.status.errorTitle")}</h3>
          <p className="placeholder-copy">
            {sessionsError instanceof Error
              ? sessionsError.message
              : t("dashboard.status.errorDescription")}
          </p>
        </article>
      ) : null}

      {viewMode === "kanban" ? (
        <div className="kanban-scroll">
          <KanbanBoard
            groupedProjects={groupedProjects}
            activityStatusMap={activityStatusMap}
            onResumeSession={onResumeSession}
            launchingTarget={launchingTarget}
            onFocusTerminal={onFocusTerminal}
            onOpenProject={onOpenProject}
          />
        </div>
      ) : (
        <section className="content-grid dashboard-list">
          <article className="info-card">
            <div className="section-heading">
              <h3>{t("dashboard.projects.title")}</h3>
              <span>{t("dashboard.projects.subtitle")}</span>
            </div>

             <div className="project-list">
               {groupedProjects.length > 0 ? (
                 groupedProjects.map((project) => {
                    const lastSession = project.sessions[0];
                    const lastSessionTitle = lastSession?.summary?.trim() || null;
                    return (
                     <button
                       key={project.key}
                       type="button"
                       className="project-item"
                       onClick={() => onOpenProject(project.key)}
                     >
                        <div className="project-item-info">
                          <strong>
                            {project.title}
                            {project.branchLabel ? ` (${project.branchLabel})` : ""}
                          </strong>
                          <p>{project.pathLabel}</p>
                         {lastSessionTitle ? (
                           <p className="project-last-session-title">
                             {truncate(lastSessionTitle, PROJECT_LAST_SESSION_MAX_LEN)}
                           </p>
                         ) : null}
                       </div>

                       <div className="project-meta">
                         <span>
                           {project.sessions.length} {t("dashboard.projects.sessionCountSuffix")}
                         </span>
                         <span>{project.updatedAtLabel}</span>
                       </div>
                     </button>
                   );
                 })
               ) : (
                 <p className="dashboard-empty-state">{t("dashboard.projects.empty")}</p>
               )}
             </div>
           </article>

          <article className="info-card">
            <div className="section-heading">
              <h3>{t("dashboard.recent.title")}</h3>
              <span className="recent-subtitle-row">
                <span>{fetching ? t("dashboard.status.scanning") : t("dashboard.recent.subtitle")}</span>
              </span>
            </div>

            <ul className="feature-list feature-list-tight">
              {recentSessions.length > 0 ? (
                recentSessions.map((session) => {
                  const fullTitle = getSessionTitle(session);
                   const projectName = getSessionProjectName(session);
                   return (
                    <li key={session.id}>
                      <div className="recent-session-item">
                        <button
                          type="button"
                          className="inline-link"
                          title={fullTitle}
                          onClick={() => onOpenRecentSession(session)}
                        >
                          {truncate(fullTitle, RECENT_TITLE_MAX_LEN)}
                        </button>
                        {projectName ? (
                          <span className="recent-session-project">
                            {projectName}
                            {session.gitBranch ? ` (${session.gitBranch})` : ""}
                          </span>
                        ) : null}
                      </div>
                    </li>
                  );
                })
              ) : (
                <li className="dashboard-empty-state dashboard-empty-state--list">
                  {t("dashboard.recent.empty")}
                </li>
              )}
            </ul>
          </article>
        </section>
      )}

      {enableQuotaMonitoring && filteredQuotaSnapshots.length > 0 ? (
        <article className="info-card" style={{ padding: 0, overflow: "hidden" }}>
          <QuotaOverview
            snapshots={filteredQuotaSnapshots}
            onRefresh={onRefreshQuota}
            onRefreshProvider={(provider) => onRefreshQuota?.(provider)}
            onConsumeResetCredit={onConsumeResetCredit}
            resetBusy={resetCreditBusy}
          />
        </article>
      ) : null}

      <DashboardAnalyticsPanel
        report={analyticsReport}
        displayedPeriod={analyticsDisplayedPeriod}
        isStaleResult={analyticsStale}
        timeZoneUnavailable={analyticsTimeZoneUnavailable}
        collapsed={analyticsCollapsed}
        isLoading={analyticsLoading}
        isRefreshing={analyticsRefreshing}
        errorMessage={analyticsError}
        onRetry={onAnalyticsRetry}
        onToggleCollapsed={onAnalyticsToggleCollapsed}
        onOpenAnalytics={onOpenAnalytics}
        onUseUtcFallback={onUseUtcAnalyticsFallback}
      />
    </section>
  );
}
