import { expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { Window } from "happy-dom";
import { useSidebarPreference } from "../src/hooks/useSidebarPreference";

test("sidebar preference restores the latest successful write after a queued save failure", async () => {
  const browser = new Window({ url: "http://localhost" });
  const globals = {
    window: browser,
    document: browser.document,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(globals)) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }

  const writes: string[][] = [];
  const errors: unknown[] = [];
  const failure = new Error("settings write failed");
  let update: ReturnType<typeof useSidebarPreference>["update"] | undefined;
  function Harness() {
    const state = useSidebarPreference(["initial"], async (next) => {
      writes.push(next);
      if (next.includes("rejected")) throw failure;
    }, (error) => errors.push(error));
    update = state.update;
    return <output>{state.value.join(",")}</output>;
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Harness />));
    expect(container.textContent).toBe("initial");

    await act(async () => {
      const saved = update!((keys) => [...keys, "saved"]);
      const rejected = update!((keys) => [...keys, "rejected"]);
      expect(await saved).toBe(true);
      expect(await rejected).toBe(false);
    });
    expect(writes).toEqual([["initial", "saved"], ["initial", "saved", "rejected"]]);
    expect(container.textContent).toBe("initial,saved");
    expect(errors).toEqual([failure]);
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
