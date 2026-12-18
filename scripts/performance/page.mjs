// This code is evaluated only in the isolated WebView2 page. It does not replace IPC.
export function installProbe() {
  const visible = element => Boolean(element?.checkVisibility({ checkVisibilityCSS: true }));
  const find = ({ css, text, title } = {}) => {
    if (!css) return undefined;
    return Array.from(document.querySelectorAll(css)).find(element =>
      visible(element) &&
      (text === undefined || element.textContent.trim().includes(text)) &&
      (title === undefined || (element.getAttribute('title') ?? '').includes(title))
    );
  };
  const matches = conditions => (conditions ?? []).every(rule => {
    if (rule.count !== undefined) {
      return Array.from(document.querySelectorAll(rule.css)).filter(visible).length === rule.count;
    }
    const element = find(rule);
    if (rule.absent) return !element;
    return Boolean(element && (!rule.value || element.value.includes(rule.value)));
  });
  const point = selector => {
    const element = find(selector);
    if (!element || element.disabled) return null;
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const rect = element.getBoundingClientRect();
    const x = Math.round(Math.min(innerWidth - 2, (Math.max(0, rect.left) + Math.min(rect.right, innerWidth)) / 2));
    const y = Math.round(Math.min(innerHeight - 2, (Math.max(0, rect.top) + Math.min(rect.bottom, innerHeight)) / 2));
    return element.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
  };
  function arm(scenario) {
    if (window.latencyProbe.current) throw new Error('A probe is already armed');
    let t0, t1, t2, capture, focusDelay, titleReady;
    let frame;
    let finish;
    const result = new Promise(resolve => { finish = resolve; });
    window.latencyProbe.current = result;
    const stop = status => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      removeEventListener('mouseup', release, true);
      const elapsed = value => value === undefined || t0 === undefined ? null : value - t0;
      const visibility = document.visibilityState;
      finish({
        status: status === 'ok' && visibility !== 'visible' ? 'hidden' : status,
        t1: elapsed(t1), t2: elapsed(t2), queue: elapsed(capture),
        contentAfterFeedback: t2 === undefined ? null : t2 - t1, focusDelay: focusDelay ?? null,
        visibility, title: elapsed(titleReady),
        start: t0,
      });
    };
    let timer = setTimeout(() => stop('uncaptured'), 10000);
    function release(event) {
      if (!event.isTrusted || event.button !== 0 || !find(scenario.input)?.contains(event.target)) return;
      removeEventListener('mouseup', release, true);
      t0 = event.timeStamp;
      capture = performance.now();
      clearTimeout(timer);
      timer = setTimeout(() => stop('timeout'), Math.max(0, 10000 - (capture - t0)));
      frame = requestAnimationFrame(sample);
    }
    function sample() {
      const now = performance.now();
      if (now - t0 > 10000) return stop('timeout');
      if (scenario.invalid?.length && matches(scenario.invalid)) return stop('error');
      if (t1 === undefined && matches(scenario.feedback)) t1 = now;
      if (titleReady === undefined && scenario.title && matches([scenario.title])) titleReady = now;
      if (t1 !== undefined && matches(scenario.ready)) {
        const control = find(scenario.probe);
        if (control && !control.disabled) {
          t2 = performance.now();
          frame = requestAnimationFrame(() => {
            if (!matches(scenario.ready) || !control.isConnected) {
              t2 = undefined;
              frame = requestAnimationFrame(sample);
              return;
            }
            control.focus({ preventScroll: true });
            focusDelay = performance.now() - t2;
            stop(document.activeElement === control ? 'ok' : 'focus-failed');
          });
          return;
        }
      }
      frame = requestAnimationFrame(sample);
    }
    addEventListener('mouseup', release, true);
  }
  window.latencyProbe = { find, matches, point, arm, current: null };
}

export function installDiagnostics() {
  const entries = [];
  const kinds = ['event', 'longtask', 'long-animation-frame'];
  for (const type of kinds) {
    if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        entries.push({ type, start: entry.startTime, duration: entry.duration,
          name: type === 'event' ? entry.name : undefined,
          processingStart: entry.processingStart, processingEnd: entry.processingEnd,
          renderStart: entry.renderStart, styleAndLayoutStart: entry.styleAndLayoutStart });
      }
    }).observe({ type, durationThreshold: 16 });
  }
  const internals = window.__TAURI_INTERNALS__;
  const invoke = internals.invoke;
  let ipcEnabled = false;
  try {
    internals.invoke = function (command, ...args) {
      const start = performance.now();
      return Reflect.apply(invoke, this, [command, ...args]).finally(() => {
        entries.push({ type: 'ipc-round-trip', start, duration: performance.now() - start,
          name: /^[a-z0-9_:|-]{1,80}$/i.test(command) ? command : undefined });
      });
    };
    ipcEnabled = internals.invoke !== invoke;
  } catch {
    // Some Tauri builds expose immutable internal bindings.
  }
  window.latencyDiagnostics = { entries, ipcEnabled };
}

const select = (css, text) => ({ css, text });
export const tab = (text, active = false) =>
  select(`.sub-tab-item${active ? '.sub-tab-item--active' : ''}`, text);
