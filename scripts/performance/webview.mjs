import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { appendFileSync, closeSync, existsSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as pause } from 'node:timers/promises';

export async function until(read, timeout = 10000) {
  const expires = performance.now() + timeout;
  do {
    const value = await read();
    if (value) return value;
    await pause(40);
  } while (performance.now() < expires);
  throw new Error('timeout');
}

async function freePort(requested = 0) {
  const server = createServer();
  server.listen(requested, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function connect(endpoint) {
  const socket = new WebSocket(endpoint);
  const pending = new Map();
  const listeners = new Map();
  let sequence = 0;
  socket.addEventListener('message', event => {
    const { id, result, error, method, params } = JSON.parse(event.data);
    if (method) listeners.get(method)?.(params);
    if (!pending.has(id)) return;
    const { resolve, reject, timer } = pending.get(id);
    clearTimeout(timer);
    pending.delete(id);
    if (error) reject(new Error(error.message));
    else resolve(result);
  });
  socket.addEventListener('close', () => {
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(new Error('WebView2 connection closed'));
    }
    pending.clear();
  });
  await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 15000);
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  return {
    send, close: () => socket.close(), on: (method, listener) => listeners.set(method, listener),
    evaluate: evaluator(send),
  };
}

function evaluator(send) {
  return async (fn, ...args) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
}

