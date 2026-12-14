import type { ReactNode } from "react";
import { useI18n } from "../i18n/I18nProvider";
import { defaultSecretName, emptyField, fieldStorages, isForwardOnly, parseEnvLines, type FieldStorage, type McpField } from "../utils/mcpSecrets";
import { AddIcon, DeleteIcon, EyeIcon, EyeOffIcon } from "./Icons";
import { IconButton } from "./ui/IconButton";
import { Select } from "./ui/Select";

type FieldContext = {
  provider: string;
  isHttp: boolean;
  serverName: string;
};

type FieldPartProps = FieldContext & {
  field: McpField;
  onChange: (patch: Partial<McpField>) => void;
  /** 供輔助技術辨識所屬欄位。 */
  name: string;
};

/** 值的存放位置；選項依平台支援的寫法而定。 */
export function McpStorageSelect({ provider, isHttp, field, onChange, name }: FieldPartProps) {
  const { t } = useI18n();
  return (
    <Select
      value={field.storage}
      aria-label={t("mcp.field.storageOf", { name })}
      onChange={(event) => onChange({ storage: event.currentTarget.value as FieldStorage })}
    >
      {[...fieldStorages(provider, isHttp), "config" as const].map((storage) => (
        <option key={storage} value={storage}>{t(`mcp.field.storage.${storage}`)}</option>
      ))}
    </Select>
  );
}

/** 值輸入框；選擇環境變數時改為輸入變數名稱，因為 SessionHub 不會保存值。 */
export function McpValueInput({ provider, isHttp, serverName, field, onChange, name, placeholder }: FieldPartProps & { placeholder: string }) {
  const { t } = useI18n();
  if (field.storage === "env") {
    const forwardOnly = isForwardOnly(provider, isHttp);
    return (
      <div className="mcp-field-value">
        <input
          type="text"
          value={forwardOnly ? field.key : field.secretName}
          disabled={forwardOnly}
          aria-label={t("mcp.field.envNameOf", { name })}
          placeholder={defaultSecretName(serverName, field.key, "env")}
          onChange={(event) => onChange({ secretName: event.currentTarget.value })}
        />
      </div>
    );
  }
  return (
    <div className="mcp-field-value mcp-field-value--revealable">
      <input
        type={field.revealed ? "text" : "password"}
        autoComplete="off"
        value={field.value}
        aria-label={t("mcp.field.valueOf", { name })}
        placeholder={field.storage === "file" && field.secretName ? t("mcp.field.keepExisting") : placeholder}
        onChange={(event) => onChange({ value: event.currentTarget.value })}
      />
      <IconButton
        label={field.revealed ? t("mcp.editor.hideHeaderValue") : t("mcp.editor.showHeaderValue")}
        onClick={() => onChange({ revealed: !field.revealed })}
      >
        {field.revealed ? <EyeOffIcon size={15} /> : <EyeIcon size={15} />}
      </IconButton>
    </div>
  );
}

export function McpFileNameInput({ serverName, field, onChange, name }: FieldPartProps) {
  const { t } = useI18n();
  return (
    <div className="mcp-field-file">
      <span>~/.secrets/</span>
      <input
        type="text"
        value={field.secretName}
        aria-label={t("mcp.field.fileNameOf", { name })}
        placeholder={defaultSecretName(serverName, field.key, "file")}
        onChange={(event) => onChange({ secretName: event.currentTarget.value })}
      />
    </div>
  );
}

type McpFieldRowsProps = FieldContext & {
  label: ReactNode;
  addLabel: string;
  keyPlaceholder: string;
  hint?: string;
  fields: McpField[];
  onChange: (fields: McpField[]) => void;
};

/** header 與環境變數共用的列表；每列各自決定值的存放位置。 */
export function McpFieldRows({ label, addLabel, keyPlaceholder, hint, fields, onChange, ...context }: McpFieldRowsProps) {
  const { t } = useI18n();
  const update = (index: number, patch: Partial<McpField>) =>
    onChange(fields.map((field, i) => (i === index ? { ...field, ...patch } : field)));

  return (
    <div className="field-group">
      <span className="mcp-editor-config-label-row">
        {label}
        <IconButton label={addLabel} onClick={() => onChange([...fields, emptyField()])}>
          <AddIcon size={15} />
        </IconButton>
      </span>
      {fields.map((field, index) => {
        const part = {
          ...context,
          field,
          name: field.key || String(index + 1),
          onChange: (patch: Partial<McpField>) => update(index, patch),
        };
        return (
          // eslint-disable-next-line react/no-array-index-key
          <div key={index} className="mcp-field-row">
            <input
              type="text"
              className="mcp-field-key"
              value={field.key}
              aria-label={t("mcp.field.key")}
              placeholder={keyPlaceholder}
              onChange={(event) => update(index, { key: event.currentTarget.value })}
              onPaste={context.isHttp ? undefined : (event) => {
                const pasted = parseEnvLines(event.clipboardData.getData("text"));
                if (!pasted) return;
                event.preventDefault();
                onChange([...fields.slice(0, index), ...pasted, ...fields.slice(index + 1)]);
              }}
            />
            <McpValueInput {...part} placeholder={t("mcp.editor.headerValuePlaceholder")} />
            <McpStorageSelect {...part} />
            <IconButton label={t("mcp.editor.removeHeader")} danger onClick={() => onChange(fields.filter((_, i) => i !== index))}>
              <DeleteIcon size={15} />
            </IconButton>
            {field.storage === "file" ? <McpFileNameInput {...part} /> : null}
          </div>
        );
      })}
      {hint ? <span className="mcp-field-hint">{hint}</span> : null}
    </div>
  );
}
