import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, isCurrentSession, sessionGeneration } from "../../../api";
import { useAuth } from "../../../Auth";
import { usePlatform } from "../../PlatformProvider";
import { pickLabel } from "../../sheets/helpers";
import type { RulesModule, SheetKind } from "../../types";
import { hasArchive } from "../archive/availability";
import { MonsterPicker, type Monster } from "../archive/MonsterPicker";
import {
  monsterCard,
  monsterInstanceCard,
  monsterKind,
  options,
  stats,
  type Edition,
  type Template,
} from "./card";
import { monsterFeatures } from "./configuration";
import { CombatFields, TemplateFields } from "./Fields";
import { prepareMonster, seatMonster, type Attempt, type MonsterToken } from "./seat";

type Props = {
  tableId: string;
  module: RulesModule;
  edition: Edition;
  onReady: (token: MonsterToken) => void;
};

export function MonsterMaker(props: Props) {
  const { hasCapability } = usePlatform();
  const { module, edition, tableId } = props;
  const kind = monsterKind(module, edition);
  if (!module.id || !kind) return null;
  return (
    <Launcher
      key={`${tableId}:${module.id}:${module.version}:${edition}:${sessionGeneration()}`}
      {...props}
      kind={kind}
      archive={hasArchive(module, hasCapability) ? module.id : null}
    />
  );
}

function Launcher({ archive, ...props }: Props & { kind: SheetKind; archive: string | null }) {
  const [mode, setMode] = useState<"custom" | "archive" | "template" | null>(null);
  const { user } = useAuth();
  const templates = user && monsterFeatures(props.module, props.kind).templates;
  const close = () => setMode(null);
  return (
    <>
      <div className="tw-pair">
        <button
          type="button"
          disabled={!archive}
          title={archive ? undefined : "本模块未启用档案馆"}
          onClick={() => setMode("archive")}
        >
          怪物图鉴
        </button>
        <button type="button" onClick={() => setMode("custom")}>
          自制 NPC
        </button>
        {templates && (
          <button type="button" className="dg-monster-template" onClick={() => setMode("template")}>
            套用 NPC 模板
          </button>
        )}
      </div>
      {mode && (mode === "custom" || (mode === "archive" ? archive : templates)) && (
        <MonsterDialog
          {...props}
          archive={mode === "archive" ? archive : null}
          ownerId={mode === "template" ? user?.id : undefined}
          close={close}
        />
      )}
    </>
  );
}

