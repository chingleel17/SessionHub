import { describe, expect, test } from "bun:test";
import { buildQuota, isSnapshotChange, toneOf, toForwardSlashes } from "../integrations/herdr/sessionhub-status/quota.js";

const generatedAt = "2026-01-01T00:00:00Z";
const now = Date.parse(generatedAt);
const item = (provider: string, utilization: number) => ({ provider, windows: [{ utilization }] });
const snapshot = { version: 1, generatedAt, validitySecs: 60, quota: [item("codex", 0.4)] };
const noData = { state: "no-data", items: [] };

describe("Herdr status quota", () => {
  test("reads the first window and expires after the validity period", () => {
    expect(buildQuota(snapshot, now + 60_000)).toEqual({
      state: "ok",
      items: [{ provider: "codex", abbr: "CX", used: 0.4 }],
    });
    expect(buildQuota(snapshot, now + 60_001)).toEqual({ state: "stale", items: [] });
  });

  test("rejects missing and malformed snapshots", () => {
    for (const input of [undefined, {}, { ...snapshot, version: 2 }, { ...snapshot, quota: null },
      { ...snapshot, generatedAt: "invalid" }, { ...snapshot, validitySecs: 0 },
      { ...snapshot, quota: [] }, { ...snapshot, quota: [null, item("codex", NaN)] }]) {
      expect(buildQuota(input, now)).toEqual(noData);
    }
  });

  test("orders providers, abbreviates unknown names, and clamps utilization", () => {
    const quota = [item("zeta", 0.2), item("antigravity", 0.3), item("copilot", 0.4),
      item("codex", 0.5), item("opencode", 0.8), item("claude", -1), item("alpha", 2)];
    expect(buildQuota({ ...snapshot, quota }, now).items.map(({ abbr, used }) => [abbr, used])).toEqual([
      ["CC", 0], ["OC", 0.8], ["CX", 0.5], ["CP", 0.4], ["AG", 0.3], ["AL", 1], ["ZE", 0.2],
    ]);
  });

  test("changes tone at 50% and 80%", () => {
    expect([0, 0.499, 0.5, 0.799, 0.8, 1].map(toneOf)).toEqual(["ok", "ok", "warn", "warn", "danger", "danger"]);
  });

  test("matches Windows paths and folder notifications", () => {
    const dir = "C:/SessionHub";
    const file = dir + "/activity-snapshot.json";
    expect(toForwardSlashes(String.raw`C:\SessionHub`)).toBe(dir);
    expect(isSnapshotChange(String.raw`\\?\c:\sessionhub\ACTIVITY-SNAPSHOT.json`, file, dir)).toBe(true);
    expect(isSnapshotChange(String.raw`C:\SessionHub`, file, dir)).toBe(true);
    expect(isSnapshotChange(dir + "/metadata.db", file, dir)).toBe(false);
  });
});

const mod = new URL("../integrations/herdr/sessionhub-status/", import.meta.url);
const runtimeModules = new Set(["herdr", "gpui-kit", "gpui-base"]);
const transpiler = new Bun.Transpiler({ loader: "js" });

function unsupportedImports(source: string) {
  return transpiler.scanImports(source)
    .map(({ path }) => path)
    .filter((path) => !runtimeModules.has(path) && !path.startsWith("./") && !path.startsWith("../"));
}

test("Herdr mod manifest parses and bundled modules use supported imports", async () => {
  expect(await Bun.file(new URL("mod.json", mod)).json()).toHaveProperty("place");
  for (const filename of ["main.js", "quota.js"]) {
    expect(unsupportedImports(await Bun.file(new URL(filename, mod)).text())).toEqual([]);
  }
  expect(unsupportedImports('import fs from "node:fs"; export default fs;')).toEqual(["node:fs"]);
});
