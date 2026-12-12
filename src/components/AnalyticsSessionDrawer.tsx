import { useEffect, useRef, useState, type RefObject } from "react";

import { useI18n } from "../i18n/I18nProvider";
import type { AnalyticsSessionDetail, AnalyticsValues, SessionStats } from "../types";
import { formatDateTime } from "../utils/formatDate";
import { formatDuration } from "../utils/formatDuration";
import {
  formatAnalyticsPlatformLabel,
  formatAnalyticsSupplierLabel,
} from "../utils/analyticsProviderLabels";
import { CloseIcon } from "./Icons";
import { CollapsibleSection } from "./CollapsibleSection";
import { Button } from "./ui/Button";

type AnalyticsSessionDrawerProps = {
  detail: AnalyticsSessionDetail;
  sessionTitle: string;
  closeButtonRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onOpenSession: (provider: string, sessionId: string) => void;
  onLoadSessionStats: () => Promise<SessionStats | null>;
};

type ToolStatsState =
  | { status: "loading" | "error" }
  | { status: "ready"; stats: SessionStats | null };

function formatValue(value: number | null, digits: number, locale: string): string {
  return value === null ? "—" : new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
}

function ValueList({ values, hasCopilot }: { values: AnalyticsValues; hasCopilot: boolean }) {
  const { t, locale } = useI18n();
  return (
    <dl className="analytics-session-drawer-values">
      <div><dt>{t("analytics.sessionDetail.totalTokens")}</dt><dd>{formatValue(values.totalTokens.knownValue, 0, locale)}</dd></div>
      <div><dt>{t("analytics.sessionDetail.inputTokens")}</dt><dd>{formatValue(values.inputTokens.knownValue, 0, locale)}</dd></div>
      <div><dt>{t("analytics.sessionDetail.outputTokens")}</dt><dd>{formatValue(values.outputTokens.knownValue, 0, locale)}</dd></div>
      <div><dt>{t("analytics.sessionDetail.cacheRead")}</dt><dd>{formatValue(values.cacheReadTokens.knownValue, 0, locale)}</dd></div>
      <div><dt>{t("analytics.sessionDetail.cacheWrite")}</dt><dd>{formatValue(values.cacheWriteTokens.knownValue, 0, locale)}</dd></div>
      <div><dt>{t("analytics.sessionDetail.reasoning")}</dt><dd>{formatValue(values.reasoningTokens.knownValue, 0, locale)}</dd></div>
      <div><dt>{t("analytics.sessionDetail.estimatedUsd")}</dt><dd>{formatValue(values.estimatedUsd.knownValue, 6, locale)}</dd></div>
      {hasCopilot ? (
        <div>
          <dt>{t("analytics.sessionDetail.copilotPoints")}</dt>
          <dd>{values.copilotPoints.knownValue === null
            ? t("analytics.value.unknown")
            : formatValue(values.copilotPoints.knownValue, 6, locale)}</dd>
        </div>
      ) : null}
    </dl>
  );
}