function MonsterDialog({
  module,
  edition,
  tableId,
  kind,
  archive,
  ownerId,
  onReady,
  close,
}: Props & { kind: SheetKind; archive: string | null; ownerId?: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);
  const [session] = useState(sessionGeneration);
  const [picked, pick] = useState<Monster | null>(null);
  const [source, choose] = useState<Template | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<Attempt | null>(null);
  const choosing = archive && !picked;

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  useLayoutEffect(() => {
    dialog.current?.querySelector<HTMLInputElement>('input[name="name"]')?.focus();
  }, [picked]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const active = () => !!dialog.current?.open && isCurrentSession(session);
    if (lock.current || !active()) return;
    lock.current = true;
    setBusy(true);
    setError("");
    let attempt = retry;
    try {
      attempt ??= prepareMonster(
        tableId,
        edition,
        ownerId
          ? monsterInstanceCard(module, edition, new FormData(event.currentTarget), source, ownerId)
          : monsterCard(module, edition, new FormData(event.currentTarget), picked?.source ?? ""),
      );
      const token = await seatMonster(attempt, active);
      if (token && active()) {
        close();
        onReady(token);
      }
    } catch (e) {
      if (!active()) return;
      // A rejected input can be edited; a lost response must replay the same operation.
      setRetry(
        !attempt?.submitted || (!attempt.token && e instanceof ApiError && e.status === 400)
          ? null
          : attempt,
      );
      if (attempt?.source && e instanceof ApiError && e.code === "SHEET_OPERATION_CONFLICT") {
        setError("模板可能在重试前已变更。请先核对个人卡列表，若已创建，请从列表入桌。");
      } else {
        setError(e instanceof Error ? e.message : "未能确认操作，请重试。");
      }
    } finally {
      lock.current = false;
      if (active()) setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="dg-monster"
      data-picker={!!choosing}
      aria-label={choosing ? "怪物图鉴" : "确认 NPC 卡"}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault();
        if (!lock.current) close();
      }}
    >
      {archive && !picked ? (
        <>
          <div className="dg-monster-heading">
            <h2>怪物图鉴 · {edition} 版</h2>
            <button type="button" onClick={close}>
              关闭
            </button>
          </div>
          <MonsterPicker moduleId={archive} edition={edition} onPick={pick} />
        </>
      ) : (
        <form onSubmit={submit} aria-busy={busy} autoComplete="off">
          <div className="dg-monster-heading">
            <div>
              <small>
                {edition} 版 ·{" "}
                {ownerId ? "我的模板" : picked ? picked.source || "怪物图鉴" : "自制"}
              </small>
              <h2>{ownerId ? "套用 NPC 模板" : picked ? "核对怪物数值" : "快速制作 NPC"}</h2>
            </div>
            {picked && !retry && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  pick(null);
                  setError("");
                }}
              >
                重新选择
              </button>
            )}
          </div>
          <fieldset disabled={busy || !!retry}>
            {ownerId ? (
              <TemplateFields
                module={module}
                edition={edition}
                ownerId={ownerId}
                source={source}
                choose={(next) => {
                  choose(next);
                  setError("");
                }}
              />
            ) : (
              <>
                <MonsterFields picked={picked} kind={kind} language={module.sheets!.language} />
                <CombatFields module={module} kind={kind} />
              </>
            )}
          </fieldset>
          <p>
            {ownerId ? "创建独立实例" : "按 1 级战士模板建卡"}并以 NPC
            身份入桌，占用一张个人卡位。入桌后可在棋盘选格放置。
          </p>
          {error && (
            <p className="dg-monster-error" role="alert">
              {error}
              {retry?.token
                ? " 卡已创建，重试只会确认入桌。也可稍后从个人卡列表入桌。"
                : retry
                  ? " 请勿重复建卡。"
                  : null}
            </p>
          )}
          <div className="dg-monster-buttons">
            <button type="button" disabled={busy} onClick={close}>
              {retry ? "关闭" : "取消"}
            </button>
            <button type="submit" disabled={busy || (!!ownerId && !source)} className="tm-primary">
              {busy ? "确认中…" : retry ? "重试" : ownerId ? "创建实例并入桌" : "建卡并入桌"}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

function MonsterFields({
  kind,
  language,
  picked,
}: {
  kind: SheetKind;
  language: string;
  picked: Monster | null;
}) {
  const choices = (key: "mainWeapon" | "size") =>
    options(kind, key).map(({ label, value }) => (
      <option key={value} value={value}>
        {pickLabel(label, language) || value}
      </option>
    ));
  return (
    <>
      <div className="dg-monster-grid">
        <label className="dg-monster-name">
          名称
          <input name="name" required maxLength={80} defaultValue={picked?.name} />
        </label>
        <label>
          挑战等级
          <input name="cr" placeholder="可选" maxLength={12} defaultValue={picked?.cr} />
        </label>
        {stats.map(([key, label, min, max, initial]) => (
          <label key={key}>
            {label}
            <input
              type="number"
              name={key}
              required
              min={min}
              max={max}
              defaultValue={picked?.[key] ?? initial}
            />
          </label>
        ))}
        <label>
          体型
          <select name="size" defaultValue="medium">
            {choices("size")}
          </select>
        </label>
        <label>
          主手武器
          <select name="mainWeapon" defaultValue="unarmed">
            {choices("mainWeapon")}
          </select>
        </label>
        <label>
          先攻额外修正
          <input
            name="initiativeAdjustment"
            type="number"
            min={-100}
            max={100}
            defaultValue={0}
            required
          />
        </label>
      </div>
      <label className="tw-check">
        <input type="checkbox" name="diesAtZero" defaultChecked />
        生命归零即死亡
      </label>
      <details>
        <summary>补充感官、特性与动作（仅卡主与获授权主持可见）</summary>
        <label>
          感官
          <input name="senses" maxLength={200} />
        </label>
        <label>
          特性
          <textarea name="traits" rows={2} maxLength={1200} />
        </label>
        <label>
          动作
          <textarea name="actions" rows={2} maxLength={1200} />
        </label>
        <p>仅作备注，特殊动作由主持裁定，不会自动执行。</p>
      </details>
    </>
  );
}
