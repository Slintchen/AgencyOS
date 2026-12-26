import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, LockKeyhole, Pencil, Plus, Trash2, X } from "lucide-react";
import {
  mapEffectReferenceIssue,
  ruleIdentity,
  ruleKey,
  ruleLabel,
  type MapEffect,
  type MapRule,
} from "../../../../../packages/studio-core/adaptations.js";
import type { MapSource } from "../../../../../packages/studio-core/mapSource.js";
import { walkSteps } from "../tactical-map/events/tree";
import { openMapSource } from "../tactical-map/projectFile";
import { setupFromMap, setupIssues, type TacticalSetup } from "../tactical-map/setup";
import type { RuleTag } from "./local";
import { EffectFields, describe, stepName } from "./MapEffectFields";
import "./adaptations.css";

type Props = {
  rules: RuleTag[];
  setup?: TacticalSetup;
  source?: MapSource;
  value?: MapRule[];
  change: (value?: MapRule[]) => void;
};

export function MapEffectEditor(props: Props) {
  const [host, setHost] = useState<HTMLElement>();
  const count = props.value?.length ?? 0;
  if (!count && !props.source && !props.setup)
    return <p>创作参考图不能启用规则联动。请先选择「随稿生成实桌模板」。</p>;
  if (!count && !props.rules.length)
    return <p>要配置地图事件联动，请先在「剧本信息与规则」添加规则标记。</p>;
  return (
    <>
      <button
        type="button"
        className="adapt-open"
        aria-haspopup="dialog"
        onClick={(e) => setHost(e.currentTarget.closest<HTMLElement>(".studio") ?? document.body)}
      >
        <LockKeyhole aria-hidden="true" />
        地图事件联动{count ? ` · ${count} 版` : ""} · 仅主持
        <ChevronRight aria-hidden="true" />
      </button>
      {host && createPortal(<EffectDialog {...props} close={() => setHost(undefined)} />, host)}
    </>
  );
}

// Decode images and convert the design only on demand, just as for publication.
async function template(setup?: TacticalSetup, source?: MapSource) {
  if (setup) {
    const [issue] = setupIssues(setup);
    if (issue) throw Error(issue);
    return setup;
  }
  if (source) return setupFromMap(await openMapSource(source));
}

function EffectDialog({
  rules,
  setup,
  source,
  value = [],
  change,
  close,
}: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, select] = useState(() => {
    const first = rules.find((rule) => rule.primary) ?? rules[0] ?? value[0];
    return first ? ruleKey(first) : "";
  });
  const [editing, edit] = useState<MapEffect | "new">();
  const [map, setMap] = useState<TacticalSetup>();
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    let active = true;
    void template(setup, source).then(
      (result) => {
        if (active) setMap(result);
      },
      (e) => {
        if (active) setError(e instanceof Error ? e.message : "无法读取实桌模板。");
      },
    );
    return () => {
      active = false;
    };
  }, [setup, source]);

  const marked = new Set(rules.map(ruleKey));
  const detached = value.filter((item) => !marked.has(ruleKey(item)));
  const rule = rules.find((item) => ruleKey(item) === selected);
  const current = value.find((item) => ruleKey(item) === selected);
  const effects = current?.effects ?? [];
  const atLimit = !current && value.length >= 32;
  const deployable = !!(setup || source);
  function replace(next: MapEffect[]) {
    if (!rule) return;
    const entries: MapRule[] = current
      ? value.map((item) => (item === current ? { ...item, effects: next } : item))
      : [...value, { ...ruleIdentity(rule), version: 1, effects: next }];
    const kept = entries.filter((item) => item.effects.length);
    change(kept.length ? kept : undefined);
    edit(undefined);
  }
  return (
    <dialog
      ref={dialog}
      className="adapt-dialog"
      aria-label="地图事件联动"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (editing) edit(undefined);
        else close();
      }}
    >
      <header>
        <strong>地图事件联动</strong>
        <button type="button" aria-label="关闭地图事件联动" onClick={close}>
          <X />
        </button>
      </header>
      <p>发布到 CoC7 后，实桌完成指定步骤时向主持提出建议，不自动改卡。暂存后还需保存地图资源。</p>
      <div className="adapt-version adapt-fields">
        <label>
          规则与版次
          <select value={selected} disabled={!!editing} onChange={(e) => select(e.target.value)}>
            {rules.map((item) => (
              <option key={ruleKey(item)} value={ruleKey(item)}>
                {item.module && item.name && `${item.name} · `}
                {ruleLabel(item)}
              </option>
            ))}
            {detached.map((item) => (
              <option key={ruleKey(item)} value={ruleKey(item)}>
                {ruleLabel(item)} · 已解除标记
              </option>
            ))}
          </select>
        </label>
        {!rule && <p>只读保留。请在「剧本信息与规则」的「未标记的适配」中恢复标记。</p>}
        {!deployable ? (
          <p>未启用实桌模板。联动仅在本机保留，不会随创作参考图发布。</p>
        ) : error ? (
          <p role="alert">请先修复地图：{error}</p>
        ) : !map ? (
          <p role="status">正在本机检查实桌模板…</p>
        ) : !map.events.length ? (
          <p>模板还没有事件，请先在地图里添加事件步骤。</p>
        ) : null}
        {editing && map ? (
          <EffectFields
            map={map}
            effect={editing === "new" ? undefined : editing}
            cancel={() => edit(undefined)}
            save={(next) =>
              replace(
                editing === "new"
                  ? [...effects, next]
                  : effects.map((e) => (e === editing ? next : e)),
              )
            }
          />
        ) : (
          <>
            <strong>本版联动 · {effects.length} / 32</strong>
            {effects.map((effect) => {
              const event = map?.events.find((e) => e.id === effect.eventId);
              const step = event && walkSteps(event.steps).find((s) => s.id === effect.stepId);
              const slot = map?.slots.find((s) => s.id === effect.slotId);
              const issue = map && mapEffectReferenceIssue(effect, map);
              return (
                <div className="resource-summary" key={effect.id}>
                  <strong>{describe(effect)}</strong>
                  <p>
                    {event?.title ?? effect.eventId} → {step ? stepName(step) : effect.stepId}
                  </p>
                  <p>
                    {effect.slotId ? `角色位：${slot?.name ?? effect.slotId}` : "可靠目击者"}
                    {effect.slotId && effect.kind === "sanity" && "（本人须目击）"}
                  </p>
                  {issue && <p role="alert">{issue}，请重选或删除此条。</p>}
                  {rule && deployable && (
                    <div className="resource-actions">
                      <button
                        type="button"
                        disabled={!map?.events.length}
                        onClick={() => edit(effect)}
                      >
                        <Pencil /> 编辑
                      </button>
                      <button
                        type="button"
                        className="destructive"
                        onClick={() => {
                          if (confirm(`删除 ${ruleLabel(rule)} 的「${describe(effect)}」联动？`))
                            replace(effects.filter((e) => e !== effect));
                        }}
                      >
                        <Trash2 /> 删除
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            {atLimit && <p>本图已存满 32 版联动，已解除标记的版本也计入上限。</p>}
            <div className="adapt-actions">
              {rule && deployable && (
                <button
                  type="button"
                  className="outline"
                  disabled={!map?.events.length || effects.length >= 32 || atLimit}
                  onClick={() => edit("new")}
                >
                  <Plus /> 添加联动
                </button>
              )}
              <button type="button" className="primary" onClick={close}>
                返回资源
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