export function AnalyticsSessionDrawer({
  detail,
  sessionTitle,
  closeButtonRef,
  onClose,
  onOpenSession,
  onLoadSessionStats,
}: AnalyticsSessionDrawerProps) {
  const { t, locale } = useI18n();
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [toolStats, setToolStats] = useState<ToolStatsState>({ status: "loading" });
  const duration = detail.durationMinutes;
  const requestId = useRef(0);
  const formatEndpoint = (value: string | null) => {
    const formatted = formatDateTime(value, locale);
    return formatted === "-" ? t("analytics.value.unknown") : formatted;
  };

  useEffect(() => {
    closeButtonRef.current?.focus();
  }, [closeButtonRef]);

  const loadToolStats = () => {
    const id = ++requestId.current;
    setToolStats({ status: "loading" });
    void onLoadSessionStats().then(
      (stats) => {
        if (requestId.current === id) setToolStats({ status: "ready", stats });
      },
      () => {
        if (requestId.current === id) setToolStats({ status: "error" });
      },
    );
  };

  return (
    <aside
      className="analytics-session-drawer"
      role="dialog"
      aria-modal="true"
      aria-labelledby="analytics-session-drawer-title"
    >
      <header className="analytics-session-drawer-header">
        <div>
          <h3 id="analytics-session-drawer-title">{sessionTitle}</h3>
          {sessionTitle !== detail.sessionId ? <p>{detail.sessionId}</p> : null}
          <p>{formatAnalyticsPlatformLabel(detail.provider)} · {detail.model ?? t("analytics.value.unknown")}</p>
          {detail.modelProviderIds.length > 0 ? (
            <p>{t("analytics.sessionDetail.supplier")}: {detail.modelProviderIds.map(formatAnalyticsSupplierLabel).join(", ")}</p>
          ) : null}
          <p>{t("analytics.sessionDetail.duration")}: {duration == null ? t("analytics.value.unknown") : formatDuration(duration)}</p>
        </div>
        <button
          ref={closeButtonRef}
          type="button"
          className="icon-button"
          aria-label={t("analytics.sessionDetail.close")}
          title={t("analytics.sessionDetail.close")}
          onClick={onClose}
        >
          <CloseIcon size={16} />
        </button>
      </header>
      <div className="analytics-session-drawer-body">
        <section>
          <h4>{t("analytics.sessionDetail.rangeUsage")}</h4>
          <ValueList values={detail.values} hasCopilot={detail.rangeHasCopilot} />
          <dl className="analytics-session-drawer-values analytics-session-drawer-time">
            <div><dt>{t("analytics.sessionDetail.rangeFirstEvent")}</dt><dd>{formatEndpoint(detail.firstEventAt)}</dd></div>
            <div><dt>{t("analytics.sessionDetail.rangeLastEvent")}</dt><dd>{formatEndpoint(detail.lastEventAt)}</dd></div>
          </dl>
        </section>
        {detail.sessionSummaryOnly ? (
          <section>
            <h4>{t("analytics.sessionDetail.fullSessionSummary")}</h4>
            <ValueList values={detail.sessionSummaryOnly} hasCopilot={detail.summaryHasCopilot} />
            <p className="analytics-session-drawer-note">{t("analytics.sessionDetail.fullSessionNote")}</p>
          </section>
        ) : null}
        <CollapsibleSection
          title={t("analytics.sessionDetail.toolsTitle")}
          expanded={toolsExpanded}
          onToggle={() => {
            setToolsExpanded(!toolsExpanded);
            if (!toolsExpanded) loadToolStats();
          }}
        >
          {toolStats.status === "loading" && (
            <p className="analytics-session-drawer-note" role="status">{t("analytics.sessionDetail.toolsLoading")}</p>
          )}
          {toolStats.status === "error" && (
            <>
              <p className="analytics-session-drawer-note" role="alert">{t("analytics.sessionDetail.toolsError")}</p>
              <Button variant="ghost" onClick={loadToolStats}>{t("analytics.sessionDetail.toolsRetry")}</Button>
            </>
          )}
          {toolStats.status === "ready" && (
            toolStats.stats ? (
              <dl className="stats-tool-breakdown analytics-session-tool-breakdown">
                <div className="stats-tool-row">
                  <dt>{t("stats.detail.total")}</dt>
                  <dd>{formatValue(toolStats.stats.toolCallCount, 0, locale)}</dd>
                </div>
                {Object.entries(toolStats.stats.toolBreakdown).sort((a, b) => b[1] - a[1]).map(([tool, count]) => (
                  <div className="stats-tool-row" key={tool}>
                    <dt>{tool}</dt>
                    <dd>{formatValue(count, 0, locale)}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="analytics-session-drawer-note">{t("stats.noData")}</p>
            )
          )}
        </CollapsibleSection>
        <button
          type="button"
          className="ghost-button"
          onClick={() => onOpenSession(detail.provider, detail.sessionId)}
        >
          {t("analytics.sessionDetail.openSession")}
        </button>
      </div>
    </aside>
  );
}
