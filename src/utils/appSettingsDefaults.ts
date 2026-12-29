import type { AppSettings } from "../types";
import { PROVIDER_DISPLAY_ORDER } from "./providerOrder";

type RequiredKeys = "copilotRoot" | "opencodeRoot" | "codexRoot" | "showArchived" | "enabledProviders";

export const DEFAULT_APP_SETTINGS: Required<Omit<AppSettings, RequiredKeys>> = {
  terminalPath: "",
  terminalLauncher: "shell",
  externalEditorPath: "",
  pinnedProjects: [],
  expandedWorktreeGroups: [],
  manualProjects: [],
  hiddenProjects: [],
  providerIntegrations: [],
  defaultLauncher: "terminal",
  enableInterventionNotification: true,
  enableSessionEndNotification: false,
  showStatusBar: true,
  analyticsRefreshInterval: 30,
  analyticsPanelCollapsed: false,
  minimizeToTray: false,
  launchOnStartup: false,
  startMinimizedOnStartup: true,
  claudeRoot: "",
  antigravityRoot: "",
  hookScriptsPath: "",
  claudeQuotaResetDay: 1,
  claudeMonthlyLimitTokens: null,
  claudeMonthlyLimitUsd: null,
  enableQuotaMonitoring: true,
  quotaEnabledProviders: [...PROVIDER_DISPLAY_ORDER],
  codexResetCreditReminderEnabled: false,
  codexResetCreditReminderTime: "09:00",
  codexResetCreditReminderDaysBefore: 0,
  codexResetCreditAutoUseEnabled: false,
  allowCreateProjectConfigDir: false,
  agentsSourceRoot: "",
  trayQuotaMode: "icon_only",
  trayQuotaPrimaryProvider: null,
  trayQuotaPanelEnabled: true,
  quotaOverlayEnabled: false,
  quotaOverlayLocked: true,
  quotaOverlayOpacity: 0.3,
  quotaOverlayProviders: [],
  quotaOverlayTheme: "dark",
  quotaOverlayStyle: "compact",
  quotaOverlayInterventionEnabled: true,
  quotaOverlayInterventionStyle: "cards",
  quotaOverlayIndicatorSide: "left",
};

export function mergeAppSettings(
  source: Partial<AppSettings> | undefined,
): typeof DEFAULT_APP_SETTINGS {
  const result = { ...DEFAULT_APP_SETTINGS };
  for (const key of Object.keys(DEFAULT_APP_SETTINGS) as Array<keyof typeof DEFAULT_APP_SETTINGS>) {
    (result as Record<string, unknown>)[key] = source?.[key] ?? DEFAULT_APP_SETTINGS[key];
  }
  return result;
}
