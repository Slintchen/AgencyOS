import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, LockKeyhole, Trash2, X } from "lucide-react";
import {
  findAdaptation,
  ruleKey,
  ruleLabel,
  type RuleAdaptation,
  type RuleDeclaration,
  type RuleRef,
  type RuleScope as Scope,
} from "../../../../../packages/studio-core/adaptations.js";
import { AdaptationFields, ReadOnlyFields, readOnlyReason } from "./AdaptationFields";
import type { RuleTag } from "./local";
import "./adaptations.css";

type Props = {
  scope: Scope;
  name: string;
  rules: RuleTag[];
  value?: RuleAdaptation[];
  change: (next?: RuleAdaptation[]) => void;
};

// The dialog is outside the resource form, including for implicit submits from text inputs.
export function AdaptationEditor(props: Props) {
  const [host, setHost] = useState<HTMLElement>();
  const count = props.value?.length ?? 0;
  if (!props.rules.length && !count) return null;
  return (
    <>
      <button
        type="button"
        className="adapt-open"
        aria-haspopup="dialog"
        aria-label={`${props.name} · 规则适配 · ${count} 版，仅主持可见`}
        onClick={(e) => setHost(e.currentTarget.closest<HTMLElement>(".studio") ?? document.body)}
      >
        <LockKeyhole aria-hidden="true" />
        规则适配{count ? ` · ${count} 版` : ""} · 仅主持
        <ChevronRight aria-hidden="true" />
      </button>
      {host && createPortal(<EditorDialog {...props} close={() => setHost(undefined)} />, host)}
    </>
  );
}

function EditorDialog({
  scope,
  name,
  rules,
  value = [],
  change,
  close,
}: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, select] = useState<RuleRef>();
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    if (!selected) return;
    const node = dialog.current!;
    node.scrollTop = 0;
    node.focus();
  }, [selected]);
  const marked = new Set(rules.map(ruleKey));
  const detached = value.filter((item) => !marked.has(ruleKey(item)));
  const current = selected && findAdaptation({ adaptations: value }, selected);

  function apply(item?: RuleAdaptation) {
    if (!item) {
      if (
        !current ||
        !confirm(`删除「${name}」的 ${ruleLabel(current)} 适配及全部扩展？其他版次不变。`)
      )
        return;
      const rest = value.filter((entry) => entry !== current);
      change(rest.length ? rest : undefined);
    } else {
      change(current ? value.map((entry) => (entry === current ? item : entry)) : [...value, item]);
    }
    close();
  }

  return (
    <dialog
      ref={dialog}
      className="adapt-dialog"
      aria-label={`${name} · 规则适配`}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <header>
        <strong>规则适配 · {name}</strong>
        <button type="button" aria-label="关闭规则适配" onClick={close}>
          <X />
        </button>
      </header>
      <p>仅供主持参考，不会随公开正文或人物说明展示给玩家，也不会自动执行。</p>
      {scope === "people" && <p>各章共用同一人物。暂存或删除后，保存人物才会写入剧本。</p>}
      {selected ? (
        <VersionEditor
          scope={scope}
          rule={selected}
          item={current}
          marked={marked.has(ruleKey(selected))}
          save={apply}
        />
      ) : (
        <div className="adapt-choices">
          {!rules.length && <p>请先在「剧本信息与规则」添加规则标记，或继续只写正文。</p>}
          {value.length >= 32 && <p>已达 32 版上限，未标记的版本也计入其中。</p>}
          {rules.map((rule) => {
            const saved = findAdaptation({ adaptations: value }, rule);
            return (
              <button
                type="button"
                key={ruleKey(rule)}
                disabled={!saved && value.length >= 32}
                onClick={() => select(rule)}
              >
                <span>
                  {rule.module && rule.name && `${rule.name} · `}
                  {ruleLabel(rule)}
                </span>
                <span>{saved ? "已填写" : "添加"}</span>
                <ChevronRight aria-hidden="true" />
              </button>
            );
          })}
          {!!detached.length && <strong>已移除标记 · 原数据保留</strong>}
          {detached.map((item) => (
            <button type="button" key={ruleKey(item)} onClick={() => select(item)}>
              <span>{ruleLabel(item)}</span>
              <span>只读</span>
              <ChevronRight aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
      <div className="adapt-actions">
        {current && (
          <button type="button" className="destructive" onClick={() => apply()}>
            <Trash2 aria-hidden="true" /> 删除此版适配
          </button>
        )}
        <button type="button" className="outline" onClick={close}>
          取消
        </button>
      </div>
    </dialog>
  );
}

function VersionEditor({
  scope,
  rule,
  item,
  marked,
  save,
}: {
  scope: Scope;
  rule: RuleRef;
  item?: RuleAdaptation;
  marked: boolean;
  save: (item: RuleAdaptation) => void;
}) {
  const [available, setAvailable] = useState<
    { id: string; name: string; declaration: RuleDeclaration }[]
  >([]);
  const [selectedId, setSelectedId] = useState("");
  const selected = available.find((m) => m.id === selectedId);
  const declaration = selected?.declaration;
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function load() {
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setMessage("");
    try {
      const { loadTargets } = await import("./release/publication");
      if (controller.signal.aborted) return;
      const targets = await loadTargets(controller.signal);
      if (controller.signal.aborted) return;
      const choices = targets.flatMap(({ id, name, rules }) => {
        const declaration = rules?.find((d) => d.edition === rule.edition && d.version === 1);
        return declaration ? [{ id, name, declaration }] : [];
      });
      setAvailable(choices);
      if (!choices.length) setMessage("没有支持此版次的模块声明，仍可离线填写通用字段。");
    } catch {
      if (!controller.signal.aborted) setMessage("读取失败，请确认平台登录和网络连接后重试。");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const reason = !marked
    ? "此版已解除标记。可在「剧本信息与规则」的「未标记的适配」中恢复。"
    : item && readOnlyReason(item, scope, declaration);
  return (
    <div className="adapt-version">
      <strong>{ruleLabel(rule)}</strong>
      {marked &&
        (!item || item.version === 1) &&
        (selected ? (
          <p role="status">
            使用「{selected.name}」的扩展字段，仅在本机检查，不绑定发布目标。更换请取消后重选。
          </p>
        ) : available.length ? (
          <label>
            使用哪个模块的扩展字段？
            <select value="" onChange={(e) => setSelectedId(e.target.value)}>
              <option value="">仅填通用字段</option>
              {available.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} · {m.id}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <>
            <p>通用字段可离线填写，未经模块验证。读取扩展声明不会上传稿件。</p>
            <button type="button" className="outline" disabled={busy} onClick={load}>
              {busy ? "正在读取…" : "读取模块声明"}
            </button>
            {message && <p role="status">{message}</p>}
          </>
        ))}
      {item && reason ? (
        <>
          <p>只读保留 · {reason}</p>
          <ReadOnlyFields item={item} scope={scope} />
        </>
      ) : (
        <AdaptationFields
          scope={scope}
          rule={rule}
          item={item}
          declaration={declaration}
          busy={busy}
          save={save}
        />
      )}
    </div>
  );
}