function connectStdio(child) {
  const stdout = createInterface({ input: child.stdout });
  const pending = new Map();
  let sequence = 0;
  let started = false;
  stdout.on('line', line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.id === 0) started = true;
    const slot = pending.get(message.id);
    if (!slot) return;
    clearTimeout(slot.timer);
    pending.delete(message.id);
    if (message.error) slot.reject(new Error(message.error));
    else slot.resolve(message.result);
  });
  stdout.on('close', () => {
    for (const slot of pending.values()) {
      clearTimeout(slot.timer);
      slot.reject(new Error('Probe pipe closed'));
    }
    pending.clear();
  });
  child.stdin.on('error', () => child.stdin.destroy());
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Probe pipe timeout: ${method}`));
      }, 15000);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    });
  }
  return {
    started: () => started, send, evaluate: evaluator(send),
    close: () => child.stdin.end(),
  };
}

async function verifyListenerOwner(port, pid) {
  const script = `
    $listeners = Get-NetTCPConnection -State Listen -LocalPort ([int]$env:LATENCY_PORT) -ErrorAction SilentlyContinue
    foreach ($listener in $listeners) {
      $owner = [int]$listener.OwningProcess
      for ($depth = 0; $depth -lt 5 -and $owner -gt 0; $depth++) {
        if ($owner -eq [int]$env:LATENCY_PID) { exit 0 }
        $process = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $owner) -ErrorAction SilentlyContinue
        if (!$process) { break }
        $owner = $process.ParentProcessId
      }
    }
    exit 1
  `;
  return new Promise(resolve => {
    execFile('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, LATENCY_PORT: String(port), LATENCY_PID: String(pid) },
      timeout: 5000, windowsHide: true,
    }, error => resolve(!error));
  });
}

export async function launch({ binary, cwd, root, data, mode, diagnostic, verifyOff }) {
  const port = diagnostic || verifyOff ? 0 : await freePort(Number(process.env.LATENCY_CDP_PORT ?? 0));
  const log = openSync(join(root, 'native.log'), 'wx');
  const child = spawn(binary, [], {
    cwd, stdio: diagnostic || verifyOff ? ['pipe', 'pipe', log] : ['ignore', log, log],
    env: {
      ...process.env,
      APPDATA: data.roaming, LOCALAPPDATA: data.local,
      HOME: data.profile, USERPROFILE: data.profile,
      XDG_CONFIG_HOME: data.empty, XDG_DATA_HOME: data.empty,
      COPILOT_SESSION_MANAGER_APPDATA_OVERRIDE: data.appBase,
      WEBVIEW2_USER_DATA_FOLDER: join(root, 'webview2'),
      SESSIONHUB_LATENCY_STDIO: diagnostic ? '1' : '',
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: (port ? `--remote-debugging-port=${port} ` : '') + '--lang=en-US' +
        (process.env.LATENCY_WEBVIEW_LOG ? ` --enable-logging --v=1 --log-file="${join(root, 'webview.log')}"` : ''),
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(data.profile, 'empty.gitconfig'),
    },
  });
  closeSync(log);
  let client = diagnostic ? connectStdio(child) : undefined;
  let outputBytes = 0;
  if (verifyOff) child.stdout.on('data', chunk => { outputBytes += chunk.length; });
  async function stop() {
    if (client) {
      try {
        if (!diagnostic) {
          await client.evaluate(() => {
            void window.__TAURI_INTERNALS__.invoke('plugin:window|close', { label: 'main' });
          });
        }
      } catch { /* Closing the native window can also close the socket. */ }
      client.close();
    }
    if (child.exitCode === null && child.signalCode === null) {
      // The handle returned from spawn is scoped to this experiment.
      const exited = once(child, 'exit');
      await Promise.race([exited, pause(700)]);
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await exited;
    }
  }
  try {
    await once(child, 'spawn');
    if (verifyOff) {
      const profileCreated = await until(() => existsSync(join(root, 'webview2', 'EBWebView')), 20000);
      await until(() => existsSync(join(data.appBase, 'SessionHub', 'metadata.db')), 20000);
      await pause(1000);
      const alive = child.exitCode === null && child.signalCode === null;
      await stop();
      return { profileCreated, alive, outputBytes };
    }
    if (diagnostic) {
      await until(() => {
        if (child.exitCode !== null) throw new Error(`Probe exited: ${child.exitCode}`);
        return client.started();
      }, 25000);
      if (!existsSync(join(root, 'webview2'))) throw new Error('Isolated WebView2 profile not found');
      const version = await client.send('Browser.getVersion').catch(() => null);
      const browser = version?.product ?? await client.evaluate(() => navigator.userAgent);
      return { ...client, stop, browser, transport: 'native-stdio' };
    }
    let base = `http://127.0.0.1:${port}`;
    let endpointStatus = 'no response';
    const target = await until(async () => {
      if (child.exitCode !== null) throw new Error(`Native app exited: ${child.exitCode}`);
      const result = await fetch(`${base}/json/list`, { signal: AbortSignal.timeout(1500) }).catch(error => {
        if (endpointStatus === 'no response' || endpointStatus.startsWith('network:')) {
          endpointStatus = `network: ${error.cause?.code ?? error.name}`;
        }
        base = base.includes('127.0.0.1') ? `http://[::1]:${port}` : `http://127.0.0.1:${port}`;
        return null;
      });
      if (!result?.ok) return null;
      if (!await verifyListenerOwner(port, child.pid)) throw new Error('Local listener owner is not the test process');
      const options = await result.json();
      endpointStatus = JSON.stringify(options.map(({ type, url }) => ({ type, url })));
      return options.find(page => page.type === 'page' && (
        mode === 'release' ? /^https?:\/\/tauri\.localhost\//.test(page.url) :
          page.url.startsWith('http://127.0.0.1:19423/')
      ));
    }, 20000).catch(error => {
      appendFileSync(join(root, 'native.log'), `\nCDP ${port}: ${endpointStatus}\n`);
      throw new Error(`Native WebView2 target: ${endpointStatus}`, { cause: error });
    });
    // Confirm the Wry profile for this freshly started child exists before issuing any input.
    if (!existsSync(join(root, 'webview2'))) throw new Error('Isolated WebView2 profile not found');
    client = await connect(target.webSocketDebuggerUrl);
    const metadata = await (await fetch(`${base}/json/version`)).json();
    return { ...client, stop, browser: metadata.Browser, transport: 'loopback-cdp' };
  } catch (error) {
    if (child.pid) await stop();
    throw error;
  }
}

export function mouse(view, type, { x, y }, held = false, which = 'left') {
  const button = type === 'mouseMoved' && !held ? 'none' : which;
  return view.send('Input.dispatchMouseEvent', {
    type, x, y, button, buttons: held || type === 'mousePressed' ? (which === 'left' ? 1 : 2) : 0,
    clickCount: type === 'mouseMoved' ? 0 : 1,
    pointerType: 'mouse',
  });
}
