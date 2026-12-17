import { appendFileSync, createReadStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { fixtures } from './fixtures.mjs';
import { launch, mouse, until } from './webview.mjs';
import {
  bridgeRoute, dashboard, installDiagnostics, installProbe, monitor, monitorClose, projectRoutes,
  secondaryRoutes, sidebar, subpageRoutes,
} from './page.mjs';

const [run = 'latency-baseline', mode = 'release', size = 'normal',
  suite = 'project', phase = 'warm', countArg, filter = ''] = process.argv.slice(2);
const count = Number(countArg ?? (phase === 'cold' ? 3 : 30));
if (!/^[a-z][a-z0-9-]{0,30}$/.test(run) ||
  !['release', 'dev'].includes(mode) || !['normal', 'large'].includes(size) ||
  !['project', 'subpages', 'bridge', 'secondary', 'calibrate', 'drag', 'flow', 'verify-off'].includes(suite) ||
  !['cold', 'warm', 'smoke'].includes(phase) || !Number.isInteger(count) || count < 1) {
  throw new Error('Usage: node run.mjs <run> <release|dev> <normal|large> <suite> <cold|warm|smoke> [count] [name filter]');
}
const root = resolve('src-tauri/target', run);
const config = JSON.parse(readFileSync(join(root, 'build.json'), 'utf8'));
const diagnostic = process.env.LATENCY_NATIVE_PROBE === '1';
const timeline = process.env.LATENCY_TIMELINE === '1';
const smallSpecExperiment = process.env.LATENCY_NORMAL_SPEC_COUNT === '1';
if (smallSpecExperiment && size !== 'large') throw new Error('Spec-count control expects large session data');
const diagnosticBinary = diagnostic || suite === 'verify-off';
const verifiedHash = diagnosticBinary
  ? config[mode === 'release' ? 'diagnosticReleaseSha256' : 'diagnosticDevSha256']
  : config[mode === 'release' ? 'releaseSha256' : 'devSha256'];
const binary = diagnosticBinary ? join(root, `diagnostic-${mode}.exe`) :
  join(root, 'cargo', mode === 'release' ? 'release' : 'debug', 'session-hub.exe');
const hasher = createHash('sha256');
for await (const chunk of createReadStream(binary)) hasher.update(chunk);
if (!verifiedHash || hasher.digest('hex').toUpperCase() !== verifiedHash.toUpperCase()) {
  throw new Error('Executable fingerprint mismatch');
}
const id = randomUUID().slice(0, 8);
const results = join(root, `${mode}-${size}-${suite}-${phase}-${id}.jsonl`);
writeFileSync(results, '', { flag: 'wx' });
let smokeFailures = 0;
const save = row => {
  if (phase === 'smoke' && (row.kind === 'setup-failure' || row.kind === 'reset-failure' ||
    row.kind === 'sample' && row.status !== 'ok')) smokeFailures++;
  appendFileSync(results, JSON.stringify({ mode, size, suite, phase,
    run: id, transport: diagnostic ? 'native-stdio' : 'loopback-cdp', timeline,
    fixtureVariant: smallSpecExperiment ? 'normal-spec-count' : 'standard', ...row }) + '\n');
};
let sequence = 0;

async function click(view, selector) {
  const point = await until(() => view.evaluate(sel => window.latencyProbe.point(sel), selector));
  await mouse(view, 'mouseMoved', point);
  await mouse(view, 'mousePressed', point);
  await mouse(view, 'mouseReleased', point);
}

async function ready(view, conditions, timeout) {
  return until(() => view.evaluate(rules => window.latencyProbe.matches(rules), conditions), timeout)
    .catch(error => { throw new Error(`Readiness: ${conditions.map(rule => rule.css).join(', ')}`, { cause: error }); });
}

async function navigate(view, path) {
  await click(view, path.input);
  await ready(view, path.ready);
  await pause(80);
}

async function open() {
  const sampleDir = join(root, `sample-${id}-${++sequence}`);
  mkdirSync(sampleDir);
  const data = fixtures(join(sampleDir, 'fixture'), size, smallSpecExperiment ? 3 : undefined);
  const view = await launch({
    cwd: join(root, 'source'), root: sampleDir, data, mode, diagnostic,
    binary,
  });
  try {
    const language = await until(() => view.evaluate(() => {
      if (!location.hostname || document.readyState === 'loading') return null;
      return localStorage.getItem('app-locale') ?? navigator.language;
    }).catch(() => null), 20000);
    if (language.startsWith('zh')) {
      await view.evaluate(() => localStorage.setItem('app-locale', 'en-US'));
      await view.send('Page.reload');
    }
    await until(() => view.evaluate(() => Boolean(document.querySelector('.sidebar'))), 25000);
    await view.evaluate(installProbe);
    if (sequence === 1) {
      const viewport = await view.evaluate(() => ({
        inner: [innerWidth, innerHeight], screen: [screen.width, screen.height],
        dpr: devicePixelRatio, visibility: document.visibilityState, focused: document.hasFocus(),
      }));
      save({ kind: 'environment', browser: view.browser, viewport });
    }
    await ready(view, dashboard.ready, 25000);
    await ready(view, [sidebar('A'), sidebar('B'), { css: '.realtime-active' }], 8000);
    await pause(500);
    if (timeline) await view.evaluate(installDiagnostics);
    return { view, data };
  } catch (error) {
    const sidebarDetails = await view.evaluate(async () => {
      const invoke = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);
      const settings = await invoke('get_settings');
      const cached = await invoke('get_sessions_cached', { showArchived: true, enabledProviders: ['copilot'] });
      return {
        title: document.querySelector('.workspace-title')?.textContent,
        sidebar: document.querySelector('.sidebar')?.innerText,
        trees: [...document.querySelectorAll('.sidebar-worktree-tree button')].map(button => button.title),
        realtime: document.querySelector('.sidebar-realtime')?.className,
        pins: settings.pinnedProjects,
        cached: cached.slice(0, 5).map(({ cwd, repoRoot, gitMainWorktree }) => ({ cwd, repoRoot, gitMainWorktree })),
      };
    }).catch(() => null);
    if (sidebarDetails) writeFileSync(join(sampleDir, 'readiness.json'), JSON.stringify(sidebarDetails, null, 2));
    await view.stop();
    throw error;
  }
}

