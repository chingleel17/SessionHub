import { expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Window } from "happy-dom";
import { SidebarResizeHandle } from "../src/components/SidebarResizeHandle";
import { I18nProvider } from "../src/i18n/I18nProvider";

test("sidebar width supports drag preview, cancellation, keyboard bounds and restoration", async () => {
  const browser = new Window({ url: "http://localhost", width: 1280 });
  browser.localStorage.setItem("app-locale", "en-US");
  const globals = {
    window: browser,
    document: browser.document,
    localStorage: browser.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(globals)) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const shell = document.createElement("main");
  shell.className = "app-shell";
  document.body.append(shell);
  let root = createRoot(shell);
  const render = (collapsed = false) => act(async () =>
    root.render(<I18nProvider><SidebarResizeHandle collapsed={collapsed} onCollapseToggle={() => undefined} /></I18nProvider>));
  const readWidth = () => shell.style.getPropertyValue("--sidebar-width");
  const separator = () => shell.querySelector<HTMLElement>('[role="separator"]')!;
  const pointer = (name: string, clientX: number) => act(async () => {
    separator().dispatchEvent(new browser.PointerEvent(name, { pointerId: 1, clientX, bubbles: true }) as unknown as Event);
  });
  const key = (name: string) => act(async () => {
    separator().dispatchEvent(new browser.KeyboardEvent("keydown", { key: name, bubbles: true }) as unknown as Event);
  });
  const storageKey = "sessionhub-sidebar-width";
  try {
    await render();
    expect(readWidth()).toBe("280px");
    // happy-dom does not route pointer events via capture; deliver them to the handle.
    separator().setPointerCapture = () => undefined;
    await pointer("pointerdown", 280);
    await pointer("pointermove", 370);
    expect(readWidth()).toBe("370px");
    expect(shell.classList.contains("sidebar-resizing")).toBe(true);
    expect(localStorage.getItem(storageKey)).toBeNull();
    await pointer("lostpointercapture", 370);
    expect(readWidth()).toBe("280px");

    await pointer("pointerdown", 280);
    await pointer("pointerup", 380);
    expect(localStorage.getItem(storageKey)).toBe("380");
    await render(true);
    expect(separator().hidden).toBe(true);
    await render();
    expect(readWidth()).toBe("380px");
    await key("ArrowRight");
    expect(readWidth()).toBe("396px");
    await key("End");
    expect(readWidth()).toBe("512px");
    expect(separator().getAttribute("aria-valuenow")).toBe("512");

    await act(async () => { browser.happyDOM.setViewport({ width: 1000 }); });
    expect(readWidth()).toBe("360px");
    expect(localStorage.getItem(storageKey)).toBe("512");
    await act(async () => { browser.happyDOM.setViewport({ width: 1280 }); });
    expect(readWidth()).toBe("512px");

    await act(async () => root.unmount());
    root = createRoot(shell);
    await render();
    expect(readWidth()).toBe("512px");
    await key("Home");
    expect(readWidth()).toBe("200px");
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
