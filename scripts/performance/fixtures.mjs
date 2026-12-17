import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function fixtures(root, size, specCount) {
  if (!['normal', 'large'].includes(size)) throw new Error('Invalid fixture size');
  const appBase = join(root, 'app');
  const app = join(appBase, 'SessionHub');
  const profile = join(root, 'home');
  const local = join(root, 'local');
  const roaming = join(root, 'roaming');
  const copilot = join(profile, '.copilot');
  const empty = join(root, 'empty');
  const hooks = join(root, 'bridge-hooks');
  const bridge = join(app, 'provider-bridge', 'locked-v1', 'copilot.jsonl');
  const put = (path, data) => writeFileSync(path, data, { flag: 'wx' });
  const git = (cwd, ...args) => execFileSync('git', args, {
    cwd,
    env: { ...process.env, HOME: profile, USERPROFILE: profile,
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(profile, 'empty.gitconfig') },
    stdio: 'pipe',
  });
  const main = join(root, 'Project-A');
  const other = join(root, 'Project-B');
  for (const path of [root, appBase, app, profile, local, roaming, copilot, empty, hooks, main, other]) {
    mkdirSync(path);
  }
  mkdirSync(join(profile, '.claude', 'projects'), { recursive: true });
  for (const path of [main, other]) {
    git(path, 'init', '--initial-branch=main');
    git(path, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'Fixture');
  }
  const projects = new Map([['A', main], ['B', other]]);
  for (const [name, parent] of [['W', main], ['X', main], ['Y', other]]) {
    const path = join(root, `Worktree-${name}`);
    git(parent, 'worktree', 'add', '-b', `fixture-${name}`, path);
    projects.set(name, path);
  }
  const count = size === 'normal' ? 12 : 160;
  const specs = specCount ?? (size === 'normal' ? 3 : 35);
  const now = Date.now();
  for (const [name, path] of projects) {
    put(join(path, 'AGENTS.md'), `# Fixture Agent ${name}\n\nLocal benchmark fixture.\n`);
    const change = join(path, 'openspec', 'changes', `fixture-change-${name}`);
    mkdirSync(change, { recursive: true });
    put(join(change, 'proposal.md'), '# Fixture Change\n');
    put(join(change, 'tasks.md'), '# Fixture Tasks\n\n- [ ] Fixture task\n');
    for (let index = 0; index < specs; index++) {
      const spec = join(path, 'openspec', 'specs', `fixture-spec-${name}-${index}`);
      mkdirSync(spec, { recursive: true });
      put(join(spec, 'spec.md'), `# Fixture Spec ${name}-${index}\n\n## Requirements\n\n### Requirement: Fixture\n`);
    }
    for (let index = 0; index < count; index++) {
      const id = `fixture-${name}-${index}`;
      const session = join(copilot, 'session-state', id);
      const timestamp = new Date(now - 60000 * index).toISOString();
      mkdirSync(session, { recursive: true });
      put(join(session, 'workspace.yaml'), JSON.stringify({
        id, cwd: path, summary: `Fixture Session ${name}-${index}`,
        summary_count: 1, created_at: timestamp, updated_at: timestamp,
      }));
      put(join(session, 'events.jsonl'), [
        { type: 'session.start', timestamp, data: { sessionId: id } },
        { type: 'user.message', timestamp, data: { content: 'Fixture message' } },
        { type: 'assistant.message', timestamp, data: { content: 'Fixture reply', outputTokens: 45 } },
      ].map(JSON.stringify).join('\n') + '\n');
      if (index === 0) {
        put(join(session, 'plan.md'), `# Fixture Plan ${name}\n\n- [ ] Synthetic item\n`);
        const db = new DatabaseSync(join(session, 'session.db'));
        db.exec("CREATE TABLE todos (id TEXT PRIMARY KEY, title TEXT, status TEXT)");
        db.prepare("INSERT INTO todos VALUES (?, ?, ?)").run('1', `Fixture Todo ${name}`, 'pending');
        db.close();
      }
    }
  }
  mkdirSync(join(app, 'provider-bridge', 'locked-v1'), { recursive: true });
  put(bridge, '');
  put(join(app, 'settings.json'), JSON.stringify({
    copilotRoot: copilot, opencodeRoot: empty, codexRoot: empty, claudeRoot: empty,
    antigravityRoot: empty, hookScriptsPath: hooks, enabledProviders: ['copilot'], showArchived: false,
    pinnedProjects: [main.toLowerCase(), other.toLowerCase()],
    expandedWorktreeGroups: [main.toLowerCase(), other.toLowerCase()],
    enableQuotaMonitoring: false, quotaEnabledProviders: [], quotaOverlayEnabled: false,
    enableInterventionNotification: false, enableSessionEndNotification: false,
    launchOnStartup: false, minimizeToTray: false, analyticsRefreshInterval: 0,
  }));
  return { appBase, profile, local, roaming, empty, hooks, copilot, bridge, projects };
}
