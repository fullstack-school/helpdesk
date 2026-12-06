import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { session } from "./session";

// Load something on mount and whenever `deps` change; `reload` runs it again.
export function useLoad<R>(load: () => Promise<R>, deps: unknown[]) {
  const [data, setData] = useState<R | undefined>();
  const [error, setError] = useState<string>("");
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setError("");
    load().then(
      (d) => live && setData(d),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  return { data, error, reload };
}

export function useSession() {
  return useSyncExternalStore(session.subscribe, () => localStorage.getItem("helpdesk.session"), () => null) ? session.get() : null;
}

export function relative(ms: number | null | undefined) {
  if (!ms) return "";
  const diff = ms - Date.now();
  const abs = Math.abs(diff);
  if (abs < 60_000) return "just now";
  const unit = abs < 3_600_000 ? [60_000, "m"] : abs < 86_400_000 ? [3_600_000, "h"] : [86_400_000, "d"];
  const n = Math.max(1, Math.round(abs / (unit[0] as number)));
  return diff < 0 ? `${n}${unit[1]} ago` : `in ${n}${unit[1]}`;
}
