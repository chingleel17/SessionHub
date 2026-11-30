import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, keys, readTextFile, run, spaces, theme, window } from "herdr";

const REFRESH_MS = 15_000;
const PROVIDERS = [
  ["claude", "Claude", ["5h", "7d"]],
  ["codex", "Codex", ["5h", "7d"]],
  ["copilot", "Copilot", ["Premium"]],
  ["antigravity", "Antigravity", []],
];

export function formatQuota(snapshot, now = Date.now()) {
  if (snapshot?.version !== 1 || !Array.isArray(snapshot.quota)) return "SessionHub 額度：無資料";
  const age = now - Date.parse(snapshot.generatedAt);
  if (!Number.isFinite(age) || !Number.isFinite(snapshot.validitySecs) || snapshot.validitySecs <= 0) {
    return "SessionHub 額度：無資料";
  }
  if (age > snapshot.validitySecs * 1_000) return "SessionHub 額度：未更新";

  const entries = PROVIDERS.flatMap(([id, name, priority]) => {
    const windows = snapshot.quota.find((quota) => quota?.provider === id)?.windows;
    if (!Array.isArray(windows)) return [];
    const valid = windows.filter((item) => {
      if (!Number.isFinite(item?.utilization)) return false;
      const reset = Date.parse(item.resetsAt);
      return !Number.isFinite(reset) || reset > now;
    });
    const chosen = priority.map((label) => valid.find((item) => item.label === label)).find(Boolean) ?? valid[0];
    if (!chosen) return [];
    const remaining = Math.round(100 * (1 - Math.min(1, Math.max(0, chosen.utilization))));
    return [`${name} ${chosen.label ? `${chosen.label} ` : ""}${remaining}%`];
  });
  return entries.length ? `剩餘：${entries.join(" · ")}` : "SessionHub 額度：無資料";
}

function paletteHint() {
  const mac = window()?.platform === "macos";
  const modifiers = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
  const binding = keys().find((key) => key.section === "global" && key.action === "app.palette");
  const parts = binding?.keys.endsWith("--") ? [...binding.keys.slice(0, -2).split("-"), "-"] : binding?.keys.split("-");
  return parts?.length ? `${parts.map((part) => modifiers[part.toLowerCase()] ?? part.toUpperCase()).join("")}  commands` : "commands";
}

export default class SessionHubStatus extends View {
  quota = "SessionHub 額度：無資料";

  init(props, cx) {
    const path = props?.snapshotPath;
    if (!path) return;

    cx.spawn(async (task) => {
      for (;;) {
        let snapshot;
        try {
          snapshot = JSON.parse(await readTextFile(path));
        } catch {
          // 檔案暫時不可讀時顯示無資料，下次輪詢重試。
        }
        const quota = formatQuota(snapshot);
        if (quota !== this.quota) {
          this.quota = quota;
          task.notify();
        }
        await task.sleep(REFRESH_MS);
      }
    });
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
      .child(div().flex_1().min_w(0).truncate().text_right().child(this.quota))
      .child(div().id("palette").text_color(t.dim).on_click(() => run("app.palette")).child(paletteHint()));
  }
}
