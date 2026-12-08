import { View, div, svg, PathBuilder } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, keys, layout, props, readTextFile, run, spaces, theme, updates, watchFolder, window as appWindow } from "herdr";
import { buildQuota, isSnapshotChange, PROVIDER_COLOR, QUOTA_STATE, toneOf, toForwardSlashes } from "./quota.js";

/** 沒有檔案變動時的保險重讀間隔，用來及時判斷快照過期 */
const FALLBACK_MS = 30_000;
const RING_SIZE = 14;
const RING_STROKE = 2;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const TONE_COLOR = { ok: "#f59e0b", warn: "#f97316", danger: "#ef4444" };

/** layout 中以此角色放在側欄底部，只保留 Settings（取代內建 footer 的 Add machine） */
const FOOTER_ROLE = "footer";
/** 側欄窄於此寬度時，內建 mod 改畫成只有圖示的 rail */
const RAIL_WIDTH = 160;

const sameQuota = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** 為 #rrggbb 加上透明度；其他格式原樣回傳 */
const withAlpha = (color, alpha) => (/^#[0-9a-f]{6}$/i.test(color) ? `${color}${alpha}` : color);

/** 底環和進度共用圓形路徑，避免 Herdr 對齊端點到像素後算出不同的圓心。 */
function ringPath(used) {
  const center = RING_SIZE / 2;
  const radius = RING_RADIUS;
  const builder = PathBuilder.stroke(RING_STROKE)
    .move_to(center, center - radius)
    .arc_to(radius, radius, 0, false, true, center, center + radius)
    .arc_to(radius, radius, 0, false, true, center, center - radius)
    .close();
  if (used < 1) {
    builder.dash_array([used * RING_CIRCUMFERENCE, RING_CIRCUMFERENCE]);
  }
  return builder.build();
}

function ring(used, track) {
  const layer = (ratio, color) => window.paint_path(ringPath(ratio), color).absolute().top(0).left(0).size_full();
  return div().relative().flex_none().size(RING_SIZE)
    .child(layer(1, track))
    .when(Math.fround(used * RING_CIRCUMFERENCE) > 0, (el) => el.child(layer(used, TONE_COLOR[toneOf(used)])));
}

function sidebarWidth(node) {
  if (node?.id === "sidebar") return node.size?.px;
  for (const child of node?.children ?? []) {
    const width = sidebarWidth(child);
    if (width !== undefined) return width;
  }
  return undefined;
}

function footer() {
  const t = theme();
  const rail = (sidebarWidth(layout()) ?? Infinity) < RAIL_WIDTH;
  const ready = div().size(6).rounded_full().bg(t.accent);
  return v_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).px(8).pt(4).pb(8).text_size(13)
    .when(rail, (el) => el.px(0).items_center())
    .child(h_flex().id("settings").h(28).px(8).gap(9).items_center().rounded(8)
      .when(rail, (el) => el.relative().w(32).px(0).justify_center().tooltip("Settings"))
      .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .on_click(() => run("app.settings")).child(svg("mods/workspace-chrome/settings.svg").size(14))
      .when(!rail, (el) => el.child("Settings"))
      .when(Boolean(updates().app.ready), (el) => el.child(rail ? ready.absolute().top(5).right(6) : ready)));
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
    const snapshotPath = props()?.snapshotPath;
    if (!snapshotPath) return;
    const path = toForwardSlashes(snapshotPath);
    const dir = path.slice(0, path.lastIndexOf("/"));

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
          if (!changed || changed.some((item) => isSnapshotChange(item, path, dir))) break;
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
    if (props()?.role === FOOTER_ROLE) return footer();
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