async function measure(view, scenario, name, repetition, kind) {
  const sampleId = `${id}-${sequence}-${name}-${repetition}`;
  try {
    // Scroll and hover before arming. Only a trusted mouse release on the target starts T0.
    const point = await until(() => view.evaluate(sel => window.latencyProbe.point(sel), scenario.input));
    await mouse(view, 'mouseMoved', point);
    await pause(32);
    if (await view.evaluate(rules => window.latencyProbe.matches(rules), scenario.feedback)) {
      throw new Error('stale-before-input');
    }
    await view.evaluate(path => window.latencyProbe.arm(path), scenario);
    await mouse(view, 'mousePressed', point);
    await mouse(view, 'mouseReleased', point);
    const result = await view.evaluate(async () => {
      const result = await window.latencyProbe.current;
      window.latencyProbe.current = null;
      return result;
    });
    const { start, ...measurements } = result;
    save({ kind, name, sampleId, repetition, ...measurements });
    if (timeline && start !== undefined) {
      await pause(35);
      const entries = await view.evaluate((t0, t2) => ({
        ipcEnabled: window.latencyDiagnostics.ipcEnabled,
        entries: window.latencyDiagnostics.entries.filter(entry =>
          entry.start + entry.duration >= t0 - 20 && entry.start <= t0 + (t2 ?? 10000) + 50
        ).map(({ start, processingStart, processingEnd, renderStart, styleAndLayoutStart, ...entry }) => ({
          ...entry, start: start - t0, processingStart: processingStart ? processingStart - t0 : undefined,
          processingEnd: processingEnd ? processingEnd - t0 : undefined,
          renderStart: renderStart ? renderStart - t0 : undefined,
          styleAndLayoutStart: styleAndLayoutStart ? styleAndLayoutStart - t0 : undefined,
        })),
      }), start, result.t2).catch(() => null);
      save(entries ? { kind: 'timeline', name, sampleId, repetition, ...entries }
        : { kind: 'timeline-failure', name, sampleId, repetition });
    }
    if (result.status !== 'ok') console.warn(name, repetition, result.status);
    return result.status === 'ok';
  } catch (error) {
    save({ kind, name, sampleId, repetition, status: 'interrupted',
      reason: error.message === 'stale-before-input' ? 'stale-before-input' : 'input-or-transport' });
    console.warn(name, repetition, error.message);
    return false;
  }
}

