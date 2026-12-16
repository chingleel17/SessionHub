import { useEffect, useRef, useState } from "react";

export function useSidebarPreference(
  initial: string[] | undefined,
  persist: (value: string[]) => Promise<unknown>,
  onError: (error: unknown) => void,
) {
  const [value, setValue] = useState<string[]>([]);
  const current = useRef(value);
  const saved = useRef(value);
  const loaded = useRef(false);
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  const revision = useRef(0);

  useEffect(() => {
    if (!initial || loaded.current) return;
    loaded.current = true;
    current.current = initial;
    saved.current = initial;
    setValue(initial);
  }, [initial]);

  const update = (change: (previous: string[]) => string[]): Promise<boolean> => {
    if (!loaded.current) return Promise.resolve(false);
    const next = change(current.current);
    if (next.length === current.current.length && next.every((key, index) => key === current.current[index])) {
      return queue.current;
    }
    const request = ++revision.current;
    current.current = next;
    setValue(next);
    queue.current = queue.current.then(async () => {
      try {
        await persist(next);
        saved.current = next;
        return true;
      } catch (error) {
        if (revision.current === request) {
          current.current = saved.current;
          setValue(saved.current);
          onError(error);
        }
        return false;
      }
    });
    return queue.current;
  };
  return { value, update };
}
