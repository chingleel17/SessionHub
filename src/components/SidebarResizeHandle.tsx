import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/I18nProvider";

const DEFAULT_WIDTH = 280;
const MIN_WIDTH = 200;
const MAX_WIDTH = 520;
const MIN_WORKSPACE_WIDTH = 640;
const WIDTH_STEP = 16;
const STORAGE_KEY = "sessionhub-sidebar-width";

function loadPreferredWidth() {
  try {
    const width = Number(window.localStorage.getItem(STORAGE_KEY));
    if (width >= MIN_WIDTH && width <= MAX_WIDTH) return Math.round(width);
  } catch {
    // Storage can be unavailable, for example in a restricted WebView.
  }
  return DEFAULT_WIDTH;
}

type ResizeGesture = { pointerId: number; startX: number; startWidth: number };

export function SidebarResizeHandle({
  collapsed,
  onCollapseToggle,
}: {
  collapsed: boolean;
  onCollapseToggle: () => void;
}) {
  const { t } = useI18n();
  const handle = useRef<HTMLDivElement>(null);
  const gesture = useRef<ResizeGesture | null>(null);
  const [preferredWidth, setPreferredWidth] = useState(loadPreferredWidth);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const [draftWidth, setDraftWidth] = useState<number | null>(null);
  const maxWidth = Math.max(
    MIN_WIDTH,
    Math.min(MAX_WIDTH, Math.floor(viewportWidth * 0.4), viewportWidth - MIN_WORKSPACE_WIDTH),
  );
  const clampWidth = (width: number) => Math.max(MIN_WIDTH, Math.min(maxWidth, Math.round(width)));
  const width = clampWidth(draftWidth ?? preferredWidth);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useLayoutEffect(() => {
    const shell = handle.current?.closest<HTMLElement>(".app-shell");
    shell?.style.setProperty("--sidebar-width", `${width}px`);
    shell?.classList.toggle("sidebar-resizing", draftWidth !== null);
    return () => shell?.classList.remove("sidebar-resizing");
  }, [draftWidth, width, collapsed]);

  const rememberWidth = (next: number) => {
    setPreferredWidth(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, String(next));
    } catch {
      // Keep the width usable for this window if persistence is unavailable.
    }
  };

  const cancelResize = () => {
    gesture.current = null;
    setDraftWidth(null);
  };

  return (
    <div
      ref={handle}
      className="sidebar-resize-handle"
      hidden={collapsed}
      role="separator"
      tabIndex={0}
      aria-label={t("sidebar.resize")}
      aria-orientation="vertical"
      aria-controls="app-sidebar"
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      aria-valuetext={t("sidebar.resizeWidth", { width })}
      onPointerDown={(event) => {
        if (event.button !== 0 || gesture.current) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        gesture.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width };
        setDraftWidth(width);
      }}
      onPointerMove={(event) => {
        const active = gesture.current;
        if (active?.pointerId !== event.pointerId) return;
        setDraftWidth(clampWidth(active.startWidth + event.clientX - active.startX));
      }}
      onPointerUp={(event) => {
        const active = gesture.current;
        if (active?.pointerId !== event.pointerId) return;
        const next = clampWidth(active.startWidth + event.clientX - active.startX);
        if (next !== active.startWidth) rememberWidth(next);
        cancelResize();
      }}
      onLostPointerCapture={(event) => {
        if (gesture.current?.pointerId === event.pointerId) cancelResize();
      }}
      onKeyDown={(event) => {
        if (gesture.current) {
          if (event.key === "Escape") event.currentTarget.releasePointerCapture(gesture.current.pointerId);
          return;
        }
        let next = width;
        switch (event.key) {
          case "ArrowLeft": next = clampWidth(width - WIDTH_STEP); break;
          case "ArrowRight": next = clampWidth(width + WIDTH_STEP); break;
          case "Home": next = MIN_WIDTH; break;
          case "End": next = maxWidth; break;
          case "Enter":
            event.preventDefault();
            document.getElementById("sidebar-collapse")?.focus();
            onCollapseToggle();
            return;
          default: return;
        }
        event.preventDefault();
        if (next !== width) rememberWidth(next);
      }}
    />
  );
}
