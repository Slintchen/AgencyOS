import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BookOpen, FileUp, RefreshCw, Users } from "lucide-react";
import {
  api,
  ApiError,
  isCurrentSession,
  onSessionChange,
  put,
  sessionGeneration,
} from "../../../api";
import type { View } from "../live";
import { Dialog } from "../MapDialogs";
import type { TacticalTable } from "../presentation";
import { parseMap } from "../projectFile";
import { isTacticalSetup, jailSetup, setupFromMap, setupIssues } from "../setup";
import {
  chapterMaps,
  installRequest,
  playerCards,
  requiresTurns,
  reviewVersions,
  type Candidate,
} from "./plan";
import "./install.css";

type Props = {
  table: TacticalTable;
  view: View;
  studio: boolean;
  close: () => void;
  settings: () => void;
  receive: (next: View, baseline: boolean) => void;
  installed: (version: number) => void;
};
type Chapter = ReturnType<typeof chapterMaps>;
type Source = "file" | "jail" | "chapter";
const message = (error: unknown) => (error instanceof Error ? error.message : "请稍后重试。");
const audience = {
  host: "仅主持",
  table: "全桌",
  witnesses: "目击者",
  scene: "场景内",
  faction: "指定阵营",
};

export function InstallDialog({ table, view, studio, close, installed, settings, receive }: Props) {
  const path = `/tables/${encodeURIComponent(table.id)}`;
  const [session] = useState(sessionGeneration);
  const mounted = useRef(false);
  const feedback = useRef<HTMLParagraphElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<Source>();
  const [chapter, setChapter] = useState<Chapter>();
  const [candidate, setCandidate] = useState<Candidate>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [base, setBase] = useState<ReturnType<typeof reviewVersions>>();
  const [failed, setFailed] = useState("");
  const [picks, setPicks] = useState(new Map<string, string>());
  const [confirmed, confirm] = useState(false);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => onSessionChange(close), [close]);

  // Pin both revisions for the whole review. Polls may invalidate it, never silently rebase a PUT.
  useEffect(() => {
    const controller = new AbortController();
    const init = { cache: "no-store", signal: controller.signal } as const;
    async function load() {
      try {
        const [map, events] = await Promise.all([
          api<View>(`${path}/tactical`, init),
          api<unknown>(`${path}/tactical-events`, init),
        ]);
        if (controller.signal.aborted || !mounted.current || !isCurrentSession(session)) return;
        const versions = reviewVersions(map, events);
        receive(map, true);
        setBase(versions);
      } catch (e) {
        if (!controller.signal.aborted && isCurrentSession(session)) setFailed(message(e));
      }
    }
    void load();
    return () => controller.abort();
  }, [path, refresh, receive, session]);

  function reset() {
    setCandidate(undefined);
    setPicks(new Map());
    confirm(false);
    setError("");
  }

  function reload() {
    setFailed("");
    setBase(undefined);
    setRefresh((n) => n + 1);
    setPicks(new Map());
    confirm(false);
    setError("");
    if (source === "chapter") void choose("chapter");
  }

  async function choose(next: Source, local?: File) {
    reset();
    setSource(next);
    setChapter(undefined);
    try {
      if (next === "file" && local) {
        setBusy("正在本机检查地图工程…");
        setCandidate({ name: local.name, setup: await setupFromMap(await parseMap(local)) });
      } else if (next === "jail") {
        setCandidate({ name: "双人牢房 · 铁门后的脚步", setup: jailSetup() });
      } else if (next === "chapter" && studio) {
        setBusy("正在读取本桌的发布版本…");
        const progress = await api<unknown>(`${path}/scenario`, { cache: "no-store" });
        if (!mounted.current || !isCurrentSession(session)) return;
        setChapter(chapterMaps(progress));
      }
    } catch (e) {
      setError(
        next === "chapter" && e instanceof ApiError && e.status === 404
          ? "本桌未绑定可用的剧本发布版本。请选择地图文件或内置示例。"
          : message(e),
      );
    } finally {
      setBusy("");
    }
  }

  const setup = candidate?.setup;
  // setupFromMap already validated the (potentially large) local file.
  const issues = useMemo(
    () => (setup && source !== "file" ? setupIssues(setup) : []),
    [setup, source],
  );
  const needsTurns = useMemo(() => setup && requiresTurns(setup), [setup]);
  const cards = playerCards(table.players, view.cards);
  const taken = new Set(picks.values());
  // A seat or card may change without advancing the tactical revision.
  const selectedRoster = JSON.stringify(cards.filter((card) => taken.has(card.id)));
  useLayoutEffect(() => confirm(false), [selectedRoster]);
  const stale = base && view.version !== base.version;
  useEffect(() => {
    if (failed || stale) feedback.current?.scrollIntoView({ block: "nearest" });
  }, [stale, failed]);
  const rule =
    needsTurns &&
    (view.policy.exhaust !== true
      ? "本模块未授权事件清空移动额度，不能发布此工程。"
      : view.settings.turn === "free"
        ? "自由行动没有移动额度。请先将行动方式改为统一回合或行动顺序。"
        : "");
  const request =
    candidate && base && !stale && !rule && !issues.length && !failed
      ? installRequest(candidate, base.version, base.revision, cards, picks)
      : undefined;

  async function publish() {
    if (
      !request ||
      !confirmed ||
      busy ||
      !table.access.host ||
      table.status !== "recruiting" ||
      !isCurrentSession(session)
    )
      return;
    setBusy("正在发布地图与事件…");
    try {
      const next = await put<View>(`${path}/tactical-setup`, request);
      if (!mounted.current || !isCurrentSession(session)) return;
      receive(next, true);
      installed(next.version);
    } catch (e) {
      // Lost responses are ambiguous. Require a fresh look at the table before another write.
      if (!mounted.current || !isCurrentSession(session)) return;
      confirm(false);
      setFailed(
        e instanceof ApiError && e.status ? message(e) : "未收到发布结果，操作可能已经成功。",
      );
      setBusy("");
    }
  }

  return (
    <Dialog title="发布地图与事件" close={close} busy={!!busy}>
      <div className="tw-install">
        <div className="tm-row">
          <strong>{table.title} · 招募中</strong>
          <button onClick={reload} disabled={!!busy}>
            <RefreshCw />
            刷新桌况
          </button>
        </div>
        {failed || stale ? (
          <p role="alert" ref={feedback}>
            {failed || "地图或行动设置已变更。"} 请刷新桌况后重新确认。
          </p>
        ) : !base ? (
          <p role="status">正在读取地图与事件版本…</p>
        ) : (
          <p>
            本桌已有 {view.scenes.length} 个场景、{base.count} 个事件。预览不会更改本桌。
          </p>
        )}
        <fieldset disabled={!!busy}>
          <legend>选择来源</legend>
          <div className="tw-install-sources">
            <button aria-pressed={source === "file"} onClick={() => file.current?.click()}>
              <FileUp />
              地图文件
            </button>
            <input
              type="file"
              accept=".json,application/json"
              hidden
              ref={file}
              onChange={(e) => {
                const local = e.target.files?.[0];
                e.target.value = "";
                if (local) void choose("file", local);
              }}
            />
            <button aria-pressed={source === "jail"} onClick={() => void choose("jail")}>
              <Users />
              双人牢房
            </button>
            {studio && (
              <button aria-pressed={source === "chapter"} onClick={() => void choose("chapter")}>
                <BookOpen />
                当前章节
              </button>
            )}
          </div>
          {!source && <p>选择地图编辑器导出的工程文件，或试用内置的双人牢房示例。</p>}
          {chapter && (
            <label>
              {chapter.title} · 本桌绑定的发布版本
              {chapter.maps.length ? (
                <select
                  value={candidate?.resourceId ?? ""}
                  onChange={(e) => {
                    reset();
                    const map = chapter.maps.find((m) => m.id === e.target.value);
                    if (!map) return;
                    if (!isTacticalSetup(map.setup)) return setError("此地图快照无效，不能发布。");
                    setCandidate({ name: map.name, setup: map.setup, resourceId: map.id });
                  }}
                >
                  <option value="">请选择本章地图</option>
                  {chapter.maps.map((map) => (
                    <option key={map.id} value={map.id}>
                      {map.name}
                    </option>
                  ))}
                </select>
              ) : (
                <p>本章未绑定可发布的地图快照。文字说明和本机草稿不能直接载入。</p>
              )}
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          <small>
            请求及编译结果各限 12 MiB，事件与变量合计 1.5 MiB。
            {studio && "工作室私有快照限 8 MiB。"}
          </small>
        </fieldset>
        {candidate && setup && (
          <>
            <div className="tw-install-section">
              <strong>{candidate.name}</strong>
              <p>
                {setup.scenes.length} 个场景 · {setup.events.length} 个事件 ·{" "}
                {setup.variables.length} 个变量
              </p>
              {source === "jail" && (
                <p>
                  开团后先开始回合，再手动触发「押入牢房」。两人落地后倒地并耗尽本回合移动额度，只有目击者和主持能看到「铁门后的脚步」。
                </p>
              )}
              <details>
                <summary>核对场景和事件 · 仅主持可见</summary>
                <p>场景：{setup.scenes.map((s) => s.name).join("、")}</p>
                {setup.events.map((event) => (
                  <p key={event.id}>
                    {event.title} ·{" "}
                    {event.triggers.some((t) => t.type === "manual") ? "可手动触发" : "自动触发"} ·{" "}
                    {audience[event.audience.kind]}
                    {event.lockMovement && " · 锁定玩家移动"}
                  </p>
                ))}
              </details>
              {issues.length > 0 && <p role="alert">{issues.join("；")}</p>}
              {rule && <p role="alert">{rule}</p>}
              {rule && view.policy.exhaust && <button onClick={settings}>前往设置行动方式</button>}
            </div>
            {!issues.length && !rule && (
              <fieldset disabled={!!busy}>
                <legend>分配角色位 · {setup.slots.length}</legend>
                {setup.slots.length ? (
                  <p>每个角色位选一张不同的本桌玩家卡。外观和行动规则以桌内设置与角色卡为准。</p>
                ) : (
                  <p>没有预设角色位，发布后请自行部署玩家棋子。</p>
                )}
                {cards.length < setup.slots.length && (
                  <p role="alert">仅有 {cards.length} 张可用卡。请等玩家携卡加入，再刷新桌况。</p>
                )}
                {setup.slots.map(({ id, name, scene, x, y }) => (
                  <label key={id}>
                    {name} · {setup.scenes.find((s) => s.id === scene)?.name}（{x}, {y}）
                    <select
                      value={picks.get(id) ?? ""}
                      onChange={(e) => {
                        setPicks(new Map(picks).set(id, e.target.value));
                        confirm(false);
                      }}
                    >
                      <option value="">请选择玩家角色卡</option>
                      {cards.map((card) => (
                        <option
                          key={card.id}
                          value={card.id}
                          disabled={picks.get(id) !== card.id && taken.has(card.id)}
                        >
                          {card.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                <div className="tw-install-section">
                  <strong>发布后无法撤销</strong>
                  <p>
                    {candidate.resourceId
                      ? "使用绑定发布版里的快照，不会同步本机修改。"
                      : "确认后将上传场景、图块素材、NPC、事件和变量，含主持备注。"}
                  </p>
                  <p>
                    将启用沙盘，替换地图、部署、标注、探索进度、事件与变量，重置回合。不写回角色卡或试跑进度。
                  </p>
                  {setup.events.length > 0 && (
                    <p>
                      每个事件每桌只触发一次；进入区域只检查落点，不检查途经格。对白仅发给授权对象，地图变化按本桌视野规则可见。
                    </p>
                  )}
                  <label className="tw-check">
                    <input
                      type="checkbox"
                      checked={confirmed && !!request}
                      disabled={!request}
                      onChange={(e) => confirm(e.target.checked)}
                    />
                    我已核对来源与角色位，确认替换本桌内容
                  </label>
                  <button
                    className="tm-primary"
                    disabled={!confirmed || !request}
                    onClick={publish}
                  >
                    确认发布地图与事件
                  </button>
                </div>
              </fieldset>
            )}
          </>
        )}
        {busy && <p role="status">{busy}</p>}
      </div>
    </Dialog>
  );
}
