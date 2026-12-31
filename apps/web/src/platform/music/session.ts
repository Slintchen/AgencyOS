import { onSessionChange } from "../../api";
import { createMusicDesk, emptyDesk, type DeskView } from "./desk";
import { createMusicFeed, type MusicChannel } from "./feed";
import { createMusicPlayer, initialPlayerView, type PlayerView } from "./player";
import { musicApi, type MusicApi, type MusicSummary } from "./protocol";

export type MusicSeat = {
  module: string;
  tableId: string;
  userId: string;
  host: boolean;
  active: boolean;
  library?: boolean;
  channel: MusicChannel;
};
export type MusicView = {
  summary?: MusicSummary;
  player: PlayerView;
  desk: DeskView;
  joining: boolean;
  verifying: boolean;
  online: boolean;
  problem: string;
  revoked: boolean;
};
export const initialMusic: MusicView = {
  player: initialPlayerView,
  desk: emptyDesk,
  joining: false,
  verifying: false,
  online: true,
  problem: "",
  revoked: false,
};
type Options = MusicSeat & {
  changed: (view: MusicView) => void;
  online: boolean;
  api?: MusicApi;
  media?: Pick<Parameters<typeof createMusicPlayer>[0], "audio" | "channel" | "random">;
};

/** One mount owns exactly one seat. A membership, role, table or account change ends the mount. */
export function startMusicSession(options: Options) {
  const { tableId, module, userId, host, active, channel, online } = options;
  const api = options.api ?? musicApi(tableId, module);
  let view = { ...initialMusic, online, verifying: !online };
  let closed = false;
  // A room may withdraw the capability synchronously, before its subscription returns.
  let feed: ReturnType<typeof createMusicFeed> | undefined;
  function show(patch: Partial<MusicView>) {
    if (closed) return;
    view = { ...view, ...patch };
    feed?.engage(view.player.joined || view.desk.expanded);
    options.changed(view);
  }
  const check = () => feed?.check(true) ?? Promise.resolve(false);
  const desk =
    host && active
      ? createMusicDesk({
          api,
          library: options.library,
          changed: (desk) => show({ desk }),
          check: () => feed?.check() ?? Promise.resolve(false),
          receipt: (v) => feed?.receipt(v),
          revoked,
        })
      : undefined;
  const player = active
    ? createMusicPlayer({
        ...options.media,
        userId,
        tableId,
        module,
        source: api.source,
        changed: (player) => show({ player }),
        recheck: () => void check(),
        revoked,
      })
    : undefined;
  const off = onSessionChange(revoked);
  function dispose() {
    if (closed) return;
    closed = true;
    off();
    feed?.dispose();
    feed = undefined;
    player?.dispose();
    desk?.dispose();
  }
  function revoked() {
    if (closed) return;
    dispose();
    options.changed({ ...initialMusic, revoked: true });
  }
  show({});
  player?.online(online);
  feed = createMusicFeed({
    tableId,
    module,
    active,
    online,
    channel,
    read: api.summary,
    revoked,
    problem: (problem) => show({ problem }),
    apply(summary, verified) {
      if (view.verifying && !verified) return;
      player?.online(true);
      show({ summary, verifying: false });
      desk?.update(summary);
      player?.update(summary);
    },
  });

  return {
    desk,
    player,
    dispose,
    check,
    async join() {
      if (
        closed ||
        !player ||
        !view.online ||
        view.verifying ||
        view.joining ||
        view.player.joined ||
        view.player.companion
      )
        return;
      show({ joining: true });
      if ((await check()) && !closed && view.online && !view.verifying && view.summary?.currentId)
        player.join();
      show({ joining: false });
    },
    network(value: boolean) {
      if (closed || view.online === value) return;
      if (!value) player?.online(false);
      show({ online: value, verifying: true });
      feed?.online(value);
    },
    foreground() {
      if (closed || !active || !view.online) return;
      show({ verifying: true });
      player?.online(false);
      void check();
    },
  };
}
