import { useCallback, useEffect, useRef, useState, type DragEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import packageJson from "../../package.json";
import appIcon from "../../src-tauri/icons/icon.png";
import { useI18n } from "../i18n/I18nProvider";
import { useSidebarPreference } from "../hooks/useSidebarPreference";
import type { ProjectGroup, RealtimeStatus } from "../types";
import { normalizePath, type SidebarProjectTree } from "../utils/sidebarWorktrees";
import { ContextMenu } from "./ContextMenu";
import { IconButton } from "./ui/IconButton";
import { SidebarResizeHandle } from "./SidebarResizeHandle";
import { SidebarWorktreeMenu } from "./SidebarWorktreeMenu";
import {
  AgentsIcon,
  ChevronRightIcon,
  CloseIcon,
  DashboardIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PinIcon,
  RefreshIcon,
  StatsIcon,
  SettingsIcon,
} from "./Icons";

type SidebarProps = {
  activeView: string;
  isSidebarCollapsed: boolean;
  realtimeStatus: RealtimeStatus;
  lastRealtimeSyncAt: string | null;
  sessionsIsFetching: boolean;
  pinnedTrees: SidebarProjectTree[];
  openTrees: SidebarProjectTree[];
  initialExpandedGroups?: string[];
  worktreeReveal: { key: string } | null;
  onSaveExpandedGroups: (keys: string[]) => Promise<unknown>;
  onExpansionError: (error: unknown) => void;
  openProjectKeys: string[];
  onNavigate: (view: string) => void;
  onOpenProject: (projectKey: string) => void;
  onCloseProject: (projectKey: string) => void;
  onClearOpenProjects: () => void;
  onReorderOpenProjects: (newKeys: string[]) => void;
  onReorderPinnedProjects: (newKeys: string[]) => void;
  onPinProject: (key: string) => void;
  onTogglePinProject: (key: string) => void;
  onOpenProjectFolder: (path: string) => void;
  onCopyProjectPath: (path: string) => void;
  onCollapseToggle: () => void;
  onRefresh: () => void;
  sessionRefreshNotice?: string;
  onConfigurePath: () => void;
  onRequestProjectPicker: (expanded: ReadonlySet<string>) => void;
  onWorktreeMenuOpen: () => void;
};

const WORKTREE_MENU_OPEN_DELAY_MS = 200;
const WORKTREE_MENU_CLOSE_DELAY_MS = 200;

type DragSource = "pinned" | "open";
type DragState = { key: string; source: DragSource };

const serializeDragState = (dragState: DragState) => JSON.stringify(dragState);

const projectInitialTones = ["blue", "green", "peach", "violet"] as const;

function getProjectInitialTone(path: string) {
  let hash = 0;
  for (const character of normalizePath(path)) {
    hash = (Math.imul(hash, 31) + (character.codePointAt(0) ?? 0)) >>> 0;
  }
  return projectInitialTones[hash % projectInitialTones.length];
}

const readDragState = (dataTransfer: DataTransfer): DragState | null => {
  try {
    const value: unknown = JSON.parse(dataTransfer.getData("text/plain"));
    if (
      typeof value === "object"
      && value !== null
      && "key" in value
      && typeof value.key === "string"
      && "source" in value
      && (value.source === "pinned" || value.source === "open")
    ) {
      return { key: value.key, source: value.source };
    }
  } catch {
    return null;
  }
  return null;
};

export function Sidebar({
  activeView,
  isSidebarCollapsed,
  realtimeStatus,
  lastRealtimeSyncAt,
  sessionsIsFetching,
  pinnedTrees,
  openTrees,
  initialExpandedGroups,
  worktreeReveal,
  onSaveExpandedGroups,
  onExpansionError,
  openProjectKeys,
  onNavigate,
  onOpenProject,
  onCloseProject,
  onClearOpenProjects,
  onReorderOpenProjects,
  onReorderPinnedProjects,
  onPinProject,
  onTogglePinProject,
  onOpenProjectFolder,
  onCopyProjectPath,
  onCollapseToggle,
  onRefresh,
  sessionRefreshNotice,
  onConfigurePath,
  onRequestProjectPicker,
  onWorktreeMenuOpen,
}: SidebarProps) {
  const { t } = useI18n();
  const { value: expandedGroups, update: updateExpandedGroups } = useSidebarPreference(
    initialExpandedGroups, onSaveExpandedGroups, onExpansionError,
  );
  const [revealedGroups, setRevealedGroups] = useState<string[]>([]);
  useEffect(() => {
    if (!worktreeReveal) return;
    const { key } = worktreeReveal;
    setRevealedGroups((groups) => groups.includes(key) ? groups : [...groups, key]);
  }, [worktreeReveal]);

  const expandedGroupKeys = new Set([...expandedGroups, ...revealedGroups]);
  const toggleWorktreeGroup = (key: string) => {
    if (revealedGroups.includes(key)) {
      setRevealedGroups((groups) => groups.filter((group) => group !== key));
    }
    void updateExpandedGroups((groups) => expandedGroupKeys.has(key)
      ? groups.filter((group) => group !== key)
      : [...groups, key]);
  };

  const [dragState, setDragState] = useState<DragState | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const [isDraggingOverPinned, setIsDraggingOverPinned] = useState(false);
  const [projectMenu, setProjectMenu] = useState<{ x: number; y: number; group: ProjectGroup; groupKey: string } | null>(null);
  const [focusHint, setFocusHint] = useState<{ key: string; text: string; top: number; left: number } | null>(null);
  const closeProjectMenu = useCallback(() => setProjectMenu(null), []);
  const dragStateRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);

  const [worktreeMenu, setWorktreeMenu] = useState<{ key: string; anchor: HTMLElement; autoFocus: boolean } | null>(null);
  const worktreeMenuTimer = useRef<number | undefined>(undefined);
  const cancelWorktreeMenuTimer = useCallback(() => window.clearTimeout(worktreeMenuTimer.current), []);
  const closeWorktreeMenu = useCallback(() => {
    cancelWorktreeMenuTimer();
    setWorktreeMenu(null);
  }, [cancelWorktreeMenuTimer]);
  const openWorktreeMenu = (key: string, anchor: HTMLElement, autoFocus: boolean) => {
    cancelWorktreeMenuTimer();
    setFocusHint(null);
    setWorktreeMenu({ key, anchor, autoFocus });
    onWorktreeMenuOpen();
  };
  const scheduleWorktreeMenu = (action: () => void, delay: number) => {
    cancelWorktreeMenuTimer();
    worktreeMenuTimer.current = window.setTimeout(action, delay);
  };
  const scheduleWorktreeMenuClose = () => scheduleWorktreeMenu(closeWorktreeMenu, WORKTREE_MENU_CLOSE_DELAY_MS);
  useEffect(() => closeWorktreeMenu, [isSidebarCollapsed, closeWorktreeMenu]);

  const realtimeLabel =
    sessionsIsFetching
      ? t("dashboard.status.scanning")
      : realtimeStatus === "error"
        ? t("dashboard.status.realtimeError")
        : realtimeStatus === "active"
          ? t("dashboard.status.realtimeActive")
          : t("dashboard.status.realtimeConnecting");

  const clearDragState = () => {
    dragStateRef.current = null;
    setDragState(null);
    setDragOverKey(null);
    setIsDraggingOverPinned(false);
  };

  const handleDragStart = (key: string, source: DragSource, e: DragEvent<HTMLButtonElement>) => {
    // setData 是必須的，否則瀏覽器會顯示禁止符號並取消 drag
    closeWorktreeMenu();
    const nextDragState = { key, source };
    e.dataTransfer.setData("text/plain", serializeDragState(nextDragState));
    e.dataTransfer.effectAllowed = "move";
    dragStateRef.current = nextDragState;
    setDragState(nextDragState);
    setDragOverKey(null);
    setIsDraggingOverPinned(false);
    suppressClickRef.current = true;
  };

  const handleDragEnd = () => {
    clearDragState();
    // 僅抑制瀏覽器在拖曳結束後緊接著產生的 click，避免影響下一次正常點擊。
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 0);
  };

  const handleDragOverItem = (
    e: DragEvent<HTMLDivElement>,
    targetKey: string,
    targetSource: DragSource,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";

    const currentDragState = dragStateRef.current;
    const isPinningOpenProject = currentDragState?.source === "open" && targetSource === "pinned";
    if (!currentDragState || (currentDragState.source !== targetSource && !isPinningOpenProject)) return;
    if (isPinningOpenProject) {
      setDragOverKey(null);
      setIsDraggingOverPinned(true);
      return;
    }
    setDragOverKey(currentDragState.key === targetKey ? null : targetKey);
  };

  const handleDropOnItem = (
    e: DragEvent<HTMLDivElement>,
    targetKey: string,
    targetSource: DragSource,
  ) => {
    e.preventDefault();
    e.stopPropagation();

    const currentDragState = dragStateRef.current ?? readDragState(e.dataTransfer);
    const isPinningOpenProject = currentDragState?.source === "open" && targetSource === "pinned";
    if (!currentDragState || (currentDragState.source !== targetSource && !isPinningOpenProject)) return;

    if (isPinningOpenProject) {
      onPinProject(currentDragState.key);
      clearDragState();
      return;
    }

    const sourceKey = currentDragState.key;
    if (sourceKey === targetKey) {
      clearDragState();
      return;
    }

    const orderedKeys = (targetSource === "pinned" ? pinnedTrees : openTrees).map(({ parent }) => parent.key);
    const from = orderedKeys.indexOf(sourceKey);
    const to = orderedKeys.indexOf(targetKey);
    if (from === -1 || to === -1) {
      clearDragState();
      return;
    }

    const next = [...orderedKeys];
    next.splice(from, 1);
    next.splice(to, 0, sourceKey);
    if (targetSource === "pinned") {
      onReorderPinnedProjects(next);
    } else {
      onReorderOpenProjects(next);
    }
    clearDragState();
  };

  const handleDragOverPinned = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";

    const currentDragState = dragStateRef.current;
    if (!currentDragState || currentDragState.source !== "open") return;
    setDragOverKey(null);
    setIsDraggingOverPinned(true);
  };

  const handleDragLeavePinned = (e: DragEvent<HTMLDivElement>) => {
    const relatedTarget = e.relatedTarget;
    if (!(relatedTarget instanceof Node) || !e.currentTarget.contains(relatedTarget)) {
      setIsDraggingOverPinned(false);
    }
  };

  const handleDropOnPinned = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();

    const currentDragState = dragStateRef.current ?? readDragState(e.dataTransfer);
    if (!currentDragState || currentDragState.source !== "open") return;
    onPinProject(currentDragState.key);
    clearDragState();
  };

  const handleOpenProject = (projectKey: string, event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail > 0 && suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    closeWorktreeMenu();
    onOpenProject(projectKey);
  };

  const handleProjectContextMenu = (event: MouseEvent<HTMLElement>, group: ProjectGroup, groupKey: string) => {
    event.preventDefault();
    setFocusHint(null);
    closeWorktreeMenu();
    setProjectMenu({ x: event.clientX, y: event.clientY, group, groupKey });
  };

  const renderProjectMenu = () => {
    if (!projectMenu) return null;
    const { group, groupKey } = projectMenu;
    const isPinned = pinnedTrees.some(({ parent }) => parent.key === groupKey);
    const isOpen = openProjectKeys.includes(group.key) || activeView === group.key;
    const runAction = (action: () => void) => {
      closeProjectMenu();
      action();
    };
    return (
      <ContextMenu x={projectMenu.x} y={projectMenu.y} onClose={closeProjectMenu}>
        {isOpen ? (
          <button type="button" role="menuitem" className="dropdown-menu-item" onClick={() => runAction(() => onCloseProject(group.key))}>
            {t("sidebar.menu.close")}
          </button>
        ) : null}
        <button type="button" role="menuitem" className="dropdown-menu-item" onClick={() => runAction(() => onTogglePinProject(group.key))}>
          {isPinned ? t("sidebar.menu.unpin") : t("sidebar.menu.pin")}
        </button>
        <div className="context-menu-separator" role="separator" />
        <button type="button" role="menuitem" className="dropdown-menu-item" onClick={() => runAction(() => onOpenProjectFolder(group.pathLabel))}>
          {t("sidebar.menu.openFolder")}
        </button>
        <button type="button" role="menuitem" className="dropdown-menu-item" onClick={() => runAction(() => onCopyProjectPath(group.pathLabel))}>
          {t("sidebar.menu.copyPath")}
        </button>
      </ContextMenu>
    );
  };

  const getGroupTooltip = (group: ProjectGroup) => {
    const branchLabel = group.branchLabel?.trim();
    return branchLabel ? `${group.title} · ${branchLabel}` : group.title;
  };

  const renderGroupLabel = (group: ProjectGroup) => {
    const branchLabel = group.branchLabel?.trim();
    return (
      <span className={`sidebar-group-label-wrap${branchLabel ? " sidebar-group-label-wrap--with-branch" : ""}`}>
        <span className="sidebar-pinned-item-label">{group.title}</span>
        {branchLabel ? <span className="sidebar-branch-label">· {branchLabel}</span> : null}
      </span>
    );
  };

  const renderTree = ({ parent, children }: SidebarProjectTree, source: DragSource, index: number) => {
    const isPinned = source === "pinned";
    const initialTone = getProjectInitialTone(parent.pathLabel);
    const itemClass = isPinned ? "sidebar-pinned-item" : "sidebar-open-item";
    const expanded = expandedGroupKeys.has(parent.key);
    const childrenId = `sidebar-worktrees-${encodeURIComponent(parent.key)}`;
    const dragging = dragState?.source === source && dragState.key === parent.key;
    const dragOver = dragState?.source === source && dragOverKey === parent.key;
    const sourceIndex = dragOver
      ? (isPinned ? pinnedTrees : openTrees).findIndex((tree) => tree.parent.key === dragState.key)
      : -1;

    const renderRow = (project: ProjectGroup, child = false) => {
      const current = activeView === project.key;
      // 側欄收折時子列不顯示，改由父列標示目前所在的群組。
      const active = current
        || (isSidebarCollapsed && !child && children.some(({ key }) => key === activeView));
      const branch = project.branchLabel?.trim() || t("sidebar.worktree.noBranch");
      const label = child ? `${parent.title} · ${branch}` : getGroupTooltip(project);
      const hint = [label, project.pathLabel, child && project.sessions.length === 0 ? t("sidebar.worktree.noSessions") : null]
        .filter(Boolean).join("\n");
      const hasWorktreeMenu = isSidebarCollapsed && !child && children.length > 0;
      const canClose = !isPinned && openProjectKeys.includes(project.key);
      return (
        <div key={project.key} className={`${itemClass}${child ? " sidebar-worktree-child" : " sidebar-worktree-parent"}`}>
          <button
            type="button"
            draggable={!child}
            className={`sidebar-link ${isPinned ? "" : "sidebar-open-item-label"}${active ? " active" : ""}`}
            title={hasWorktreeMenu ? undefined : hint}
            aria-haspopup={hasWorktreeMenu ? "menu" : undefined}
            aria-expanded={hasWorktreeMenu ? worktreeMenu?.key === project.key : undefined}
            aria-label={label}
            aria-current={current ? "page" : active ? "true" : undefined}
            aria-describedby={focusHint?.key === project.key ? "sidebar-project-hint" : undefined}
            onClick={(event) => handleOpenProject(project.key, event)}
            onContextMenu={(event) => handleProjectContextMenu(event, project, parent.key)}
            onFocus={(event) => {
              if (!event.currentTarget.matches(":focus-visible")) return;
              const { right, top } = event.currentTarget.getBoundingClientRect();
              setFocusHint({ key: project.key, text: hint, left: right, top });
            }}
            onBlur={() => setFocusHint(null)}
            onKeyDown={hasWorktreeMenu ? (event) => {
              if (event.key !== "ArrowRight") return;
              event.preventDefault();
              openWorktreeMenu(project.key, event.currentTarget, true);
            } : undefined}
            onPointerEnter={hasWorktreeMenu ? (event) => {
              if (event.pointerType === "touch" || dragState || projectMenu) return;
              if (worktreeMenu?.key === project.key) {
                cancelWorktreeMenuTimer();
                return;
              }
              const anchor = event.currentTarget;
              scheduleWorktreeMenu(() => openWorktreeMenu(project.key, anchor, false), WORKTREE_MENU_OPEN_DELAY_MS);
            } : undefined}
            onPointerLeave={hasWorktreeMenu ? scheduleWorktreeMenuClose : undefined}
            onPointerDown={() => { suppressClickRef.current = false; }}
            onDragStart={child ? undefined : (event) => handleDragStart(parent.key, source, event)}
            onDragEnd={child ? undefined : handleDragEnd}
          >
            {!child ? (
              <span className="sidebar-link-icon sidebar-pinned-initial" data-tone={initialTone} aria-hidden="true">
                {project.title.charAt(0).toUpperCase()}
                {isPinned ? (
                  <span className="sidebar-pin-badge"><PinIcon size={9} /></span>
                ) : null}
              </span>
            ) : null}
            {child ? <span className="sidebar-pinned-item-label">{branch}</span> : renderGroupLabel(project)}
          </button>
          {!isSidebarCollapsed && !child && children.length > 0 ? (
            <IconButton
              className="sidebar-worktree-toggle"
              label={t(expanded ? "sidebar.worktree.collapse" : "sidebar.worktree.expand", { name: parent.title })}
              aria-expanded={expanded}
              aria-controls={childrenId}
              onClick={() => toggleWorktreeGroup(parent.key)}
            >
              <ChevronRightIcon size={14} />
            </IconButton>
          ) : null}
          {canClose ? (
            <button
              type="button"
              className="sidebar-open-item-close"
              title={t("sidebar.closeProject")}
              aria-label={`${t("sidebar.closeProject")} ${label}`}
              onClick={() => onCloseProject(project.key)}
            >
              <CloseIcon size={14} />
            </button>
          ) : null}
        </div>
      );
    };

    return (
      <div
        key={parent.key}
        className={`sidebar-worktree-tree${dragging ? " sidebar-worktree-tree--dragging" : ""}${dragOver ? ` sidebar-worktree-tree--drop-${sourceIndex < index ? "after" : "before"}` : ""}`}
        onDragOver={(event) => handleDragOverItem(event, parent.key, source)}
        onDrop={(event) => handleDropOnItem(event, parent.key, source)}
      >
        {renderRow(parent)}
        {!isSidebarCollapsed && children.length > 0 ? (
          <div id={childrenId} className="sidebar-worktree-children" hidden={!expanded}>
            {expanded && children.map((child) => renderRow(child, true))}
          </div>
        ) : null}
      </div>
    );
  };

  const worktreeMenuTree = worktreeMenu && isSidebarCollapsed
    ? [...pinnedTrees, ...openTrees].find(({ parent, children }) => parent.key === worktreeMenu.key && children.length > 0)
    : undefined;

  return (
    <aside id="app-sidebar" className="sidebar">
      <div className="sidebar-brand">
        <img className="sidebar-brand-icon" src={appIcon} alt="" />
        <div className="sidebar-brand-copy">
          <h1 className="topbar-title">{t("app.title")}</h1>
        </div>
        <button
          type="button"
          id="sidebar-collapse"
          className="sidebar-collapse-button"
          onClick={onCollapseToggle}
          aria-label={isSidebarCollapsed ? t("sidebar.expand") : t("sidebar.collapse")}
          title={isSidebarCollapsed ? t("sidebar.expand") : t("sidebar.collapse")}
          aria-expanded={!isSidebarCollapsed}
        >
          {isSidebarCollapsed ? <PanelLeftOpenIcon size={18} /> : <PanelLeftCloseIcon size={18} />}
        </button>
      </div>

      <nav className="sidebar-menu" onScroll={() => setFocusHint(null)}>
        <button
          type="button"
          className={`sidebar-link ${activeView === "dashboard" ? "active" : ""}`}
          title={t("sidebar.menu.dashboard")}
          aria-current={activeView === "dashboard" ? "page" : undefined}
          onClick={() => onNavigate("dashboard")}
        >
          <span className="sidebar-link-icon"><DashboardIcon size={18} /></span>
          <span>{t("sidebar.menu.dashboard")}</span>
        </button>
        <button
          type="button"
          className={`sidebar-link ${activeView === "analytics" ? "active" : ""}`}
          title={t("sidebar.menu.analytics")}
          aria-label={t("sidebar.menu.analytics")}
          aria-current={activeView === "analytics" ? "page" : undefined}
          onClick={() => onNavigate("analytics")}
        >
          <span className="sidebar-link-icon"><StatsIcon size={18} /></span>
          <span>{t("sidebar.menu.analytics")}</span>
        </button>
        <div className="sidebar-project-divider">
          <div className="sidebar-section-divider" aria-hidden="true" />
          <button
            type="button"
            className="sidebar-project-new"
            title={t("sidebar.newProject")}
            aria-label={t("sidebar.newProject")}
            onClick={() => onRequestProjectPicker(expandedGroupKeys)}
          >
            <span className="sidebar-project-new-label">{t("sidebar.newProjectLabel")}</span>
          </button>
        </div>

        {pinnedTrees.length > 0 || dragState?.source === "open" ? (
          <div
            className={`sidebar-section sidebar-pinned-section ${isDraggingOverPinned ? "sidebar-section--drop-target" : ""}`}
            onDragOver={handleDragOverPinned}
            onDragLeave={handleDragLeavePinned}
            onDrop={handleDropOnPinned}
          >
            <div className="sidebar-section-list">
              {pinnedTrees.length > 0
                ? pinnedTrees.map((tree, index) => renderTree(tree, "pinned", index))
                : <span className="sidebar-worktree-pin-target" title={t("sidebar.pinnedProjects")}><PinIcon size={14} /></span>}
            </div>
          </div>
        ) : null}

        {openTrees.length > 0 ? (
          <>
            {/* 分隔線列：左側線條 + 右側全部關閉按鈕（collapsed 時按鈕淡出、只留分隔線） */}
            <div className="sidebar-open-section-header">
              <div className="sidebar-open-section-divider" aria-hidden="true" />
              <button
                type="button"
                className="sidebar-open-section-clear"
                title={t("sidebar.clearOpen")}
                onClick={onClearOpenProjects}
              >
                ↓ {t("sidebar.clearOpen")}
              </button>
            </div>

            <div className="sidebar-section-list">
              {openTrees.map((tree, index) => renderTree(tree, "open", index))}
            </div>
          </>
        ) : null}
      </nav>

      <footer className="sidebar-footer">
        <button
          type="button"
          className={`sidebar-link ${activeView === "agents-global" ? "active" : ""}`}
          title={t("agents.nav")}
          aria-current={activeView === "agents-global" ? "page" : undefined}
          onClick={() => onNavigate("agents-global")}
        >
          <span className="sidebar-link-icon"><AgentsIcon size={16} /></span>
          <span>{t("agents.nav")}</span>
        </button>
        <button
          type="button"
          className={`sidebar-link ${activeView === "settings" ? "active" : ""}`}
          title={t("sidebar.menu.settings")}
          aria-current={activeView === "settings" ? "page" : undefined}
          onClick={onConfigurePath}
        >
          <span className="sidebar-link-icon"><SettingsIcon size={16} /></span>
          <span>{t("sidebar.menu.settings")}</span>
        </button>

        <div className="sidebar-version">
          <strong>v{packageJson.version}</strong>
        </div>

        {sessionRefreshNotice && <p className="placeholder-copy" role="status">{sessionRefreshNotice}</p>}
        <div className="sidebar-realtime-row">
          <div className={`sidebar-realtime realtime-${realtimeStatus}`}>
            <span className="realtime-dot" />
            <span className="sidebar-realtime-label">
              {realtimeLabel}
              {lastRealtimeSyncAt ? ` · ${lastRealtimeSyncAt}` : ""}
            </span>
          </div>
          <button
            type="button"
            className="sidebar-icon-button"
            title={t("app.actions.refresh")}
            aria-label={t("app.actions.refresh")}
            onClick={onRefresh}
          >
            <RefreshIcon size={16} />
          </button>
        </div>
      </footer>
      {renderProjectMenu()}
      {worktreeMenu && worktreeMenuTree ? (
        <SidebarWorktreeMenu
          key={worktreeMenu.key}
          tree={worktreeMenuTree}
          anchor={worktreeMenu.anchor}
          activeView={activeView}
          autoFocus={worktreeMenu.autoFocus}
          onOpenProject={onOpenProject}
          onClose={closeWorktreeMenu}
          onPointerEnter={cancelWorktreeMenuTimer}
          onPointerLeave={scheduleWorktreeMenuClose}
        />
      ) : null}
      <SidebarResizeHandle collapsed={isSidebarCollapsed} onCollapseToggle={onCollapseToggle} />
      {focusHint && createPortal(
        <div
          id="sidebar-project-hint"
          role="tooltip"
          className="sidebar-project-hint"
          style={{ top: focusHint.top, left: focusHint.left }}
        >
          {focusHint.text}
        </div>,
        document.body,
      )}
    </aside>
  );
}
