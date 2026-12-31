import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAuth } from "../../Auth";
import { isCurrentSession } from "../../api";
import { usePlatform } from "../../platform/PlatformProvider";
import Board, { type Tool } from "../../platform/tactical-map/Board";
import { transferDestination } from "../../platform/tactical-map/install/follow";
import { useGame, type LiveScene } from "../../platform/tactical-map/live";
import { pawnPosition, single, type Scene } from "../../platform/tactical-map/model";
import { encounterGrid } from "../../platform/tactical-map/pieces/placement";
import { tacticalPresentation, type TacticalTable } from "../../platform/tactical-map/presentation";
import { sample } from "../../platform/tactical-map/sheets";
import "../../platform/tactical-map/preview.css";
import "./mapScreen.css";

type Props = { table: TacticalTable; me: string; locked: boolean };
const sheets = [sample];
const stamp = single(1);

export default function MapScreen({ table, me, locked = true }: Props) {
  const { user, sessionGen } = useAuth();
  if (user?.id !== me || !isCurrentSession(sessionGen))
    return <p className="companion-empty">请重新进入团桌。</p>;
  // A new seat must not inherit the previous projection or its snapshot version.
  return (
    <LiveMap
      key={JSON.stringify([table.id, me, sessionGen, table.access.host])}
      table={table}
      locked={locked}
      sessionGen={sessionGen}
    />
  );
}

function LiveMap({ table, locked, sessionGen }: Omit<Props, "me"> & { sessionGen: number }) {
  const { moduleById } = usePlatform();
  const { view, read, send, busy, restoring, error, setError } = useGame(table.id, true);
  const [sceneId, go] = useState("");
  const [selected, select] = useState("");
  const [tool, setTool] = useState<Tool>("move");
  const previous = useRef<LiveScene | undefined>(undefined);
  const { host } = table.access;
  const { name, pixel } = tacticalPresentation(table.module);
  const ended = table.status === "ended";
  const paused = !host && !!view?.movementLocked;
  const readOnly = locked || ended || paused;
  const scenes = view?.settings.enabled ? view.scenes : undefined;
  const followed = selected && scenes?.find((s) => s.pawns.some((p) => p.id === selected));
  const scene = followed || scenes?.find((s) => s.id === sceneId) || scenes?.[0];

  useEffect(() => {
    void read();
  }, [read, table.status, table.version]);

  useLayoutEffect(() => {
    // Keep the camera, but never re-arm a previously selected piece after unlocking.
    if (readOnly || !followed) select("");
    if (readOnly) setTool("move");
  }, [readOnly, followed]);

  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = scene;
    if (!scene || !scenes) return;
    const transfer =
      last?.id === scene.id && table.status === "active" && !followed && view?.movementLocked
        ? transferDestination(last, scenes, host)
        : undefined;
    go(transfer ?? scene.id);
  }, [scene, scenes, table.status, followed, view?.movementLocked, host]);

  function move(next: Scene) {
    if (readOnly || busy || !scene || !view || !isCurrentSession(sessionGen)) return;
    const pawn = next.pawns.find((p, index) => p !== scene.pawns[index]);
    if (!pawn) return;
    const { x, y } = pawnPosition(pawn, view.settings.free);
    void send({ op: "move", id: pawn.id, scene: scene.id, x, y });
  }

  return (
    <section
      className="tm companion-map"
      aria-label={name}
      data-locked={readOnly}
      data-round={view?.round}
      data-version={view?.version}
      data-scene={scene?.id}
    >
      {view && scene && scenes ? (
        <Board
          key={scene.id}
          map={scene}
          pixelTheme={pixel ? "dark" : undefined}
          dndGrid={encounterGrid(table, moduleById(table.module))}
          mode={host ? "host" : "player"}
          layer="pawns"
          sheets={sheets}
          stamp={stamp}
          free={view.settings.free}
          restoring={restoring}
          readOnly={readOnly}
          lockMovement={readOnly || busy}
          tool={readOnly ? "pan" : tool}
          setTool={setTool}
          selected={readOnly ? "" : selected}
          select={select}
          commit={move}
          pick={() => {}}
          eventToolbar={
            <div className="companion-map-scene">
              {scenes.length > 1 ? (
                <select
                  aria-label="查看场景"
                  value={scene.id}
                  onChange={(event) => {
                    select("");
                    go(event.target.value);
                  }}
                >
                  {scenes.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              ) : (
                <strong>{scene.name}</strong>
              )}
              {view.settings.turn !== "free" && <span>第 {view.round} 回合</span>}
              {ended ? <span>已结团</span> : paused ? <span>演出中</span> : null}
            </div>
          }
        />
      ) : !error ? (
        <p role="status">
          {!view
            ? `正在同步${name}…`
            : !view.settings.enabled
              ? `本桌尚未启用${name}`
              : "等待主持发布地图或部署棋子"}
        </p>
      ) : null}
      {error && (
        <div className="companion-map-error" role="alert">
          {error}
          <button
            type="button"
            onClick={() => {
              setError("");
              void read();
            }}
          >
            重新同步
          </button>
        </div>
      )}
    </section>
  );
}
