import { useEffect } from "react";
// The full mission event is private to its field room. Refresh the directory without
// subscribing to any other company's events.
export function useMissionUpdates(reload: () => Promise<void>) {
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void reload();
    };
    const timer = window.setInterval(refresh, 10000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [reload]);
}
