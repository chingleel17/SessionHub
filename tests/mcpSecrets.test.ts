import { expect, test } from "bun:test";

import {
  adaptField, emptyField, fieldFromValue, fieldStorages, nativeEnvFields, nativeHeaderFields, parseEnvLines, parseForwardedEnv,
  parseHeadersHelper, planFields, type McpField,
} from "../src/utils/mcpSecrets";

const field = (patch: Partial<McpField>): McpField => ({ ...emptyField(), ...patch });

const fileReference = { Authorization: "Bearer {file:~/.secrets/srv-auth}" };

test("依平台與類型提供存放位置，切換平台時改用支援的位置", () => {
  expect(["opencode", "claude", "codex", "copilot"].map((id) => [fieldStorages(id, true), fieldStorages(id, false)])).toEqual([
    [["file", "env"], ["file", "env"]], [["file", "env"], ["env"]], [["file"], ["env"]], [["env"], ["env"]],
  ]);
  const custom = field({ storage: "file", secretName: "my-file" });
  expect(adaptField(custom, "claude", true)).toEqual(custom);
  expect(adaptField(custom, "copilot", true)).toEqual(field({ storage: "env" }));
  expect(adaptField(field({ value: "x" }), "copilot", true).storage).toBe("config");
});

test("依存放位置產生引用，認證前綴留在設定檔", () => {
  const auth = field({ key: "Authorization", value: "abc", storage: "file" });
  const expected = {
    values: { Authorization: "Bearer {file:~/.secrets/my-server-authorization}", "X-Region": "tw" },
    secretFiles: { "my-server-authorization": "abc" },
  };
  for (const value of ["abc", "Bearer abc"]) {
    expect(planFields([{ ...auth, value, prefix: "Bearer " }, field({ key: "X-Region", value: "tw" }), emptyField()], "My Server", "claude", true)).toEqual(expected);
  }
  expect(planFields([{ ...auth, storage: "env", prefix: "Bearer " }], "9 Server", "copilot", true)).toEqual({
    values: { Authorization: "Bearer {env:_9_SERVER_AUTHORIZATION}" }, secretFiles: {},
  });
  expect(planFields([field({ key: "API_KEY", storage: "env", secretName: "ignored" })], "s", "codex", false)).toEqual({
    values: { API_KEY: "{env:API_KEY}" }, secretFiles: {}, // secret-scan: allow
  });
  // token 只是剛好含有 `${` 時仍須移出設定檔。
  expect(planFields([{ ...auth, value: "a${b" }], "s", "opencode", true)).toMatchObject({ secretFiles: { "s-authorization": "a${b" } });
});

test("只填檔名時沿用既有檔案，缺少值則拒絕", () => {
  const saved = field({ key: "A", storage: "file", secretName: "shared" });
  expect(planFields([saved], "s", "opencode", true)).toEqual({ values: { A: "{file:~/.secrets/shared}" }, secretFiles: {} });
  expect(planFields([{ ...saved, secretName: "" }], "s", "opencode", true)).toEqual({ errorKey: "secretValueRequired" });
  expect(planFields([{ ...field({ key: "A" }), required: true }], "s", "opencode", true)).toEqual({ errorKey: "secretValueRequired" });
});

test("拒絕空白、重複或不合法的名稱", () => {
  const plan = (...fields: Partial<McpField>[]) => planFields(fields.map(field), "s", "opencode", true);
  expect(plan({ value: "x" })).toEqual({ errorKey: "fieldKeyRequired" });
  expect(plan({ key: "Authorization", value: "x" }, { key: "authorization", value: "y" })).toEqual({ errorKey: "fieldKeyDuplicate" });
  for (const secretName of ["../x", "a/b", "a\\b", ".hidden", "C:x", "a}", "a'b"]) {
    expect(plan({ key: "a", value: "1", storage: "file", secretName })).toEqual({ errorKey: "secretNameInvalid" });
  }
  expect(plan({ key: "a", storage: "env", secretName: "A-B" })).toEqual({ errorKey: "secretNameInvalid" });
  expect(plan({ key: "a", value: "1", storage: "file", secretName: "same" }, { key: "b", value: "2", storage: "file", secretName: "SAME" }))
    .toEqual({ errorKey: "secretNameDuplicate" });
});

test("設定檔中的引用還原為存放位置", () => {
  expect(fieldFromValue("A", "{file:~/.secrets/x}", "opencode")).toEqual(field({ key: "A", storage: "file", secretName: "x" }));
  expect(fieldFromValue("A", "${X}", "claude")).toEqual(field({ key: "A", storage: "env", secretName: "X" }));
  // opencode 不解讀 `${X}`，必須保留原文。
  expect(fieldFromValue("A", "${X}", "opencode")).toMatchObject({ value: "${X}", storage: "config" });
  expect(fieldFromValue("A", "plain", "opencode")).toEqual(field({ key: "A", value: "plain" }));
});

test("貼上多行 .env 內容", () => {
  expect(parseEnvLines("# c\r\nA=1\r\nexport B=\"x=y\"\n")).toEqual([field({ key: "A", value: "1" }), field({ key: "B", value: "x=y" })]);
  expect(parseEnvLines("API_KEY")).toBeNull();
  expect(parseEnvLines("A=1\nnot a pair")).toBeNull();
});

test("claude 與 codex 以 helper 指令引用 secret 檔，且可還原", () => {
  for (const [provider, helper, plain] of [["claude", "headersHelper", "headers"], ["codex", "http_headers_helper", "http_headers"]]) {
    const native = nativeHeaderFields(provider, { ...fileReference, "X-Key": "{file:~/.secrets/k}", "X-Region": "tw" });
    if ("errorKey" in native) throw new Error(native.errorKey);
    expect(native.fields[plain]).toEqual({ "X-Region": "tw" });
    expect(parseHeadersHelper(native.fields[helper])).toEqual({ ...fileReference, "X-Key": "{file:~/.secrets/k}" });
  }
  expect(parseHeadersHelper("/opt/bin/get-headers.sh")).toBeNull();
});

test("無法表達的引用與會破壞指令的名稱一律拒絕", () => {
  const unsupported = { errorKey: "referenceUnsupported" } as const;
  expect(nativeHeaderFields("copilot", fileReference)).toEqual(unsupported);
  expect(nativeHeaderFields("claude", { A: "{file:./x}" })).toEqual(unsupported);
  expect(nativeHeaderFields("claude", { "a'b": "{file:~/.secrets/x}" })).toEqual(unsupported);
  expect(nativeHeaderFields("codex", { A: "{env:X}" })).toEqual(unsupported);
  expect(nativeEnvFields("claude", { A: "{file:~/.secrets/x}" })).toEqual(unsupported);
  expect(nativeEnvFields("codex", { A: "{env:B}" })).toEqual(unsupported);
});

test("環境變數引用轉為各平台寫法", () => {
  const env = { KEY: "{env:KEY}", PORT: "1" };
  expect(nativeEnvFields("opencode", env)).toEqual({ fields: { environment: env } });
  expect(nativeEnvFields("claude", env)).toEqual({ fields: { env: { KEY: "${KEY}", PORT: "1" } } });
  expect(nativeEnvFields("codex", env)).toEqual({ fields: { env: { PORT: "1" }, env_vars: ["KEY"] } });
  expect(nativeHeaderFields("copilot", { A: "Bearer {env:X}" })).toEqual({ fields: { headers: { A: "Bearer ${X}" } } });
  expect(parseForwardedEnv(["KEY"])).toEqual({ KEY: "{env:KEY}" });
  expect(parseForwardedEnv([{ name: "KEY", source: "remote" }])).toBeNull();
});
