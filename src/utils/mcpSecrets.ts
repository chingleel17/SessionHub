/** 表單內一律以 `{file:~/.secrets/檔名}` 與 `{env:名稱}`（OpenCode 原生語法）表示引用，
 *  寫入其他平台時才轉換為該平台的寫法。 */

/** 值的存放位置：config＝明文寫在設定檔；file＝`~/.secrets` 下的檔案；env＝環境變數。 */
export type FieldStorage = "config" | "file" | "env";

/** 一組 header 或環境變數。 */
export type McpField = {
  key: string;
  value: string;
  storage: FieldStorage;
  /** 自訂檔名或變數名；空字串代表使用預設名稱。 */
  secretName: string;
  revealed: boolean;
};

export function emptyField(): McpField {
  return { key: "", value: "", storage: "config", secretName: "", revealed: false };
}

/** 以指令輸出 headers 的欄位名稱；指令可讀檔，因此這些平台的 header 能引用 secret 檔。 */
const HEADERS_HELPER_FIELDS: Record<string, string> = {
  claude: "headersHelper",
  codex: "http_headers_helper",
};

const SECRET_REFERENCE = /^((?:Bearer|Basic|Token) +)?\{file:~\/\.secrets\/([A-Za-z0-9_-][A-Za-z0-9._-]*)\}$/i;
const HELPER_PREFIX =
  "node -p \"const r=f=>require('fs').readFileSync(require('os').homedir()+'/.secrets/'+f,'utf8').trim();JSON.stringify({";
const HELPER_SUFFIX = '})"';

/** 平台可用的引用方式，依建議順序排列。 */
export function fieldStorages(provider: string, isHttp: boolean): ("file" | "env")[] {
  if (provider === "opencode") return ["file", "env"];
  if (!isHttp) return ["env"];
  if (provider === "claude") return ["file", "env"];
  return provider === "codex" ? ["file"] : ["env"];
}

/** codex 的 env_vars 只能原名轉送。 */
export function isForwardOnly(provider: string, isHttp: boolean): boolean {
  return provider === "codex" && !isHttp;
}

/** 切換平台後，改用新平台支援的存放位置；已自訂名稱且仍支援者維持不變。 */
export function adaptField(field: McpField, provider: string, isHttp: boolean): McpField {
  if (field.storage === "config") return field;
  const storages = fieldStorages(provider, isHttp);
  if (field.secretName && storages.includes(field.storage)) return field;
  return { ...field, storage: storages[0], secretName: "" };
}

export function hasFileReference(value: string): boolean {
  return value.includes("{file:");
}

function hasReference(value: string): boolean {
  return hasFileReference(value) || value.includes("{env:") || value.includes("${");
}

/** 將設定檔中的值還原為欄位；整個值就是一個引用時，還原出存放位置與名稱。 */
export function fieldFromValue(key: string, raw: string, provider: string): McpField {
  const value = usesDollarReferences(provider) ? fromDollarReferences(raw) : raw;
  const file = /^\{file:~\/\.secrets\/([A-Za-z0-9_-][A-Za-z0-9._-]*)\}$/.exec(value);
  if (file) return { ...emptyField(), key, storage: "file", secretName: file[1] };
  const env = /^\{env:([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value);
  if (env) return { ...emptyField(), key, storage: "env", secretName: env[1] };
  // 引用本身不是機密，直接顯示。
  return { ...emptyField(), key, value: raw, revealed: hasReference(raw) };
}

/** 解析貼上的 `名稱=值`（.env 格式，可多行）；任一行不符合時回傳 null，當成一般文字貼上。 */
export function parseEnvLines(text: string): McpField[] | null {
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  const fields: McpField[] = [];
  for (const line of lines) {
    const match = /^(?:export +)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!match) return null;
    fields.push({ ...emptyField(), key: match[1], value: match[2].trim().replace(/^(["'])(.*)\1$/, "$2") });
  }
  return fields.length > 0 ? fields : null;
}

export function defaultSecretName(serverName: string, key: string, storage: "file" | "env"): string {
  const name = `${serverName}-${key}`
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (storage === "file") return name;
  return name.replace(/-/g, "_").replace(/^(?=\d)/, "_").toUpperCase();
}

type FieldPlan = {
  /** 欄位名稱 → 寫入設定檔的值或引用。 */
  values: Record<string, string>;
  /** `~/.secrets` 下的檔名 → 檔案內容。 */
  secretFiles: Record<string, string>;
};

export type FieldErrorKey = "fieldKeyRequired" | "fieldKeyDuplicate" | "secretNameInvalid" | "secretNameDuplicate" | "secretValueRequired";

/** 依各欄位的存放位置，規劃寫入設定檔的值與 secret 檔。
 *  prefix 為固定前綴（如 `Bearer `）；值以 `Basic ` 等前綴開頭時，前綴也留在設定檔，只移出 token。 */
export function planFields(
  fields: (McpField & { prefix?: string; required?: boolean })[],
  serverName: string,
  provider: string,
  isHttp: boolean,
): FieldPlan | { errorKey: FieldErrorKey } {
  const plan: FieldPlan = { values: {}, secretFiles: {} };
  const usedKeys = new Set<string>();
  for (const field of fields) {
    const key = field.key.trim();
    const value = field.value.trim();
    const customName = field.secretName.trim();
    if (!key) {
      if (!value && !customName && !field.required) continue;
      return { errorKey: "fieldKeyRequired" };
    }
    // HTTP header 名稱不分大小寫。
    const identity = isHttp ? key.toLowerCase() : key;
    if (usedKeys.has(identity)) return { errorKey: "fieldKeyDuplicate" };
    usedKeys.add(identity);

    if (field.storage === "env") {
      const name = isForwardOnly(provider, isHttp) ? key : customName || defaultSecretName(serverName, key, "env");
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return { errorKey: "secretNameInvalid" };
      plan.values[key] = `${field.prefix ?? ""}{env:${name}}`;
      continue;
    }
    // 使用者可能連同前綴一起貼上。
    const ownPrefix = /^(?:Bearer|Basic|Token) +(?=\S)/i.exec(value)?.[0] ?? "";
    const prefix = field.prefix ?? ownPrefix;
    const token = value.slice(ownPrefix.length);
    // 整個值就是引用時照原樣寫入；僅是內容含有類似字元者仍視為 token，避免以明文寫入設定檔。
    if (field.storage === "config" || /^(?:\{(?:file|env):[^}]+\}|\$\{[^}]+\})$/.test(token)) {
      if (field.required && !token) return { errorKey: "secretValueRequired" };
      plan.values[key] = prefix + token;
      continue;
    }
    // 只填檔名而未輸入值，代表沿用既有檔案。
    if (!token && !customName) return { errorKey: "secretValueRequired" };
    const name = customName || defaultSecretName(serverName, key, "file");
    if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(name)) return { errorKey: "secretNameInvalid" };
    plan.values[key] = `${prefix}{file:~/.secrets/${name}}`;
    if (!token) continue;
    // Windows 與 macOS 的檔名不分大小寫。
    if (Object.keys(plan.secretFiles).some((used) => used.toLowerCase() === name.toLowerCase())) {
      return { errorKey: "secretNameDuplicate" };
    }
    plan.secretFiles[name] = token;
  }
  return plan;
}

function toDollarReferences(value: string): string {
  return value.replace(/\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, name: string) => `\${${name}}`);
}

/** claude 與 copilot 以 `${VAR}` 引用環境變數；其他平台會將它視為一般文字。 */
export function usesDollarReferences(provider: string): boolean {
  return provider === "claude" || provider === "copilot";
}

export function fromDollarReferences(text: string): string {
  return text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, name: string) => `{env:${name}}`);
}

