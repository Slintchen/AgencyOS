import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { clearDraft, useDraftScope, useDraftState } from "../drafts";
import { CocDraftNotice, CocModal, CocError, useCoc } from "./shared";
import { usePlayOperation } from "./PlayControls";
import { useTableRefresh } from "./tableEvents";
import { ChannelTarget } from "../platform/scene-chat/ChannelPicker";
import { ChannelLabel } from "../platform/scene-chat/ChannelLabel";
import type { Channels } from "../platform/scene-chat/useChannels";
import { KeeperConsole, modeNames, conditions } from "./KeeperConsole";
import { CounterManeuver, FirearmActions, Maneuver } from "./CombatAdvancedActions";
import { AmmoFields } from "./CombatAdvancedSetup";
import { CombatIntent, VolleyRuling } from "./CombatAdvancedVolley";
import {
  deploymentAmmo,
  initialAmmo,
  type Ammo,
  type FireMode,
  type Intent,
  type Tactic,
} from "./combatAdvanced";
export type Weapon = {
  slot: number;
  name: string;
  firearm: boolean;
  manualOnly?: boolean;
  manualReason?: string;
  skill: number;
  damage: string;
  capacity: number;
  capacities?: number[];
  segments?: string[];
  rate?: string;
  ranges?: string;
  volleyOnly?: boolean;
  projectile?: boolean;
  malfunction?: number;
  rounds: number;
  reserve: number;
  jammed?: boolean;
};
function ManualWeapons({ weapons }: { weapons?: Weapon[] }) {
  return weapons
    ?.filter((w) => w.manualOnly || w.projectile)
    .map((w) => (
      <p key={w.slot} className="abyss-muted">
        第 {w.slot + 1} 槽「{w.name}」仅限 KP 手动裁定：{w.manualReason ?? "特殊攻击"}
        {w.projectile && ` · 请用原始公式 ${w.damage} 辅助掷骰。`}
      </p>
    ));
}
export type Actor = {
  key: string;
  id: string;
  kind: "investigator" | "npc";
  ownerId: string;
  name: string;
  side: string;
  dex: number;
  initiative: number;
  hp: number;
  hpMax: number;
  armor: number;
  build?: number;
  attacks: number;
  dodge?: number;
  aid?: number;
  medicine?: number;
  wound?: number;
  aidWound?: number;
  major: boolean;
  condition: keyof typeof conditions;
  weapons?: Weapon[];
  weapon: number;
  skipAttack: boolean;
  eligible?: boolean;
  reason?: string;
};
export type Combat = {
  combatId: string;
  version: number;
  status: string;
  mode: keyof typeof modeNames;
  round: number;
  index: number;
  order: string[];
  actors: Actor[];
  autoPaused: boolean;
  /** The scene it is fought in; players elsewhere do not hear of it. */
  scene?: { id: string; name: string };
  opening?: {
    attacker: string;
  };
  pending: null | {
    phase: "response" | "luck";
    defense?: "dodge" | "fight_back" | "dive" | "none" | "maneuver";
    weapon?: number;
    intent?: Intent;
    reason?: string;
    segment?: number;
    tactics?: Tactic[];
    fireMode?: FireMode;
    shots?: number;
    groupSize?: number;
    progressive?: boolean;
    fired?: number;
    groupIndex?: number;
    firearm?: boolean;
    attacker: string;
    target: string;
    confirmed: string[];
    attackMessageId?: string;
    defenseMessageId?: string;
    attackRoll?: {
      value: number;
      target: number;
      level: string;
      malfunction?: boolean;
    };
    defenseRoll?: {
      value: number;
      target: number;
      level: string;
    };
  };
};
export function CombatPanel({
  mobile = false,
  deployRequest,
  autoCombat,
  advanced = false,
  consoleEnabled = false,
  treatment,
  scenarioId,
  keeper,
  userId,
  active,
  changed,
  channels,
  onLuckAvailable,
}: {
  mobile?: boolean;
  autoCombat: boolean;
  advanced?: boolean;
  consoleEnabled?: boolean;
  treatment?: boolean;
  scenarioId: string;
  keeper: boolean;
  userId: string;
  active: boolean;
  changed: () => void;
  channels: Channels;
  onLuckAvailable?: (ids: string[]) => void;
  deployRequest?: string;
}) {
  const { data, refresh } = useCoc<{
    combat: Combat | null;
  }>(`/scenarios/${scenarioId}/combat`);
  const s = data?.combat;
  const actionStart = useRef<HTMLDivElement>(null);
  function showAction() {
    actionStart.current?.focus({ preventScroll: true });
    actionStart.current?.scrollIntoView({ block: "start" });
  }
  const [setup, setSetup] = useState(false),
    [target, setTarget] = useState(""),
    [weapon, setWeapon] = useState(0),
    [range, setRange] = useState("base"),
    [reason, setReason] = useState(""),
    [bonus, setBonus] = useState(0);
  const op = usePlayOperation(() => {
    void refresh();
    changed();
  });
  useEffect(() => {
    const p = s?.pending;
    const ids: string[] = [];
    if (p?.phase === "luck" && s?.status === "active")
      for (const [key, id] of [
        [p.attacker, p.attackMessageId],
        [p.target, p.defenseMessageId],
      ])
        if (
          id &&
          key &&
          !(key === p.target && p.defense === "dive" && p.attackRoll) &&
          !p.confirmed.includes(key) &&
          s.actors.some((a) => a.key === key && a.kind === "investigator" && a.ownerId === userId)
        )
          ids.push(id);
    onLuckAvailable?.(ids);
  }, [s, userId, onLuckAvailable]);
  useTableRefresh(scenarioId, ["combat"], () => void refresh(), 4500);
  useEffect(() => {
    if (deployRequest && keeper && active) setSetup(true);
  }, [deployRequest, keeper, active]);
  // A fight of one scene comes and goes with the scenes this player is in.
  const places = channels.channels.scenes.map((s) => s.id).join();
  useEffect(() => void refresh(), [places, refresh]);
  const current = s?.actors.find((a) => a.key === s.order[s.index]),
    patient = target ? s?.actors.find((a) => a.key === target) : current,
    injured = patient && patient.condition !== "dead" && patient.hp < patient.hpMax,
    attempted = patient?.wound !== undefined && patient.wound === patient.aidWound,
    attacker = s?.actors.find((a) => a.key === s.pending?.attacker),
    defender = s?.actors.find((a) => a.key === s.pending?.target),
    awaitingCover = s?.pending?.defense === "dive" && !s.pending.attackRoll,
    controller = s?.pending?.phase === "response" || awaitingCover ? defender : current,
    selectedWeapon = controller?.weapons?.find(
      (w) => w.slot === weapon && !w.manualOnly && !w.projectile,
    ),
    incomingShot = s?.pending?.firearm,
    counters = defender?.weapons?.filter((w) => !w.firearm && !w.manualOnly && !w.projectile) ?? [],
    counter = counters.find((w) => w.slot === weapon) ?? counters[0];
  useEffect(() => {
    setWeapon(controller?.weapon ?? 0);
    setRange("base");
    setTarget("");
  }, [s?.combatId, controller?.key, controller?.weapon]);
  async function command(action: string, extra: Record<string, unknown> = {}) {
    if (!s) return;
    await op.run(`/coc7/scenarios/${scenarioId}/combat/commands`, {
      operationId: crypto.randomUUID(),
      combatId: s.combatId,
      version: s.version,
      action,
      ...extra,
    });
  }
  const controls = keeper || (controller?.ownerId === userId && controller.kind === "investigator");
  return (
    <section className="abyss-panel abyss-combat-panel">
      <small>COMBAT CONTROL</small>
      <h3>战斗轮</h3>
      {op.notice}
      {!s || s.status === "ended" ? (
        <>
          <p className="abyss-muted">{s ? "上次战斗已结束。" : "尚未进入战斗。"}</p>
          {keeper && active && <button onClick={() => setSetup(true)}>进入战斗模式</button>}
        </>
      ) : (
        <>
          <p>
            <ChannelLabel of={s} /> <b>第 {s.round} 轮</b> · {s.opening ? "突袭阶段" : "敏捷顺序"} ·{" "}
            {modeNames[s.mode]}
          </p>
          {s.autoPaused && <p className="abyss-muted">NPC 自律已暂停，等待 KP 裁定。</p>}
          {mobile && active && (
            <div className="coc30-turn">
              <strong>
                {s.pending
                  ? `${attacker?.name ?? "攻击方"} → ${defender?.name ?? "防守方"}`
                  : `行动 · ${current?.name ?? "待定"}`}
              </strong>
              {s.mode !== "narrative" && (
                <button type="button" onClick={showAction}>
                  {!s.pending
                    ? "定位行动"
                    : s.pending.phase === "response"
                      ? "查看应对"
                      : "查看结算"}
                </button>
              )}
            </div>
          )}
          {keeper && (
            <KeeperConsole
              key={s.combatId}
              mobile={mobile && active}
              combat={s}
              autoCombat={autoCombat}
              enabled={consoleEnabled}
              busy={op.busy}
              command={command}
            />
          )}
          <ol className="abyss-combat-order">
            {s.order.map((k) => {
              const a = s.actors.find((a) => a.key === k)!;
              return (
                <li key={k} className={k === current?.key ? "current" : ""}>
                  <b>{a.name}</b> · {a.side} · DEX序 {a.initiative}{" "}
                  <span>
                    HP {a.hp}/{a.hpMax} {a.major ? "重伤 " : ""}
                    {a.condition !== "normal" ? conditions[a.condition] : ""}
                    {a.skipAttack ? " · 放弃下一次攻击" : ""}
                  </span>
                  {mobile &&
                    active &&
                    controls &&
                    !s.pending &&
                    s.mode !== "narrative" &&
                    a.key !== current?.key && (
                      <button
                        className="coc30-target"
                        type="button"
                        disabled={op.busy}
                        aria-label={`选择目标：${a.name} · ${a.side}`}
                        aria-pressed={target === a.key}
                        onClick={() => {
                          setTarget(a.key);
                          showAction();
                        }}
                      >
                        {target === a.key ? "已选目标" : "选为目标"}
                      </button>
                    )}
                </li>
              );
            })}
          </ol>
          {s.actors
            .filter((a) => !s.order.includes(a.key))
            .map((a) => (
              <p key={a.key}>
                {a.name} · {a.side} · HP {a.hp}/{a.hpMax}
              </p>
            ))}
          {mobile && active && s.mode !== "narrative" && (
            <div ref={actionStart} className="coc30-action" tabIndex={-1}>
              第 {s.round} 轮 · {s.pending ? "待处理" : "行动区"}
            </div>
          )}
          {s.mode === "narrative" ? (
            <p>
              当前行动：<b>{current?.name}</b>。请在聊天中描述行动或自行掷骰，由 KP
              裁定结果并推进。系统不会自动扣血或结束战斗。
            </p>
          ) : s.pending ? (
            <>
              <p>
                <b>{attacker?.name}</b> → <b>{defender?.name}</b>
              </p>
              {advanced && <CombatIntent pending={s.pending} />}
              {s.pending.phase === "response" ? (
                <>
                  <p>等待防守方选择，KP 可代操作。</p>
                  {controls && (
                    <div className="abyss-form">
                      {incomingShot !== true && (
                        <label>
                          反击武器
                          <select
                            disabled={!counter}
                            value={counter?.slot ?? ""}
                            onChange={(e) => setWeapon(Number(e.target.value))}
                          >
                            {!counter && <option value="">没有可用的近战武器</option>}
                            {counters.map((w) => (
                              <option key={w.slot} value={w.slot}>
                                {w.name} {w.skill}%
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <div className="abyss-actions">
                        {(incomingShot === true
                          ? ["dive", "none"]
                          : incomingShot === false
                            ? ["dodge", "fight_back", "none"]
                            : ["dodge", "fight_back", "dive", "none"]
                        ).map((d) => (
                          <button
                            disabled={op.busy || (d === "fight_back" && !counter)}
                            key={d}
                            onClick={() =>
                              void command("respond", {
                                defense: d,
                                ...(d === "fight_back" && { weapon: counter?.slot }),
                              })
                            }
                          >
                            {
                              {
                                dodge: "近战闪避",
                                fight_back: "近战反击",
                                dive: "枪击找掩体",
                                none: "不应对",
                              }[d]
                            }
                          </button>
                        ))}
                      </div>
                      {advanced && incomingShot === false && counter && defender && (
                        <CounterManeuver
                          actor={defender}
                          target={attacker}
                          weapon={counter}
                          busy={op.busy}
                          command={command}
                          keeper={keeper}
                        />
                      )}
                      {incomingShot !== false && (
                        <small>枪击不能近战反击；找掩体会放弃下一次攻击。</small>
                      )}
                    </div>
                  )}
                </>
              ) : awaitingCover ? (
                <>
                  <p>
                    找掩体 {s.pending.defenseRoll?.value}/{s.pending.defenseRoll?.target} ·{" "}
                    {s.pending.defenseRoll?.level}
                  </p>
                  <p className="abyss-muted">
                    射手尚未掷骰。防守方可以先在聊天骰卡上燃运，确认后若找掩体成功，射手加一枚惩罚骰。
                  </p>
                  {controls && (
                    <button disabled={op.busy} onClick={() => void command("confirm")}>
                      {keeper ? "代防守方确认掩体，掷攻击骰" : "确认掩体结果，不再燃运"}
                    </button>
                  )}
                </>
              ) : (
                <>
                  <p>
                    攻击 {s.pending.attackRoll?.value}/{s.pending.attackRoll?.target} ·{" "}
                    {s.pending.attackRoll?.level}
                    {s.pending.attackRoll?.malfunction ? " · 火器故障" : ""}
                  </p>
                  {s.pending.defenseRoll && (
                    <p>
                      应对 {s.pending.defenseRoll.value}/{s.pending.defenseRoll.target} ·{" "}
                      {s.pending.defenseRoll.level}
                    </p>
                  )}
                  {s.pending.fireMode ? (
                    <VolleyRuling
                      key={`${s.combatId}:${s.pending.attackMessageId}:${s.pending.groupIndex}:${s.pending.attackRoll?.value}`}
                      pending={s.pending}
                      attacker={attacker}
                      defender={defender}
                      keeper={keeper && advanced}
                      command={command}
                      busy={op.busy}
                    />
                  ) : (
                    <>
                      <p className="abyss-muted">
                        {s.pending.intent ? "战技尚未裁定。" : "伤害尚未结算。"}
                        可以先在聊天骰子卡上燃运，再确认结果。
                      </p>
                      {(keeper ||
                        [s.pending.attacker, s.pending.target].some(
                          (k) =>
                            !s.pending!.confirmed.includes(k) &&
                            s.actors.find((a) => a.key === k)?.ownerId === userId,
                        )) && (
                        <button disabled={op.busy} onClick={() => void command("confirm")}>
                          {keeper ? "代双方确认并结算" : "确认本人结果，不再燃运"}
                        </button>
                      )}
                      <small>
                        已确认：
                        {s.pending.confirmed
                          .map((k) => s.actors.find((a) => a.key === k)?.name)
                          .join("、") || "无"}
                      </small>
                    </>
                  )}
                </>
              )}
            </>
          ) : (
            <>
              <h4>当前行动：{current?.name}</h4>
              {controls && (
                <div className="abyss-form">
                  <label>
                    目标
                    <select value={target} onChange={(e) => setTarget(e.target.value)}>
                      <option value="">
                        {treatment ? "选择目标（留空则救治自己）" : "选择目标"}
                      </option>
                      {s.actors
                        .filter((a) => a.key !== current?.key)
                        .map((a) => (
                          <option key={a.key} value={a.key}>
                            {a.name} · {a.side} · HP {a.hp}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    武器
                    <select
                      value={selectedWeapon?.slot ?? ""}
                      onChange={(e) => {
                        setWeapon(Number(e.target.value));
                        setRange("base");
                      }}
                    >
                      {!selectedWeapon && (
                        <option value="" disabled>
                          请选择可用武器
                        </option>
                      )}
                      {current?.weapons
                        ?.filter((w) => !w.manualOnly && !w.projectile)
                        .map((w) => (
                          <option key={w.slot} value={w.slot}>
                            {w.name} · {w.skill}% · {w.damage}
                            {w.firearm
                              ? ` · ${w.rounds}/${w.capacity}（备弹${w.reserve}）${w.jammed ? " 故障" : ""}`
                              : ""}
                          </option>
                        ))}
                    </select>
                  </label>
                  <ManualWeapons weapons={current?.weapons} />
                  <label>
                    KP 确认的射程档
                    <select
                      disabled={!selectedWeapon?.firearm}
                      value={range}
                      onChange={(e) => setRange(e.target.value)}
                    >
                      <option value="base">基础射程</option>
                      <option value="long">远程（困难）</option>
                      <option value="extreme">极远（极难）</option>
                      <option value="point_blank">抵近（奖励骰）</option>
                    </select>
                  </label>
                  <label>
                    奖励／惩罚骰
                    <select value={bonus} onChange={(e) => setBonus(Number(e.target.value))}>
                      {[-2, -1, 0, 1, 2].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  {advanced && current && selectedWeapon?.firearm ? (
                    <FirearmActions
                      key={`${s.combatId}:${s.round}:${current.key}:${weapon}:${target}`}
                      actor={current}
                      target={target ? patient : undefined}
                      weapon={selectedWeapon}
                      range={range}
                      bonus={bonus}
                      busy={op.busy}
                      command={command}
                    />
                  ) : (
                    <>
                      <div className="abyss-actions">
                        <button
                          disabled={op.busy || !target || !selectedWeapon}
                          onClick={() => void command("attack", { target, weapon, range, bonus })}
                        >
                          {selectedWeapon?.firearm ? "单发射击" : "攻击"}
                        </button>
                        <button
                          disabled={op.busy || !selectedWeapon?.firearm}
                          onClick={() => void command("reload", { weapon })}
                        >
                          装填弹药
                        </button>
                      </div>
                      {advanced && current && selectedWeapon && (
                        <Maneuver
                          key={`${s.combatId}:${s.round}:${current.key}:${weapon}`}
                          actor={current}
                          target={target ? patient : undefined}
                          weapon={selectedWeapon}
                          bonus={bonus}
                          keeper={keeper}
                          busy={op.busy}
                          command={command}
                        />
                      )}
                    </>
                  )}
                  <div className="abyss-actions">
                    <button
                      disabled={
                        op.busy ||
                        !injured ||
                        attempted ||
                        current?.aid === 0 ||
                        (!treatment && patient?.side !== current?.side)
                      }
                      onClick={() => void command("aid", { target: patient?.key })}
                    >
                      急救{treatment ? ` ${current?.aid ?? 0}%` : "（默认自己）"}
                    </button>
                    {treatment && current?.medicine !== undefined && (
                      <button
                        disabled={op.busy || !injured || !current.medicine}
                        onClick={() => void command("medicine", { target: patient?.key })}
                      >
                        医学 {current.medicine}%
                      </button>
                    )}
                  </div>
                  {treatment && (
                    <small>
                      救治对象：{target ? patient?.name : "自己"}（不限阵营）。
                      {!injured
                        ? "请选择未满 HP 的存活伤者。"
                        : attempted
                          ? "此伤势已尝试急救。"
                          : ""}
                      医学耗时、疗效及大失败后果由 KP 裁定。
                    </small>
                  )}
                  <label>
                    其他行动说明
                    <input
                      value={reason}
                      maxLength={500}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </label>
                  <button disabled={op.busy} onClick={() => void command("pass", { reason })}>
                    记录并结束行动
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
      <p className="abyss-muted">
        特殊怪物能力、战技、复杂连射、精确射程与重伤后果由 KP 确认；不自动猜测未填写的数据。
      </p>
      {setup && (
        <CombatSetup
          autoCombat={autoCombat}
          advanced={advanced}
          consoleEnabled={consoleEnabled}
          channels={channels}
          scenarioId={scenarioId}
          close={() => setSetup(false)}
          saved={() => {
            setSetup(false);
            void refresh();
            changed();
          }}
        />
      )}
    </section>
  );
}
function CombatSetup({
  autoCombat,
  advanced,
  consoleEnabled,
  channels,
  scenarioId,
  close,
  saved,
}: {
  autoCombat: boolean;
  advanced: boolean;
  consoleEnabled: boolean;
  channels: Channels;
  scenarioId: string;
  close: () => void;
  saved: () => void;
}) {
  const scope = useDraftScope(`coc-combat:${scenarioId}`);
  const [options, setOptions] = useState<Actor[]>([]),
    [error, setError] = useState(""),
    [mode, setMode] = useDraftState(scope, "mode", "manual"),
    [members, setMembers] = useDraftState<Record<string, any>>(scope, "members", {}),
    [sources, setSources] = useDraftState<Record<string, string>>(scope, "sources", {}),
    [surprise, setSurprise] = useDraftState(scope, "surprise", false),
    [attacker, setAttacker] = useDraftState(scope, "attacker", ""),
    [target, setTarget] = useDraftState(scope, "target", ""),
    [awareness, setAwareness] = useDraftState(scope, "awareness", "unaware"),
    [advantage, setAdvantage] = useDraftState(scope, "advantage", "bonus");
  const [checking, setChecking] = useState(false);
  const selectedMode =
    mode === "narrative" && consoleEnabled ? mode : mode === "auto" && autoCombat ? mode : "manual";
  const narrative = selectedMode === "narrative";
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const op = usePlayOperation(() => {
    clearDraft(scope);
    saved();
  }, scope);
  const loadOptions = useCallback(
    async () =>
      (
        await api<{ actors: Actor[] }>(
          `/coc7/scenarios/${scenarioId}/combat/options${narrative ? "?mode=narrative" : ""}`,
        )
      ).actors,
    [scenarioId, narrative],
  );
  useEffect(() => {
    let live = true;
    void loadOptions()
      .then((actors) => {
        if (live) setOptions(actors);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [loadOptions]);
  function update(key: string, patch: any) {
    setMembers((v) => ({ ...v, [key]: { ...v[key], ...patch } }));
  }
  // A drafted fighter counts only while still eligible and unchanged since: its ammunition and
  // weapons were filled in from the sheet at that time.
  const ready = (a: Actor) => a.eligible && members[a.key] && sources[a.key] === JSON.stringify(a);
  const selected = options.filter(ready);
  const outdated = options.filter((a) => members[a.key] && !ready(a)).map((a) => a.name);
  // The form is locked from here until the request is settled, so what is shown is what is sent;
  // closing the dialog during the check calls the start off.
  const locked = checking || op.busy;
  async function start() {
    setError("");
    let scene: string | undefined;
    try {
      const to = channels.speakIn();
      if (to.faction) throw new Error("战斗不能只对一个阵营进行，请先在「发生在」里选择。");
      scene = to.scene;
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setChecking(true);
    try {
      // Ammunition and weapons were filled in when the dialog opened: check they still hold.
      const latest = await loadOptions();
      if (!open.current) return;
      setOptions(latest);
      const changed = selected.filter(
        (a) => sources[a.key] !== JSON.stringify(latest.find((o) => o.key === a.key)),
      );
      if (changed.length) {
        setError(`${changed.map((a) => a.name).join("、")} 的资料刚刚更新，请核对后重新勾选。`);
        return;
      }
    } catch (e) {
      setError((e as Error).message);
      return;
    } finally {
      setChecking(false);
    }
    await op.run(`/coc7/scenarios/${scenarioId}/combat/start`, {
      operationId: crypto.randomUUID(),
      mode: selectedMode,
      members: selected.map((a) => {
        const member = { ...members[a.key] };
        if (!advanced || narrative || a.kind !== "npc") {
          delete member.build;
          delete member.armor;
        }
        member.ammo = narrative ? [] : deploymentAmmo(member.ammo, advanced);
        return member;
      }),
      ...(scene ? { scene } : {}),
      ...(surprise && !narrative ? { opening: { attacker, target, awareness, advantage } } : {}),
    });
  }
  return (
    <CocModal
      title="部署参战角色"
      close={() => {
        if (!op.busy) close();
      }}
    >
      <form
        className="abyss-form"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <fieldset disabled={locked} style={{ display: "contents" }}>
          <CocDraftNotice scope={scope} locked={locked} outdated={outdated} outcome="请重新勾选" />
          <CocError error={error} />
          {op.notice}
          {channels.choosing && (
            <>
              <ChannelTarget channels={channels} places />
              <p className="abyss-muted">
                在某个场景开战后，只有那里的玩家和参战者能看到战斗面板与战斗记录。
              </p>
            </>
          )}
          {(consoleEnabled || autoCombat) && (
            <label>
              战斗模式（战中可切换）
              <select value={selectedMode} onChange={(e) => setMode(e.target.value)}>
                <option value="manual">半自动 · KP 操控 NPC，系统结算</option>
                {consoleEnabled && <option value="narrative">纯口胡 · KP 手动裁定和推进</option>}
                {autoCombat && <option value="auto">NPC 自律 · 自动行动和结算</option>}
              </select>
            </label>
          )}
          {selectedMode === "auto" && (
            <p className="abyss-muted">
              NPC 按阵营轮换选择对手。参战调查员全部失去行动能力后，战斗结束。可在「NPC
              档案」中编辑每人的自律台词。
            </p>
          )}
          {narrative ? (
            <p>
              只记录轮次和 KP
              裁定，不要求可自动结算的武器。请选至少两个阵营；切回规则模式前请核对属性。
            </p>
          ) : (
            <p>
              不同阵营互为敌方，同一阵营为队友。请核对每把枪的当前弹药与备用弹药；
              {advanced
                ? "多规格弹匣需确认本场规格与余弹，切换规格不会自动补弹。备用枪可不选规格，本场仅手裁。"
                : "新武器默认满弹仓、零备弹，可在此更正。"}
            </p>
          )}
          {options.map((a) => (
            <fieldset key={a.key}>
              <label>
                <input
                  type="checkbox"
                  checked={!!ready(a)}
                  disabled={!a.eligible}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSources((v) => ({ ...v, [a.key]: JSON.stringify(a) }));
                      update(a.key, {
                        kind: a.kind,
                        id: a.id,
                        side: a.kind === "npc" ? "B" : "A",
                        weapon: a.weapon,
                        readyFirearm: false,
                        attacks: 1,
                        defense: "dodge",
                        ...(advanced && a.kind === "npc" && { build: a.build, armor: a.armor }),
                        ammo:
                          a.weapons
                            ?.filter((w) => w.firearm && !w.manualOnly && !w.projectile)
                            .map((w) => initialAmmo(w, advanced)) ?? [],
                      });
                    } else
                      setMembers((v) => {
                        const n = { ...v };
                        delete n[a.key];
                        return n;
                      });
                  }}
                />
                {a.name} · {a.kind === "npc" ? "NPC" : "调查员"}{" "}
                {a.eligible ? `· DEX ${a.dex} · HP ${a.hp}/${a.hpMax}` : a.reason}
              </label>
              <ManualWeapons weapons={a.weapons} />
              {ready(a) && (
                <>
                  <label>
                    阵营
                    <input
                      maxLength={30}
                      value={members[a.key].side}
                      onChange={(e) => update(a.key, { side: e.target.value })}
                    />
                  </label>
                  {!narrative && (
                    <>
                      <label>
                        初始武器
                        <select
                          value={members[a.key].weapon}
                          onChange={(e) =>
                            update(a.key, { weapon: Number(e.target.value), readyFirearm: false })
                          }
                        >
                          {a.weapons
                            ?.filter((w) => !w.manualOnly && !w.projectile)
                            .map((w) => (
                              <option key={w.slot} value={w.slot}>
                                {w.name} · {w.skill}% · {w.damage}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          disabled={
                            !a.weapons?.some(
                              (w) =>
                                w.slot === members[a.key].weapon &&
                                w.firearm &&
                                !w.manualOnly &&
                                !w.projectile,
                            )
                          }
                          checked={members[a.key].readyFirearm}
                          onChange={(e) => update(a.key, { readyFirearm: e.target.checked })}
                        />
                        已准备此火器（DEX+50）
                      </label>
                      {a.kind === "npc" && (
                        <>
                          {advanced && (
                            <div className="abyss-grid two">
                              <label>
                                体格（本场，未知可留空）
                                <input
                                  type="number"
                                  min={-99}
                                  max={999}
                                  value={members[a.key].build ?? ""}
                                  onChange={(e) =>
                                    update(a.key, {
                                      build:
                                        e.target.value === "" ? undefined : Number(e.target.value),
                                    })
                                  }
                                />
                              </label>
                              <label>
                                护甲（本场）
                                <input
                                  type="number"
                                  min={0}
                                  max={999}
                                  value={members[a.key].armor ?? ""}
                                  onChange={(e) =>
                                    update(a.key, {
                                      armor:
                                        e.target.value === "" ? undefined : Number(e.target.value),
                                    })
                                  }
                                />
                              </label>
                            </div>
                          )}
                          <label>
                            怪物每轮攻击数
                            <input
                              type="number"
                              min={1}
                              max={10}
                              value={members[a.key].attacks}
                              onChange={(e) => update(a.key, { attacks: Number(e.target.value) })}
                            />
                          </label>
                          {autoCombat && (
                            <label>
                              自律近战应对
                              <select
                                value={members[a.key].defense}
                                onChange={(e) => update(a.key, { defense: e.target.value })}
                              >
                                <option value="dodge">闪避</option>
                                <option value="fight_back">反击</option>
                                <option value="none">不应对</option>
                              </select>
                            </label>
                          )}
                        </>
                      )}
                      {members[a.key].ammo.map((m: Ammo, i: number) => (
                        <AmmoFields
                          key={m.slot}
                          weapon={a.weapons!.find((w) => w.slot === m.slot)!}
                          ammo={m}
                          advanced={advanced}
                          initial={members[a.key].weapon === m.slot}
                          update={(next) =>
                            update(a.key, {
                              ammo: members[a.key].ammo.map((x: Ammo, j: number) =>
                                j === i ? next : x,
                              ),
                            })
                          }
                        />
                      ))}
                    </>
                  )}
                </>
              )}
            </fieldset>
          ))}
          {!narrative && (
            <label>
              <input
                type="checkbox"
                checked={surprise}
                onChange={(e) => setSurprise(e.target.checked)}
              />
              先处理一次突袭
            </label>
          )}
          {surprise && !narrative && (
            <>
              <p className="abyss-muted">
                先由 KP
                通过侦查／聆听／心理学等确认目标是否察觉，再选择下列结果。突袭者在第一轮常规顺序末位行动。
              </p>
              <label>
                突袭者
                <select value={attacker} onChange={(e) => setAttacker(e.target.value)}>
                  <option value="">选择</option>
                  {selected.map((a) => (
                    <option key={a.key} value={a.key}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                目标
                <select value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="">选择</option>
                  {selected.map((a) => (
                    <option key={a.key} value={a.key}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                目标察觉
                <select value={awareness} onChange={(e) => setAwareness(e.target.value)}>
                  <option value="unaware">未察觉（不能应对）</option>
                  <option value="aware">已察觉（可正常应对）</option>
                </select>
              </label>
              <label>
                KP 判定的突袭优势
                <select value={advantage} onChange={(e) => setAdvantage(e.target.value)}>
                  <option value="bonus">一枚奖励骰</option>
                  <option value="automatic">近战自动命中（仍保留大失败；远程仍须检定）</option>
                </select>
              </label>
            </>
          )}
          <button className="abyss-primary" disabled={selected.length < 2}>
            确认并开始战斗
          </button>
        </fieldset>
      </form>
    </CocModal>
  );
}
