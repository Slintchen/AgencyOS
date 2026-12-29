import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { isCurrentSession } from "../api";
import { ModuleCardSurface } from "./ModuleCardSurface";
import { usePlatform } from "./PlatformProvider";
import { recentRoomKey, resolveRecentRoom, type ResumeTarget } from "./recent-room";
import { readRecentRoom } from "./useRememberRoom";

type ResumeProps = {
  userId: string;
  sessionGen: number;
  refreshVersion: number;
};

export function useResumeTarget({ userId, sessionGen, refreshVersion }: ResumeProps) {
  const [target, setTarget] = useState<ResumeTarget | null>(null);

  useEffect(() => {
    let request: AbortController | undefined;
    const refresh = (clear = false) => {
      request?.abort();
      if (clear) setTarget(null);
      const room = readRecentRoom(userId);
      if (!room) {
        setTarget(null);
        return;
      }
      const { signal } = (request = new AbortController());
      const current = () => !signal.aborted && isCurrentSession(sessionGen);
      void resolveRecentRoom(room, userId, signal).then(
        (next) => {
          if (current()) setTarget(next);
        },
        () => {
          if (current()) setTarget(null);
        },
      );
    };
    const revalidateVisible = () => {
      if (!document.hidden) refresh();
    };
    const storageChanged = (event: StorageEvent) => {
      if (event.key === null || event.key === recentRoomKey(userId)) refresh(true);
    };

    refresh(true);
    window.addEventListener("focus", revalidateVisible);
    document.addEventListener("visibilitychange", revalidateVisible);
    window.addEventListener("storage", storageChanged);
    const interval = window.setInterval(revalidateVisible, 15_000);
    return () => {
      request?.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", revalidateVisible);
      document.removeEventListener("visibilitychange", revalidateVisible);
      window.removeEventListener("storage", storageChanged);
    };
  }, [refreshVersion, sessionGen, userId]);

  return isCurrentSession(sessionGen) ? target : null;
}

export function ContinueRoom(props: ResumeProps) {
  const { moduleById } = usePlatform();
  const target = useResumeTarget(props);
  if (!target) return null;
  const module = moduleById(target.moduleId);
  return (
    <ModuleCardSurface
      className="module-directory-resume"
      name="继续上次跑团"
      appearance={module?.state === "running" ? module.card : undefined}
    >
      <div className="module-card-heading">
        <div className="p-card-head">
          <h2>继续上次跑团</h2>
        </div>
        {module?.name && (
          <div className="p-chips">
            <span className="p-chip resume-module-name" title={module.name}>
              {module.name}
            </span>
          </div>
        )}
      </div>
      <p className="module-card-description">{target.title}</p>
      <div className="module-card-footer">
        <div className="p-actions">
          <Link
            className="p-btn primary small"
            to={target.to}
            aria-label={`继续跑团：${target.title}`}
          >
            返回此桌 <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </ModuleCardSurface>
  );
}
