import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const herdrHome = process.env.HERDR_APP_HOME || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "herdr-app");
const snapshotPath = process.argv[2] || join(
  process.env.COPILOT_SESSION_MANAGER_APPDATA_OVERRIDE || join(process.env.APPDATA, "SessionHub"),
  "activity-snapshot.json",
);
const modPath = join(herdrHome, "mods", "sessionhub-status");
const layoutPath = join(herdrHome, "layouts", "sessionhub.json");
const modSource = new URL("../integrations/herdr/sessionhub-status/", import.meta.url);

function findStatusBlocks(node) {
  return [
    ...(node.content?.mod === "workspace-status" ? [node] : []),
    ...(node.children ?? []).flatMap(findStatusBlocks),
  ];
}

const layout = JSON.parse(await readFile(join(herdrHome, "layouts", "main.json"), "utf8"));
const blocks = findStatusBlocks(layout);
if (blocks.length !== 1) throw new Error("Expected exactly one workspace-status block in the Herdr main layout.");
blocks[0].content.mod = "sessionhub-status";
blocks[0].content.props = { ...blocks[0].content.props, snapshotPath: resolve(snapshotPath) };

await mkdir(modPath);
for (const file of ["mod.json", "main.js"]) {
  await copyFile(new URL(file, modSource), join(modPath, file));
}
await writeFile(layoutPath, `${JSON.stringify(layout, null, 2)}\n`, { flag: "wx" });
console.log(`Installed Herdr layout: ${layoutPath}`);
