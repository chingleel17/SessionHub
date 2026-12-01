import { View, div, svg, PathBuilder } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, keys, props, readTextFile, run, spaces, theme, watchFolder, window as appWindow } from "herdr";

/** 沒有檔案變動時的保險重讀間隔，用來及時判斷快照過期 */
const FALLBACK_MS = 30_000;
const RING_SIZE = 14;
const RING_STROKE = 2;

/** 與 SessionHub 的 providerOrder / providerLabel / QuotaOverlay 保持一致 */
const PROVIDER_ORDER = ["claude", "opencode", "codex", "copilot", "antigravity"];
const PROVIDER_ABBR = { claude: "CC", copilot: "CP", opencode: "OC", codex: "CX", antigravity: "AG" };
const PROVIDER_COLOR = { claude: "#D97757", copilot: "#57ab5a", opencode: "#8957e5", codex: "#10a37f", antigravity: "#4285F4" };
const TONE_COLOR = { ok: "#f59e0b", warn: "#f97316", danger: "#ef4444" };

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

/** 將快照轉成狀態列要顯示的項目：每個平台取 windows[0] 的已用比例（與 overlay 精簡模式相同）。 */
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
      abbr: PROVIDER_ABBR[provider] ?? provider.trim().slice(0, 2).toUpperCase(),
      used: Math.min(1, Math.max(0, windows[0].utilization)),
    }));
  return { state: items.length ? QUOTA_STATE.OK : QUOTA_STATE.NO_DATA, items };
}

const sameQuota = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** watchFolder 在 Windows 回傳 \\?\C:\... 長路徑，比對前去掉前綴並統一斜線與大小寫 */
const normalize = (path) => path.replaceAll("\\", "/").replace(/^\/\/\?\//, "").toLowerCase();

/** 為 #rrggbb 加上透明度；其他格式原樣回傳 */
const withAlpha = (color, alpha) => (/^#[0-9a-f]{6}$/i.test(color) ? `${color}${alpha}` : color);

/** 從 12 點方向順時針畫出比例弧線；滿格時拆成兩個半圓 */
function arcPath(used) {
  const c = RING_SIZE / 2;
  const r = (RING_SIZE - RING_STROKE) / 2;
  const point = (ratio) => {
    const angle = ratio * 2 * Math.PI;
    return [c + r * Math.sin(angle), c - r * Math.cos(angle)];
  };
  const builder = PathBuilder.stroke(RING_STROKE).move_to(c, c - r);
  if (used >= 0.999) {
    builder.arc_to(r, r, 0, false, true, c, c + r).arc_to(r, r, 0, false, true, c, c - r);
  } else {
    builder.arc_to(r, r, 0, used > 0.5, true, ...point(used));
  }
  return builder.build();
}

function ring(used, track) {
  const layer = (path, color) => window.paint_path(path, color).absolute().top(0).left(0).size_full();
  return div().relative().flex_none().size(RING_SIZE)
    .child(layer(arcPath(1), track))
    .when(used > 0, (el) => el.child(layer(arcPath(used), TONE_COLOR[toneOf(used)])));
}

function paletteHint() {
  const mac = appWindow()?.platform === "macos";
  const modifiers = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
  const binding = keys().find((key) => key.section === "global" && key.action === "app.palette");
  const parts = binding?.keys.endsWith("--") ? [...binding.keys.slice(0, -2).split("-"), "-"] : binding?.keys.split("-");
  return parts?.length ? `${parts.map((part) => modifiers[part.toLowerCase()] ?? part.toUpperCase()).join("")}  commands` : "commands";
}

export default class SessionHubStatus extends View {
  quota = { state: QUOTA_STATE.NO_DATA, items: [] };

  init(_props, cx) {
    // layout block 的 props 只能從 props() 取得（init 參數為 null）；
    // Herdr 的 readTextFile 在 Windows 讀不到反斜線路徑，統一換成正斜線。
    const path = props()?.snapshotPath?.replaceAll("\\", "/");
    if (!path) return;
    const dir = path.slice(0, path.lastIndexOf("/"));
    const target = normalize(path);
    const root = normalize(dir);

    cx.spawn(async (task) => {
      for (;;) {
        let snapshot;
        try {
          snapshot = JSON.parse(await readTextFile(path));
        } catch {
          // 檔案暫時不可讀時顯示無資料，下次變動或保險計時再重試。
        }
        const quota = buildQuota(snapshot);
        if (!sameQuota(quota, this.quota)) {
          this.quota = quota;
          task.notify();
        }

        // SessionHub 寫入快照時立即重讀；同資料夾的其他檔案（例如資料庫）變動則繼續等待。
        const deadline = Date.now() + FALLBACK_MS;
        for (;;) {
          const remaining = deadline - Date.now();
          if (remaining <= 0) break;
          const watch = watchFolder(dir);
          const changed = await Promise.race([watch, task.sleep(remaining).then(() => null)]);
          watch.cancel();
          if (!changed || changed.some((item) => [target, root].includes(normalize(item)))) break;
        }
      }
    });
  }

  renderQuota(t) {
    const { state, items } = this.quota;
    if (state !== QUOTA_STATE.OK) {
      return div().text_color(t.dim).child(state === QUOTA_STATE.STALE ? "SessionHub 未更新" : "SessionHub 無資料");
    }
    const track = withAlpha(t.muted, "38");
    return h_flex().gap(12).items_center().children(items.map(({ provider, abbr, used }) =>
      h_flex().gap(5).items_center()
        .child(div().font_weight(700).text_color(PROVIDER_COLOR[provider] ?? t.muted).child(abbr))
        .child(ring(used, track))
        .child(div().text_color(TONE_COLOR[toneOf(used)]).child(`${Math.round(used * 100)}%`))));
  }

  render() {
    const t = theme();
    const space = spaces().find((item) => item.active);
    const list = agents();
    const blocked = list.filter((agent) => agent.status === "blocked").length;
    const label = (icon, text) => h_flex().gap(6).items_center()
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);

    return h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome)
      .border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer"))
      .when(Boolean(space?.branch), (el) => el.child(label("branch", space.branch)))
      .child(h_flex().gap(6).items_center().child(div().size(6).rounded(3).bg(t.dim))
        .child(`${list.length} ${list.length === 1 ? "agent" : "agents"}`)
        .when(blocked > 0, (el) => el.child(div().text_color(t.blocked)
          .child(`· ${blocked} ${blocked === 1 ? "needs" : "need"} you`))))
      .child(h_flex().flex_1().min_w(0).justify_end().child(this.renderQuota(t)))
      .child(div().id("palette").text_color(t.dim).on_click(() => run("app.palette")).child(paletteHint()));
  }
}
