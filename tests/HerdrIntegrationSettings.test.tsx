import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Window } from "happy-dom";

import { SettingsView } from "../src/components/SettingsView";
import { I18nProvider } from "../src/i18n/I18nProvider";
import { ThemeProvider } from "../src/theme/ThemeProvider";
import { enUsMessages } from "../src/locales/en-US";
import { mergeAppSettings } from "../src/utils/appSettingsDefaults";
import { resolveErrorMessage } from "../src/utils/resolveErrorMessage";

test("Herdr 設定在讀取狀態失敗時顯示後端原因，不顯示過期的更新提示", async () => {
  const browser = new Window({ url: "http://localhost" });
  browser.localStorage.setItem("app-locale", "en-US");
  browser.localStorage.setItem("app-theme", "light");
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: browser.localStorage });
  const noop = () => undefined;
  const render = (error: unknown) => renderToStaticMarkup(
    <I18nProvider>
      <ThemeProvider>
        <SettingsView
          settingsForm={{ copilotRoot: "", opencodeRoot: "", codexRoot: "", enabledProviders: [], showArchived: false, ...mergeAppSettings(undefined) }}
          onFormChange={noop} onSave={noop} onBrowseDirectory={noop} onBrowseFile={noop}
          onDetectTerminal={noop} onDetectVscode={noop} onDetectTools={noop} toolAvailability={null}
          providerDirectoryExists={{}} onProviderAction={noop} onOpenProviderPath={noop}
          onEditProviderPath={noop} pendingProviderAction={null} onOpenEventMonitor={noop}
          herdrIntegration={{ state: "needsUpdate", herdrHome: "C:/herdr", cliAvailable: true }}
          herdrStatusError herdrStatusErrorDetail={resolveErrorMessage(error, "")}
          herdrActionPending={false} onHerdrAction={noop}
        />
      </ThemeProvider>
    </I18nProvider>,
  );

  try {
    const detail = "Herdr integration path is a filesystem link: C:/herdr/layouts/sessionhub.json";
    const markup = render(detail);
    expect(markup).toContain(enUsMessages["settings.herdr.statusError"]);
    expect(markup).toContain(`<div class="provider-integration-error" role="alert"><p>${detail}</p></div>`);
    expect(markup).not.toContain(enUsMessages["settings.herdr.updateHint"]);
    const fallback = render(null);
    expect(fallback).toContain(enUsMessages["settings.herdr.statusError"]);
    expect(fallback).not.toContain('class="provider-integration-error" role="alert"');
  } finally {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else Reflect.deleteProperty(globalThis, "localStorage");
    await browser.happyDOM.close();
  }
});
