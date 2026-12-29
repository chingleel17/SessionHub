import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider";
import type { ProjectGroup, ProjectHiddenReason } from "../types";
import { CloseIcon, EyeIcon, EyeOffIcon } from "./Icons";
import { Button } from "./ui/Button";
import { Checkbox } from "./ui/Checkbox";
import { IconButton } from "./ui/IconButton";

type ProjectPickerDialogProps = {
  projects: ProjectGroup[];
  /** 預設不顯示的專案與原因。 */
  hiddenReasons: ReadonlyMap<string, ProjectHiddenReason>;
  isLoading: boolean;
  busyProjectKey: string | null;
  onClose: () => void;
  onBrowse: () => void;
  onToggleHidden: (projectKey: string) => void;
  onOpenProject: (projectKey: string) => void;
  onPinProject: (projectKey: string) => void;
  isProjectPinned: (projectKey: string) => boolean;
};

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
}

export function ProjectPickerDialog({
  projects,
  hiddenReasons,
  isLoading,
  busyProjectKey,
  onClose,
  onBrowse,
  onToggleHidden,
  onOpenProject,
  onPinProject,
  isProjectPinned,
}: ProjectPickerDialogProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  const [query, setQuery] = useState("");
  const [showHidden, setShowHidden] = useState(false);

  const terms = query.toLowerCase().replace(/\//g, "\\").split(/\s+/).filter(Boolean);
  const matches = projects.filter((project) => {
    const text = [project.title, project.branchLabel ?? "", project.pathLabel].join("\n").toLowerCase().replace(/\//g, "\\");
    return terms.every((term) => text.includes(term));
  });
  const visible = showHidden ? matches : matches.filter(({ key }) => !hiddenReasons.has(key));
  const hiddenCount = matches.filter(({ key }) => hiddenReasons.has(key)).length;

  useEffect(() => {
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    searchRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;

      const focusableElements = getFocusableElements(dialog);
      if (focusableElements.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusableElements[0];
      const last = focusableElements[focusableElements.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      restoreFocusRef.current?.focus();
    };
  }, [onClose]);

  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <article
        ref={dialogRef}
        className="dialog-card dialog-card--solid project-picker-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-picker-title"
        aria-describedby="project-picker-description"
        tabIndex={-1}
      >
        <header className="project-picker-header">
          <div>
            <h3 id="project-picker-title">{t("sidebar.projectPicker.title")}</h3>
            <p id="project-picker-description">{t("sidebar.projectPicker.description")}</p>
          </div>
          <button
            type="button"
            className="project-picker-close"
            aria-label={t("sidebar.projectPicker.close")}
            title={t("sidebar.projectPicker.close")}
            onClick={onClose}
          >
            <CloseIcon size={16} />
          </button>
        </header>

        <div className="project-picker-toolbar">
          <input
            ref={searchRef}
            type="search"
            value={query}
            placeholder={t("sidebar.projectPicker.search")}
            aria-label={t("sidebar.projectPicker.search")}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Button variant="primary" disabled={Boolean(busyProjectKey)} onClick={onBrowse}>
            {t("sidebar.projectPicker.browse")}
          </Button>
        </div>
        {!isLoading && (hiddenCount > 0 || showHidden) ? (
          <Checkbox className="project-picker-hidden-toggle" checked={showHidden} onChange={(event) => setShowHidden(event.target.checked)}>
            {t("sidebar.projectPicker.showHidden", { count: hiddenCount })}
          </Checkbox>
        ) : null}

        {isLoading || visible.length === 0 ? (
          <p className="project-picker-empty" role="status">
            {t(isLoading
              ? "sidebar.projectPicker.loading"
              : terms.length > 0 ? "sidebar.projectPicker.noMatches" : "sidebar.projectPicker.empty")}
          </p>
        ) : (
          <div className="project-picker-list">
            {visible.map((project) => {
              const reason = hiddenReasons.get(project.key);
              const hideLabel = t(reason === "hidden" ? "sidebar.projectPicker.unhide" : "sidebar.projectPicker.hide");
              return (
              <div className="project-picker-item" key={project.key}>
                <div className="project-picker-item-info">
                  <strong title={project.title}>{project.title}</strong>
                  {project.branchLabel ? (
                    <span className="project-picker-branch">· {project.branchLabel}</span>
                  ) : null}
                  <code title={project.pathLabel}>{project.pathLabel}</code>
                  {reason || project.sessions.length === 0 ? (
                    <span className="project-picker-branch">
                      {[
                        reason ? t(`sidebar.projectPicker.reason.${reason}`) : null,
                        project.sessions.length === 0 ? t("sidebar.worktree.noSessions") : null,
                      ].filter(Boolean).join(" · ")}
                    </span>
                  ) : null}
                </div>
                <div className="project-picker-item-actions">
                  {!reason || reason === "hidden" ? (
                    <IconButton
                      label={`${hideLabel} ${project.title}`}
                      disabled={Boolean(busyProjectKey)}
                      onClick={() => onToggleHidden(project.key)}
                    >
                      {reason ? <EyeIcon size={16} /> : <EyeOffIcon size={16} />}
                    </IconButton>
                  ) : null}
                  <Button
                    variant="secondary"
                    disabled={Boolean(busyProjectKey)}
                    aria-label={`${t("sidebar.projectPicker.open")} ${project.title}`}
                    onClick={() => onOpenProject(project.key)}
                  >
                    {t("sidebar.projectPicker.open")}
                  </Button>
                  {!isProjectPinned(project.key) ? (
                    <Button
                      variant="primary"
                      disabled={Boolean(busyProjectKey)}
                      aria-label={`${t("sidebar.projectPicker.pin")} ${project.title}`}
                      onClick={() => onPinProject(project.key)}
                    >
                      {t("sidebar.projectPicker.pin")}
                    </Button>
                  ) : null}
                </div>
              </div>
              );
            })}
          </div>
        )}
      </article>
    </div>
  );
}
