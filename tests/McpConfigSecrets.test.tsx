import { expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Window } from "happy-dom";

import { McpConfigView, type McpScopeGroup } from "../src/components/McpConfigView";
import { I18nProvider } from "../src/i18n/I18nProvider";
import { enUsMessages as en } from "../src/locales/en-US";

type Harness = {
  container: { querySelector: (selector: string) => unknown; textContent: string };
  calls: unknown[][];
  click: (selector: string) => Promise<void>;
  change: (selector: string, value: string) => Promise<void>;
};

async function withView(providers: McpScopeGroup["providers"], run: (harness: Harness) => Promise<void>) {
  const browser = new Window({ url: "http://localhost" });
  browser.localStorage.setItem("app-locale", "en-US");
  const globals = { window: browser, document: browser.document, localStorage: browser.localStorage, IS_REACT_ACT_ENVIRONMENT: true };
  const saved = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

  const calls: unknown[][] = [];
  const noop = async () => undefined;
  const group: McpScopeGroup = {
    scope: { kind: "global" }, label: "Global", isLoading: false, isFetching: false,
    providers,
    onRefresh: noop, onUpsert: async (...args) => { calls.push(args); }, onDelete: noop, onSetEnabled: noop,
    onTestConnection: async () => ({ kind: "ok" }), onOpenConfig: noop, onRevealConfig: noop,
  };
  const container = browser.document.createElement("div");
  browser.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const click = (selector: string) => act(async () => { (container.querySelector(selector) as unknown as HTMLElement).click(); });
  // react-dom 在建立 DOM 前就已載入，不會監聽 input 事件，因此直接呼叫元件的 onChange。
  const change = (selector: string, value: string) => act(async () => {
    const input = container.querySelector(selector) as unknown as Record<string, { onChange: (event: unknown) => void }>;
    // happy-dom 的 select 不會列出自訂屬性，改由一般元素取得屬性名稱（同一份 react-dom 皆相同）。
    const propsKey = Object.keys(container.querySelector("button")!).find((key) => key.startsWith("__reactProps$"))!;
    input[propsKey].onChange({ currentTarget: { value } });
  });

  try {
    await act(async () => root.render(<I18nProvider><McpConfigView groups={[group]} /></I18nProvider>));
    await run({ container, calls, click, change });
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    await browser.happyDOM.close();
  }
}

function provider(providerId: string, config?: object): McpScopeGroup["providers"][number] {
  return {
    providerId, configPath: "x", configExists: true, enabled: true, diagnostics: [],
    servers: config ? [{ name: "srv", enabled: true, editable: true, configJson: JSON.stringify(config) }] : [],
  };
}

const ADD = ".mcp-inline-header .agents-toolbar-actions button:last-child";
const URL_INPUT = 'input[placeholder="https://example.com/mcp"]';
const TOKEN = ".mcp-auth-section .mcp-field-value input";
const authSelect = (key: "mcp.auth.label" | "mcp.field.storageOf") => `select[aria-label="${en[key].replace("{name}", "Token")}"]`;
const SAVE = ".mcp-editor-confirm-group .primary-button";

test("新增時選擇 Bearer，token 預設存成獨立檔案", async () => {
  await withView([provider("opencode"), provider("copilot")], async ({ container, calls, click, change }) => {
    await click(ADD);
    await change(".mcp-editor-fields > label input", "srv");
    await change(URL_INPUT, "http://x");
    expect(container.textContent).toContain(en["mcp.auth.noneHint"]);
    await change(authSelect("mcp.auth.label"), "bearer");
    expect(container.textContent).toContain(en["mcp.field.hint.file"]);
    await click(SAVE);
    expect(container.textContent).toContain(en["mcp.editor.errorSecretValueRequired"]);
    await change(TOKEN, "dummy");
    await click(SAVE);

    expect(JSON.parse(calls[0][3] as string).headers).toEqual({ Authorization: "Bearer {file:~/.secrets/srv-authorization}" });
    expect(calls[0][4]).toEqual({ "srv-authorization": "dummy" });
  });
});

test("切換到 copilot 時改用環境變數，不寫入 token", async () => {
  await withView([provider("opencode"), provider("copilot")], async ({ container, calls, click, change }) => {
    await click(ADD);
    await change(".mcp-editor-fields > label input", "srv");
    await change(URL_INPUT, "http://x");
    await change(authSelect("mcp.auth.label"), "bearer");
    await change(TOKEN, "dummy");
    await change(".mcp-editor-fields > div:first-child select", "copilot");
    expect(container.textContent).toContain(en["mcp.field.hint.env"]);
    await click(SAVE);

    expect(JSON.parse(calls[0][3] as string).headers).toEqual({ Authorization: "Bearer ${SRV_AUTHORIZATION}" });
    expect(calls[0][4]).toEqual({});
  });
});

test("編輯既有設定時還原驗證方式，未更動則原樣儲存", async () => {
  const headers = [
    { Authorization: "Bearer {file:~/.secrets/shared}", "X-Region": "tw" },
    { "X-API-Key": "plain", "X-Region": "tw" },
    { "X-Region": "tw" },
    { Authorization: "Basic {env:CRED}" },
  ];
  for (const value of headers) {
    await withView([provider("opencode", { type: "remote", url: "http://x", headers: value })], async ({ calls, click }) => {
      await click(".mcp-row-clickable");
      await click(SAVE);
      expect(JSON.parse(calls[0][3] as string).headers).toEqual(value);
      expect(calls[0][4]).toEqual({});
    });
  }
});

test("環境變數逐列設定存放位置，改名不影響其他列", async () => {
  const config = { type: "local", command: ["run"], environment: { API: "dummy", OTHER: "tw" } };
  await withView([provider("opencode", config)], async ({ calls, click, change }) => {
    await click(".mcp-row-clickable");
    await change(".mcp-field-row select", "file");
    await change(".mcp-field-row .mcp-field-key", "API_KEY");
    await click(SAVE);

    expect(JSON.parse(calls[0][3] as string).environment).toEqual({ API_KEY: "{file:~/.secrets/srv-api_key}", OTHER: "tw" }); // secret-scan: allow
    expect(calls[0][4]).toEqual({ "srv-api_key": "dummy" });
  });
});

test("複製時將 ${VAR} 轉為目標平台寫法，無法轉換則阻止", async () => {
  const COPY = `[aria-label="${en["mcp.action.copyTo"]}"]`;
  const CONFIRM = ".mcp-copy-dialog .primary-button";
  const http = (value: string) => ({ type: "http", url: "http://x", headers: { Authorization: value } });

  await withView([provider("claude", http("Bearer ${TOKEN}")), provider("opencode")], async ({ calls, click }) => {
    await click(COPY);
    await click(CONFIRM);
    expect(JSON.parse(calls[0][3] as string).headers).toEqual({ Authorization: "Bearer {env:TOKEN}" });
  });
  for (const [target, value] of [["codex", "Bearer ${TOKEN}"], ["opencode", "Bearer ${TOKEN:-x}"]]) {
    await withView([provider("claude", http(value)), provider(target)], async ({ container, calls, click }) => {
      await click(COPY);
      await click(CONFIRM);
      expect(calls).toHaveLength(0);
      expect(container.textContent).toContain(en["mcp.editor.errorReferenceUnsupported"]);
    });
  }
});