function writeBridge(data, start, count, finishSeed = false) {
  const records = Array.from({ length: count }, (_, i) => JSON.stringify({
    provider: 'copilot', eventType: finishSeed && i === count - 1 ? 'tool.post' : 'tool.pre',
    timestamp: new Date().toISOString(),
    sessionId: 'fixture-A-0', cwd: data.projects.get('A'), title: `fixture-bridge-${start + i}`,
    error: `fixture-bridge-${start + i}`,
  }));
  appendFileSync(data.bridge, records.join('\n') + '\n');
}

async function setupBridge(view, data) {
  const status = await view.evaluate(async (copilotRoot, hookScriptsPath) => {
    const invoke = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);
    const settings = await invoke('get_settings');
    if (settings.copilotRoot !== copilotRoot || settings.hookScriptsPath !== hookScriptsPath) {
      throw new Error('Unexpected integration path in isolated window');
    }
    const status = await invoke('install_provider_integration', {
      provider: 'copilot', copilotRoot, hookScriptsPath,
    });
    await invoke('restart_session_watcher', {
      copilotRoot, opencodeRoot: settings.opencodeRoot, codexRoot: settings.codexRoot,
      hookScriptsPath, enabledProviders: ['copilot'],
    });
    return status;
  }, data.copilot, data.hooks);
  if (status.status !== 'installed') throw new Error(`Isolated bridge setup: ${status.status}`);
}

async function seed(view, data) {
  writeBridge(data, 0, 1);
  await ready(view, [{ css: '.global-status-bar-status-dot' }]);
  writeBridge(data, 1, 99, true);
  await ready(view, [{ css: '.global-status-bar-type', text: 'tool.post' }]);
}

async function closeMonitor(view) {
  await click(view, monitorClose);
  await ready(view, [{ ...monitor, absent: true }]);
}

async function closeProjectA(view) {
  const point = await until(() => view.evaluate(sel => window.latencyProbe.point(sel), sidebar('A')));
  await mouse(view, 'mouseMoved', point);
  await mouse(view, 'mousePressed', point, false, 'right');
  await mouse(view, 'mouseReleased', point, false, 'right');
  await click(view, { css: '[role=menuitem]', text: 'Close' });
  await ready(view, dashboard.ready);
  await pause(80);
}

async function runRoute([name, setup, scenario, reset, load, entry]) {
  console.log(name);
  const loops = phase === 'warm' ? count + 3 : count;
  let environment;
  let consecutiveFailures = 0;
  try {
    for (let index = 0; index < loops; index++) {
      const kind = phase === 'warm' && index < 3 ? 'warmup' : 'sample';
      let timer;
      let attempted = false;
      const pulseTimes = [];
      try {
        if (!environment) {
          environment = await open();
          for (const initial of setup) await navigate(environment.view, initial);
          if (load) await setupBridge(environment.view, environment.data);
          if (entry === 'settings') {
            await click(environment.view, sidebar('Settings'));
            await ready(environment.view, [scenario.input]);
          }
          if (load && load !== 'empty') await seed(environment.view, environment.data);
        }
        const { view, data } = environment;
        if (load === 'flow') {
          let next = 100 + index * 1000;
          const pulse = () => {
            writeBridge(data, next, 5);
            next += 5;
            pulseTimes.push(performance.now());
          };
          pulse();
          timer = setInterval(pulse, 520);
          await pause(650);
        }
        const success = await measure(view, scenario, name, index, kind);
        attempted = true;
        if (pulseTimes.length) {
          save({ kind: 'load', name, repetition: index, countWritten: pulseTimes.length * 5,
            elapsedMs: performance.now() - pulseTimes[0] });
        }
        if (!success) {
          consecutiveFailures++;
          await view.stop();
          environment = undefined;
        } else {
          if (phase !== 'cold') {
            if (load) await closeMonitor(view);
            else if (name === 'project-open-A') await closeProjectA(view);
            else await navigate(view, reset);
          }
          consecutiveFailures = 0;
        }
      } catch (error) {
        consecutiveFailures++;
        console.warn(name, index, error.message);
        save({ kind: attempted ? 'reset-failure' : 'setup-failure',
          name, repetition: index, status: 'interrupted', stage: kind });
        if (environment) await environment.view.stop();
        environment = undefined;
      } finally {
        clearInterval(timer);
        if (environment && phase === 'cold') {
          await environment.view.stop();
          environment = undefined;
        }
      }
      if (consecutiveFailures === 3 || (phase === 'smoke' && consecutiveFailures)) {
        save({ kind: 'unattempted', name, count: loops - index - 1 });
        break;
      }
    }
  } finally {
    if (environment) await environment.view.stop();
  }
}

