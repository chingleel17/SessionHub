import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";

type ModalProps = {
  children: ReactNode;
  panelClassName?: string;
  ariaLabel?: string;
  onClose: () => void;
  glass?: boolean;
};

const focusableSelector = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

export function Modal({ children, panelClassName, ariaLabel, onClose, glass = false }: ModalProps) {
  const panelRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const previous = document.activeElement;
    const panel = panelRef.current;
    (panel?.querySelector<HTMLElement>("[data-dialog-autofocus]") ?? panel)?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // 巢狀 portal 的選單另行處理按鍵。
    if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    const panel = event.currentTarget;
    const focusables = [...panel.querySelectorAll<HTMLElement>(focusableSelector)]
      .filter((element) => element.getClientRects().length > 0);
    const first = focusables[0] ?? panel;
    const last = focusables[focusables.length - 1] ?? panel;
    if (document.activeElement === panel || document.activeElement === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };

  return (
    <div className="dialog-backdrop modal-backdrop">
      <article
        ref={panelRef}
        className={`dialog-card${glass ? "" : " dialog-card--solid"}${panelClassName ? ` ${panelClassName}` : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        {children}
      </article>
    </div>
  );
}