type NativeFields = { fields: Record<string, unknown> } | { errorKey: "referenceUnsupported" };

/** 將 headers 轉為該平台的設定欄位；無法表達的引用回傳錯誤，避免引用字串被原樣當成 token 送出。 */
export function nativeHeaderFields(provider: string, headers: Record<string, string>): NativeFields {
  const plain: Record<string, string> = {};
  const helperEntries: string[] = [];
  const helperField = HEADERS_HELPER_FIELDS[provider];
  for (const [key, value] of Object.entries(headers)) {
    if (provider === "opencode") {
      plain[key] = value;
    } else if (hasFileReference(value)) {
      const reference = SECRET_REFERENCE.exec(value.trim());
      // 名稱會寫進 shell 指令，僅允許不需跳脫的字元。
      if (!helperField || !reference || !/^[A-Za-z0-9_-]+$/.test(key)) return { errorKey: "referenceUnsupported" };
      helperEntries.push(`'${key}':'${reference[1] ?? ""}'+r('${reference[2]}')`);
    } else if (provider === "codex" && value.includes("{env:")) {
      return { errorKey: "referenceUnsupported" };
    } else {
      plain[key] = toDollarReferences(value);
    }
  }
  return {
    fields: {
      ...(Object.keys(plain).length > 0 ? { [provider === "codex" ? "http_headers" : "headers"]: plain } : {}),
      ...(helperEntries.length > 0 ? { [helperField]: HELPER_PREFIX + helperEntries.join(",") + HELPER_SUFFIX } : {}),
    },
  };
}

/** 將環境變數轉為該平台的設定欄位。 */
export function nativeEnvFields(provider: string, env: Record<string, string>): NativeFields {
  if (provider === "opencode") {
    return { fields: Object.keys(env).length > 0 ? { environment: env } : {} };
  }
  const plain: Record<string, string> = {};
  const forwarded: string[] = [];
  for (const [key, value] of Object.entries(env)) {
    if (hasFileReference(value)) return { errorKey: "referenceUnsupported" };
    if (provider !== "codex") {
      plain[key] = toDollarReferences(value);
    } else if (value === `{env:${key}}`) {
      forwarded.push(key);
    } else if (value.includes("{env:")) {
      return { errorKey: "referenceUnsupported" };
    } else {
      plain[key] = value;
    }
  }
  return {
    fields: {
      ...(Object.keys(plain).length > 0 ? { env: plain } : {}),
      ...(forwarded.length > 0 ? { env_vars: forwarded } : {}),
    },
  };
}

/** 反解析由 nativeHeaderFields 產生的指令；其他指令回傳 null，由呼叫端保留原設定。 */
export function parseHeadersHelper(command: unknown): Record<string, string> | null {
  if (typeof command !== "string" || !command.startsWith(HELPER_PREFIX) || !command.endsWith(HELPER_SUFFIX)) return null;
  const headers: Record<string, string> = {};
  for (const entry of command.slice(HELPER_PREFIX.length, -HELPER_SUFFIX.length).split(",")) {
    const match = /^'([A-Za-z0-9_-]+)':'([A-Za-z]* *)'\+r\('([A-Za-z0-9._-]+)'\)$/.exec(entry);
    if (!match) return null;
    headers[match[1]] = `${match[2]}{file:~/.secrets/${match[3]}}`;
  }
  return headers;
}

/** 反解析 codex 的 env_vars；含物件形式（如 remote 來源）時回傳 null。 */
export function parseForwardedEnv(envVars: unknown): Record<string, string> | null {
  if (!Array.isArray(envVars) || !envVars.every((name): name is string => typeof name === "string")) return null;
  return Object.fromEntries(envVars.map((name) => [name, `{env:${name}}`]));
}
