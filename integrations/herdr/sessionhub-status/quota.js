const PROVIDER_ORDER = ["claude", "opencode", "codex", "copilot", "antigravity"];
const PROVIDER_ABBR = { claude: "CC", copilot: "CP", opencode: "OC", codex: "CX", antigravity: "AG" };
export const PROVIDER_COLOR = { claude: "#D97757", copilot: "#57ab5a", opencode: "#8957e5", codex: "#10a37f", antigravity: "#4285F4" };
export const QUOTA_STATE = { NO_DATA: "no-data", STALE: "stale", OK: "ok" };

const rank = (provider) => {
  const index = PROVIDER_ORDER.indexOf(provider);
  return index === -1 ? PROVIDER_ORDER.length : index;
};

export function toneOf(used) {
  if (used >= 0.8) return "danger";
  if (used >= 0.5) return "warn";
  return "ok";
}

/** 每個平台取第一個額度區間，與 SessionHub 的精簡浮層一致。 */
export function buildQuota(snapshot, now = Date.now()) {
  if (snapshot?.version !== 1 || !Array.isArray(snapshot.quota)) return { state: QUOTA_STATE.NO_DATA, items: [] };
  const age = now - Date.parse(snapshot.generatedAt);
  if (!Number.isFinite(age) || !(snapshot.validitySecs > 0)) return { state: QUOTA_STATE.NO_DATA, items: [] };
  if (age > snapshot.validitySecs * 1_000) return { state: QUOTA_STATE.STALE, items: [] };

  const items = snapshot.quota
    .filter((quota) => typeof quota?.provider === "string" && Number.isFinite(quota.windows?.[0]?.utilization))
    .sort((a, b) => rank(a.provider) - rank(b.provider) || a.provider.localeCompare(b.provider))
    .map(({ provider, windows }) => ({
      provider,
      abbr: Object.hasOwn(PROVIDER_ABBR, provider) ? PROVIDER_ABBR[provider] : provider.trim().slice(0, 2).toUpperCase(),
      used: Math.min(1, Math.max(0, windows[0].utilization)),
    }));
  return { state: items.length ? QUOTA_STATE.OK : QUOTA_STATE.NO_DATA, items };
}

export const toForwardSlashes = (path) => path.replaceAll("\\", "/");

/** watchFolder 可能回傳 Windows 長路徑，亦可能只回報目錄變更。 */
function normalize(path) {
  return toForwardSlashes(path).replace(/^\/\/\?\/UNC\//i, "//").replace(/^\/\/\?\//, "").toLowerCase();
}

export function isSnapshotChange(changedPath, snapshotPath, directory) {
  const changed = normalize(changedPath);
  return changed === normalize(snapshotPath) || changed === normalize(directory);
}