async function drag() {
  const { view } = await open();
  try {
    await view.evaluate(() => {
      window.latencyDragEvents = [];
      for (const type of ['pointerdown', 'pointermove', 'pointerup', 'lostpointercapture']) {
        window.addEventListener(type, event => {
          const handle = Boolean(event.target.closest?.('.sidebar-resize-handle'));
          if (!handle && !event.buttons) return;
          window.latencyDragEvents.push({ type, x: event.clientX, buttons: event.buttons, trusted: event.isTrusted, handle });
        }, true);
      }
    });
    let validSegments = 0;
    for (let segment = 0; segment < 6 && validSegments < 3; segment++) {
      await pause(400);
      const handleSelector = { css: '.sidebar-resize-handle' };
      let point = await until(() => view.evaluate(sel => window.latencyProbe.point(sel), handleSelector));
      await mouse(view, 'mouseMoved', point);
      await pause(35);
      point = await until(() => view.evaluate(sel => window.latencyProbe.point(sel), handleSelector));
      await view.evaluate(() => window.latencyDragEvents.splice(0));
      await mouse(view, 'mousePressed', point);
      const captured = await until(() => view.evaluate(() => window.latencyDragEvents.some(event =>
        event.type === 'pointerdown' && event.trusted && event.handle
      )), 600).catch(() => false);
      if (!captured) {
        await mouse(view, 'mouseReleased', point);
        save({ kind: 'frames', name: 'sidebar-drag', segment, intervals: [],
          widths: [null, null], validMotion: false, status: 'pointerdown-not-captured' });
        continue;
      }
      await view.evaluate(() => {
        const samples = [];
        const tick = time => {
          samples.push({ time, width: document.querySelector('.sidebar').getBoundingClientRect().width });
          window.latencyDrag.frame = requestAnimationFrame(tick);
        };
        window.latencyDrag = { samples, frame: requestAnimationFrame(tick) };
      });
      const started = performance.now();
      let pointer = point;
      while (performance.now() - started < 5000) {
        const elapsed = performance.now() - started;
        const x = 184 + 92 * (1 - Math.cos(elapsed / 1000 * Math.PI * 2));
        pointer = { x, y: point.y };
        await mouse(view, 'mouseMoved', pointer, true);
        await pause(8);
      }
      const frames = await view.evaluate(() => {
        cancelAnimationFrame(window.latencyDrag.frame);
        return window.latencyDrag.samples;
      });
      await mouse(view, 'mouseReleased', pointer);
      const input = await view.evaluate(() => window.latencyDragEvents.splice(0));
      const widths = [Math.min(...frames.map(f => f.width)), Math.max(...frames.map(f => f.width))];
      const validMotion = widths[1] - widths[0] >= 100;
      if (validMotion) validSegments++;
      save({ kind: 'frames', name: 'sidebar-drag', segment,
        intervals: frames.slice(1).map((frame, index) => Math.round((frame.time - frames[index].time) * 10) / 10),
        widths, validMotion, input });
    }
  } finally {
    await view.stop();
  }
}

async function calibrate() {
  const { view } = await open();
  const [, , target] = projectRoutes[0];
  try {
    const initial = await view.evaluate(rules => window.latencyProbe.matches(rules), target.ready);
    await click(view, target.input);
    await ready(view, target.ready);
    const wrong = await view.evaluate(rules => window.latencyProbe.matches(rules), projectRoutes[1][2].ready);
    await view.evaluate(() => {
      const skeleton = document.createElement('div');
      skeleton.className = 'skeleton-card';
      skeleton.textContent = 'Fixture calibration loading';
      document.querySelector('.session-list').append(skeleton);
    });
    const loading = await view.evaluate(rules => window.latencyProbe.matches(rules), target.ready);
    await view.evaluate(() => document.querySelector('.session-list > .skeleton-card').remove());
    save({ kind: 'calibration', initial, wrong, loading });
    await navigate(view, dashboard);
    await measure(view, target, 'calibration-project-A', 0, 'calibration');
    await navigate(view, dashboard);
    await measure(view, { ...target, ready: [...target.ready, { css: '#fixture-never-ready' }] },
      'calibration-timeout', 1, 'calibration');
  } finally {
    await view.stop();
  }
}

