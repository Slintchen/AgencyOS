import { SERVER_ORIGIN } from "./api";
import { useEffect } from "react";
import { io } from "socket.io-client";
import { getToken } from "./api";

// The task board must react when a GM publishes/starts a task or an agent joins.
export function useMissionUpdates(reload: () => Promise<void>) {
  useEffect(() => {
    const token = getToken();
    if (!token) return;
    const socket = io(SERVER_ORIGIN, { auth: { token } });
    const refresh = () => {
      void reload();
    };
    socket.on("mission:updated", refresh);
    socket.on("connect", refresh);
    return () => {
      socket.disconnect();
    };
  }, [reload]);
}
