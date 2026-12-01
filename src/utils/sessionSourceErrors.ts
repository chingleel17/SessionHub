import type { MessageKey } from "../locales/zh-TW";

/** 後端回傳的 session 來源錯誤碼與對應提示（與 Rust `opencode_v2.rs` 常數同步） */
const SESSION_SOURCE_ERROR_KEYS: Record<string, MessageKey> = {
  "opencode-v2-resume:source-unavailable": "toast.opencodeResume.sourceUnavailable",
  "opencode-v2-resume:session-missing": "toast.opencodeResume.sessionMissing",
  "opencode-v2-resume:cli-mismatch": "toast.opencodeResume.cliMismatch",
  "opencode-v2-resume:source-mismatch": "toast.opencodeResume.sourceMismatch",
  "session-source:read-only": "session.actions.readOnlySource",
};

/** 將已知的來源錯誤碼轉為翻譯 key；其他錯誤回傳 null */
export function sessionSourceErrorKey(error: unknown): MessageKey | null {
  return typeof error === "string" ? SESSION_SOURCE_ERROR_KEYS[error] ?? null : null;
}
