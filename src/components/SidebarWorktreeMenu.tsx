import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n/I18nProvider";
import type { SidebarProjectTree } from "../utils/sidebarWorktrees";
import { focusFirstMenuItem, handleMenuNavigation } from "./ContextMenu";

type SidebarWorktreeMenuProps = {
  tree: SidebarProjectTree;
  anchor: HTMLElement;
  activeView: string;
  /** 以鍵盤開啟時將焦點移入選單，滑鼠移入時不搶焦點。 */
  autoFocus: boolean;
  onOpenProject: (projectKey: string) => void;
  onClose: () => void;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
};

const MENU_MARGIN = 8;

/** 側欄收折時，在專案圖示旁列出同組工作目錄的浮動選單。 */
export function SidebarWorktreeMenu({
  tree: { parent, children },
  anchor,
  activeView,
  autoFocus,
  onOpenProject,
  onClose,
  onPointerEnter,
  onPointerLeave,
}: SidebarWorktreeMenuProps) {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const positioned = position !== null;

  useLayoutEffect(() => {
    const { right, top } = anchor.getBoundingClientRect();
    const height = menuRef.current?.offsetHeight ?? 0;
    setPosition({
      left: right + 4,
      top: Math.max(MENU_MARGIN, Math.min(top, window.innerHeight - height - MENU_MARGIN)),
    });
  }, [anchor, children.length]);

  useEffect(() => {
    if (positioned && autoFocus) focusFirstMenuItem(menuRef.current);
  }, [positioned, autoFocus]);

  useEffect(() => {
    const isInside = (target: EventTarget | null) => target instanceof Node && menuRef.current?.contains(target);
    const handleOutside = (event: Event) => {
      if (!isInside(event.target)) onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (isInside(document.activeElement)) anchor.focus();
      onClose();
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("scroll", handleOutside, true);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("scroll", handleOutside, true);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div
      ref={menuRef}
      className="dropdown-menu context-menu sidebar-worktree-menu"
      role="menu"
      aria-label={t("sidebar.worktree.menu", { name: parent.title })}
      style={{ ...position, visibility: positioned ? "visible" : "hidden" }}
      onKeyDown={handleMenuNavigation}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onBlur={(event) => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) onClose();
      }}
    >
      <div className="sidebar-worktree-menu-title" aria-hidden="true">{parent.title}</div>
      {[parent, ...children].map((project) => {
        const notes = [
          project === parent ? t("sidebar.worktree.main") : null,
          project.sessions.length === 0 ? t("sidebar.worktree.noSessions") : null,
        ].filter(Boolean);
        return (
          <button
            key={project.key}
            type="button"
            role="menuitem"
            className="dropdown-menu-item"
            title={project.pathLabel}
            aria-current={project.key === activeView ? "page" : undefined}
            onClick={() => {
              onClose();
              onOpenProject(project.key);
            }}
          >
            <span className="sidebar-worktree-menu-branch">
              {project.branchLabel?.trim() || t("sidebar.worktree.noBranch")}
            </span>
            {notes.length > 0 ? <small>{notes.join(" · ")}</small> : null}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
