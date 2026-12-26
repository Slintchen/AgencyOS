import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { ApiError, onSessionChange } from "../../api";
import { ruleTargetHint, type Draft } from "./local";
import { DraftDestination } from "./release/DraftDestination";
import { Published, ReleaseHistory } from "./release/History";
import {
  listDrafts,
  loadTargets,
  prepareRelease,
  type DraftSummary,
  type Edition,
  type RuleChoice,
  type Target,
} from "./release/publication";
import "./release/panel.css";

function withTimeout(signal: AbortSignal, ms: number) {
  return typeof AbortSignal.any === "function" && typeof AbortSignal.timeout === "function"
    ? AbortSignal.any([signal, AbortSignal.timeout(ms)])
    : signal;
}

function message(error: unknown) {
  if (error instanceof ApiError && error.status === 401) return "登录已过期，请重新登录后再发布。";
  if (error instanceof SyntaxError) return "服务器响应无效，无法确认结果。";
  return error instanceof Error ? error.message : "无法完成请求，请稍后重试。";
}

type Props = { draft: Draft; close: () => void; referenceEffects?: boolean };

export function ReleasePanel({ draft, close, referenceEffects }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [targets, setTargets] = useState<Target[]>();
  const [selected, setSelected] = useState("");
  const [destination, setDestination] = useState<{
    drafts?: DraftSummary[];
    existing?: DraftSummary;
  }>({});
  const { drafts, existing } = destination;
  const [choice, setChoice] = useState<RuleChoice>();
  const [draftError, setDraftError] = useState("");
  const [reload, setReload] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [action, setAction] = useState<"check" | "publish">();
  const busy = !!action;
  const [checked, setChecked] = useState(false);
  const [published, setPublished] = useState<Edition>();
  const target = targets?.find((m) => m.id === selected) ?? targets?.[0];
  // Re-reading also retires a conflicted first publication with no previous draft selected.
  const plan = useMemo(
    () => prepareRelease(draft, target, destination.existing, choice),
    [draft, target, destination, choice],
  );
  const ruleHint = target && !plan.needsChoice && ruleTargetHint(draft.rules, target.id);
  const historyId = plan.draftId ?? existing?.id;

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    const unsubscribe = onSessionChange(() => {
      controller.abort();
      setTargets([]);
      setPublished(undefined);
      setDestination({});
      setChoice(undefined);
      setConfirmed(false);
      setDraftError("");
      setAction(undefined);
      setChecked(false);
      setError("登录状态已改变，请关闭面板并重新确认发布。");
    });
    loadTargets(withTimeout(signal, 30_000)).then(
      (list) => {
        if (!signal.aborted) setTargets(list);
      },
      (e) => {
        if (signal.aborted) return;
        setError(message(e));
        setTargets([]);
      },
    );
    return () => {
      controller.abort();
      unsubscribe();
      element.close();
    };
  }, []);

  useLayoutEffect(() => {
    if (!target) return;
    const controller = new AbortController();
    const { signal } = controller;
    setDestination({});
    setDraftError("");
    listDrafts(target.id, withTimeout(signal, 30_000)).then(
      (list) => {
        if (!signal.aborted) setDestination({ drafts: list });
      },
      (e) => {
        if (!signal.aborted) setDraftError(message(e));
      },
    );
    return () => controller.abort();
  }, [target, reload]);

  function choose(next?: RuleChoice) {
    setChoice(next);
    setConfirmed(false);
    setChecked(false);
    setError("");
  }

  function selectDraft(next?: DraftSummary) {
    setDestination({ drafts, existing: next });
    choose();
  }

  const locked = busy || plan.uploaded || plan.stale;
  const blocked =
    !target || !!plan.issues.length || busy || plan.stale || !drafts || (!!existing && !confirmed);
  async function check() {
    const signal = request.current?.signal;
    if (locked || !target || !drafts || plan.issues.length || !signal || signal.aborted) return;
    setAction("check");
    setError("");
    setChecked(false);
    try {
      await plan.check(withTimeout(signal, 90_000));
      if (!signal.aborted) setChecked(true);
    } catch (e) {
      if (!signal.aborted) setError(`服务器检查未通过：${message(e)} 未写入草稿。`);
    } finally {
      if (!signal.aborted) setAction(undefined);
    }
  }
  async function confirm() {
    const signal = request.current?.signal;
    if (blocked || !signal || signal.aborted) return;
    setError("");
    setChecked(false);
    setAction("publish");
    try {
      const result = await plan.confirm(withTimeout(signal, 90_000));
      if (!signal.aborted) setPublished(result);
    } catch (e) {
      if (!signal.aborted) {
        const uncertain =
          !plan.uploaded && (!(e instanceof ApiError) || !e.status || e.status >= 500);
        if (plan.stale) {
          setConfirmed(false);
          setError(`${message(e)} 请重新读取个人草稿，核对目标和修订后再确认。`);
        } else {
          if (uncertain && existing) setConfirmed(false);
          setError(
            message(e) +
              (uncertain
                ? existing
                  ? " 更新结果未确认，建议先重新读取个人草稿。"
                  : " 未确认草稿是否已保存，再次上传可能产生副本。"
                : ""),
          );
        }
      }
    } finally {
      if (!signal.aborted) setAction(undefined);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="release-panel"
      aria-label="发布私有快照"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
    >
      <header>
        <strong>发布私有快照</strong>
        <button aria-label="关闭" disabled={busy} onClick={close}>
          <X />
        </button>
      </header>
      <p>
        《{draft.title}》 · {draft.chapters.length} 章 · {draft.library.length} 项资源
      </p>
      {published && target ? (
        <Published edition={published} target={target} close={close} />
      ) : (
        <>
          <p>
            {plan.stale
              ? "草稿状态已变化，已暂停发布。"
              : plan.uploaded
                ? "重试时将从已上传的个人草稿生成只读版本。"
                : existing
                  ? "确认后将更新所选个人草稿并生成新的只读版本。"
                  : "确认后将上传到当前账号，新建个人草稿并生成只读版本。"}
            不加入书架、不分享、不自动开桌。
          </p>
          <div className="release-scope">
            <p>
              <strong>主持：</strong>
              用此版本开桌后，所有主持（含接任者）可读全稿，包括大纲、附录、主持笔记、演出提示和全部资源（含未关联项）。
            </p>
            <p>
              <strong>地图：</strong>实桌地图工程及其中的 PNG
              切片随稿上传，资源库中单独添加的配图不上传。主持需在招募时另行部署，实桌事件每桌仅触发一次。
              {referenceEffects && "本稿含创作参考地图，其源稿和联动只保留在本机工程中。"}
            </p>
            <p>
              <strong>玩家：</strong>
              开团后可读当前章编号、标题、公开描述、人物对白、分支选项，以及公开资源的编号、名称、类型与说明。
            </p>
          </div>
          {target && (
            <label className="release-target">
              规则模块
              <select
                value={target.id}
                disabled={locked}
                onChange={(event) => {
                  setSelected(event.target.value);
                  selectDraft();
                }}
              >
                {targets?.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {m.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          {target && (
            <>
              <div aria-live="polite">
                {ruleHint && <p className="release-rule-hint">{ruleHint}</p>}
                {plan.mapEffectsHint && <p>{plan.mapEffectsHint}</p>}
                {target.launch === "module" && <p>发布后请在「{target.name}」内使用发布号开桌。</p>}
              </div>
              <DraftDestination
                drafts={drafts}
                existing={existing}
                disabled={locked}
                confirmed={confirmed}
                select={selectDraft}
                confirm={setConfirmed}
                adaptation={
                  plan.needsChoice ? { rules: plan.rules, choice, choose, target } : undefined
                }
              />
              {draftError ? (
                <p role="alert" className="release-error">
                  未能读取个人草稿。{draftError}
                </p>
              ) : !drafts ? (
                <p role="status">正在读取个人草稿…</p>
              ) : null}
            </>
          )}
          <div aria-live="polite">
            {!targets ? (
              <p>正在检查可用模块和扩展，尚未上传剧本…</p>
            ) : plan.issues.length ? (
              <div className="release-error">
                <strong>
                  {target ? "发布前请修正" : "本机预检（未确认模块）发现"} {plan.issues.length}{" "}
                  项问题
                  {plan.issues.length > 10 && "（显示前 10 项）"}
                </strong>
                <ul>
                  {plan.issues.slice(0, 10).map((issue, i) => (
                    <li key={i}>{issue}</li>
                  ))}
                </ul>
              </div>
            ) : checked ? (
              <p role="status">服务器检查通过。未保存草稿、未发布。正式发布时会重新检查。</p>
            ) : target && !error && !busy && !plan.uploaded ? (
              <p>
                {plan.selectedRule
                  ? "已按模块声明完成本机预检。所选适配尚未经服务器校验。"
                  : "本机内容检查通过。发布时服务器会再次校验内容，不核对规则版次。"}
              </p>
            ) : null}
          </div>
          {target?.capabilities.includes("tables.scenario-adapters-v1") &&
            !plan.uploaded &&
            !plan.stale &&
            !plan.issues.length && (
              <div className="release-check">
                <p>可选：按本次发布范围发送给服务器和所选模块检查，不保存、不覆盖、不发布。</p>
                <button
                  type="button"
                  className="outline"
                  disabled={busy || !drafts}
                  onClick={check}
                >
                  {action === "check" ? "正在检查…" : "仅上传检查"}
                </button>
              </div>
            )}
          {error && (
            <p role="alert" className="release-error">
              {plan.uploaded && !plan.stale && "个人草稿已上传，发布结果未确认。"}
              {error}
            </p>
          )}
          {(draftError || plan.stale || (error && existing && !plan.uploaded)) && (
            <button
              type="button"
              className="outline"
              disabled={busy}
              onClick={() => {
                selectDraft();
                setReload((value) => value + 1);
              }}
            >
              重新读取个人草稿
            </button>
          )}
          <div className="export-actions">
            <button className="outline" disabled={busy} onClick={close}>
              返回编辑
            </button>
            <button className="primary" disabled={blocked} onClick={confirm}>
              {action === "publish"
                ? "正在发布…"
                : plan.stale
                  ? "等待重新确认"
                  : plan.uploaded
                    ? "重试发布"
                    : existing
                      ? "确认更新并发布"
                      : "确认上传并发布"}
            </button>
          </div>
        </>
      )}
      {target &&
        historyId &&
        (target.capabilities.includes("tables.scenario-releases-v1") ? (
          <ReleaseHistory
            key={`${target.id}:${historyId}:${published?.id ?? "pending"}`}
            module={target.id}
            launch={target.launch}
            draftId={historyId}
            disabled={busy}
          />
        ) : (
          <p>此服务器不支持历史发布版查询，请保留发布号。</p>
        ))}
    </dialog>
  );
}