export const sidebar = (name, active = false) => name.length === 1
  ? { css: `.sidebar-worktree-${['A', 'B'].includes(name) ? 'parent' : 'child'} button.sidebar-link${active ? '.active' : ''}`,
    title: ['A', 'B'].includes(name) ? `Project-${name}` : `Worktree-${name}` }
  : select(`.sidebar-link${active ? '.active' : ''}`, name);
export const monitor = select('.event-monitor-panel');
export const monitorClose = select('.event-monitor-header-actions button:last-child');
const detailCard = select('.project-page .plan-editor-card');
const sessionCard = name => select('.session-list .session-card', `Fixture Session ${name}-0`);
export const sessions = name => [
  tab('Sessions', true), sessionCard(name), { css: '.session-list .skeleton-card', absent: true },
];
const sessionProbe = select('.session-list .session-card .session-action-button');
const analyticsReady = [
  select('.analytics-summary-strip'),
  { css: '.analytics-empty-state', text: 'Loading', absent: true },
  { css: '.analytics-error-banner, .analytics-stale-hint', absent: true },
  select('.analytics-summary-strip ~ .analytics-ranking-grid, .analytics-trend-chart, .analytics-empty-state'),
];

function route(input, feedback, ready, probe, invalid) {
  return { input, feedback: [feedback], ready, probe, invalid };
}

const project = name => {
  const title = ['A', 'B'].includes(name) ? select('.workspace-title', `Project-${name}`)
    : select('.workspace-subtitle', `Worktree-${name}`);
  return { ...route(sidebar(name), sidebar(name, true), [...sessions(name), title], sessionProbe), title };
};
const sessionTab = name => route(tab('Sessions'), tab('Sessions', true), sessions(name), sessionProbe);

const subpages = {
  specs: route(tab('Plans & Specs'), tab('Plans & Specs', true), [
    { css: '.explorer-load-status', absent: true }, select('.explorer-layout', 'fixture-change-A'),
  ], select('.explorer-layout button')),
  agents: route(tab('Agents'), tab('Agents', true), [
    { css: '.agents-md-layout .explorer-load-status', absent: true },
    select('.agents-md-layout .explorer-layout', 'AGENTS.md'),
  ], select('.agents-toolbar-actions button:not(:disabled)')),
  analytics: route(tab('Analytics'), tab('Analytics', true), analyticsReady,
    select('.analytics-filter-row button'), [select('.analytics-error-banner')]),
  plan: route(select('.session-card .session-chip-button', 'Has plan'), tab('Plan', true), [
    { ...select('.plan-textarea'), value: 'Fixture Plan A' },
  ], select('.plan-textarea')),
  todos: route(select('.stats-badge-todo-summary'), tab('Tasks', true), [
    select('.session-todos-panel', 'Fixture Todo A'),
  ], { css: `${detailCard.css} .settings-actions button` }),
};

export const dashboard = route(sidebar('Dashboard'), sidebar('Dashboard', true),
  [select('.kanban-project-card-header', 'Project-A')], select('.kanban-project-card-header', 'Project-A'));

const globalAnalytics = route(sidebar('Usage Analytics'), sidebar('Usage Analytics', true), analyticsReady,
  select('.analytics-filter-row button'), [select('.analytics-error-banner')]);

export function bridgeRoute(entry, load) {
  const input = entry === 'status' ? select('.global-status-bar-event') : select('button', 'Open Event Monitor');
  const content = load === 'empty' ? select('.event-log-empty') : { css: '.event-log-entry', count: 100 };
  return route(input, monitor, [monitor, content], monitorClose);
}

export function treeRoute(name, expanded) {
  const parent = `div.sidebar-worktree-tree:has(.sidebar-worktree-parent button[title*="Project-${name}"])`;
  const toggle = `${parent} .sidebar-worktree-toggle`;
  return route(select(toggle), select(`${toggle}[aria-expanded="${expanded}"]`),
    [{ css: `${parent} .sidebar-worktree-child`, count: expanded ? (name === 'A' ? 2 : 1) : 0 }],
    select(toggle));
}

export const projectRoutes = [
  ['project-open-A', [], project('A'), dashboard],
  ['project-A-to-B', [project('B'), project('A')], project('B'), project('A')],
  ['project-B-to-A', [project('A'), project('B')], project('A'), project('B')],
  ['project-A-to-W', [project('A')], project('W'), project('A')],
  ['project-W-to-A', [project('W')], project('A'), project('W')],
];

export const subpageRoutes = Object.entries(subpages).flatMap(([name, next]) => [
  [`sessions-to-${name}`, [project('A')], next, sessionTab('A')],
  [`${name}-to-sessions`, [project('A'), next], sessionTab('A'), next],
]);

export const secondaryRoutes = [
  ['dashboard-to-analytics', [], globalAnalytics, dashboard],
  ['analytics-to-dashboard', [globalAnalytics], dashboard, globalAnalytics],
  ...['A', 'B'].flatMap(name => [
    [`tree-${name}-collapse`, [], treeRoute(name, false), treeRoute(name, true)],
    [`tree-${name}-expand`, [treeRoute(name, false)], treeRoute(name, true), treeRoute(name, false)],
  ]),
];