async function flow() {
  const { view, data } = await open();
  try {
    await setupBridge(view, data);
    await seed(view, data);
    await navigate(view, bridgeRoute('status', 'static'));
    await view.evaluate(async () => {
      const internals = window.__TAURI_INTERNALS__;
      const seen = new Map();
      const flushes = [];
      const originalTimeout = window.setTimeout;
      window.setTimeout = function (callback, delay, ...args) {
        if (delay !== 200 || typeof callback !== 'function') {
          return Reflect.apply(originalTimeout, this, [callback, delay, ...args]);
        }
        const armed = performance.now();
        return Reflect.apply(originalTimeout, this, [function (...callbackArgs) {
          flushes.push({ armed, started: performance.now() });
          return Reflect.apply(callback, this, callbackArgs);
        }, delay, ...args]);
      };
      const observer = new MutationObserver(() => {
        const batchDomTime = performance.now();
        for (const label of document.querySelectorAll('.event-log-error')) {
          const sample = seen.get(label.title);
          if (!sample || sample.dom !== undefined) continue;
          sample.dom = batchDomTime;
          requestAnimationFrame(() => {
            if (!label.isConnected) return;
            const list = label.closest('.event-log-list').getBoundingClientRect();
            const row = label.closest('.event-log-entry').getBoundingClientRect();
            if (row.bottom > list.top && row.top < list.bottom) sample.frame = performance.now();
          });
        }
      });
      observer.observe(document.querySelector('.event-log-list'), { subtree: true, childList: true });
      const handler = internals.transformCallback(({ payload }) => {
        if (payload.error?.startsWith('fixture-bridge-')) {
          seen.set(payload.error, { received: performance.now() });
        }
      });
      await internals.invoke('plugin:event|listen', {
        event: 'provider-bridge-event-logged', target: { kind: 'Any' }, handler,
      });
      window.latencyFlow = { seen, flushes, stop: () => {
        observer.disconnect();
        window.setTimeout = originalTimeout;
      } };
    });
    const burst = Number(countArg ?? 5);
    const start = performance.now();
    let written = 0;
    while (performance.now() - start < 12000) {
      writeBridge(data, 100 + written, burst);
      written += burst;
      await pause(520);
    }
    const duration = performance.now() - start;
    await pause(1400);
    const { samples, timerCallbacks } = await view.evaluate(() => {
      const { seen, flushes, stop } = window.latencyFlow;
      stop();
      const samples = Array.from(seen, ([label, item]) => {
        const flush = flushes.findLast(candidate => candidate.started >= item.received &&
          candidate.started <= item.dom && item.dom - candidate.started < 50);
        return { number: Number(label.replace('fixture-bridge-', '')), ...item, flush: flush?.started };
      });
      return { samples, timerCallbacks: flushes.length };
    });
    save({ kind: 'bridge-flow', written, duration, burst, periodMs: 520, timerCallbacks, samples });
  } finally {
    await view.stop();
  }
}

const bridgeRoutes = ['status', 'settings'].flatMap(entry =>
  ['empty', 'static', 'flow'].map(load =>
    [`bridge-${entry}-${load}`, [], bridgeRoute(entry, load), null, load, entry]));
const suites = { project: projectRoutes, subpages: subpageRoutes, secondary: secondaryRoutes, bridge: bridgeRoutes };
if (suite === 'drag') await drag();
else if (suite === 'calibrate') await calibrate();
else if (suite === 'flow') await flow();
else if (suite === 'verify-off') {
  const sampleDir = join(root, `sample-${id}-off`);
  mkdirSync(sampleDir);
  const data = fixtures(join(sampleDir, 'fixture'), size);
  const result = await launch({
    binary, cwd: join(root, 'source'), root: sampleDir, data, mode,
    verifyOff: true,
  });
  save({ kind: 'verify-off', ...result });
  if (!result.alive || !result.profileCreated || result.outputBytes) throw new Error('Probe switch-off check failed');
}
else for (const route of suites[suite].filter(([name]) => name.includes(filter))) await runRoute(route);
console.log(results);
if (smokeFailures) process.exitCode = 1;
