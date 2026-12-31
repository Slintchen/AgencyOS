import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Check, X } from "lucide-react";
import { createOperationId } from "../../api";
import { PrivateCard } from "../../dungeon/private-card";
import type { Sheet, SheetTemplate } from "../../types";
import { usePlatformTheme } from "../../theme";
import { pickLabel, type SheetPatchBuild } from "../helpers";
import { cardReply, reviewCard } from "./bridge";
import { characterId, compareCard, editPatch, localCharacter, sheetSeed } from "./edit";
import { applySync, syncChanges, type Change } from "./sync";
import "./workshop.css";

type Card = ReturnType<typeof reviewCard> & { localId?: string };
type Props = {
  moduleId: string;
  userId: string;
  sync?: boolean;
  template: SheetTemplate;
  initialEdition: string;
  rules: string[];
  sheets: Sheet[];
  onLeave: () => void;
} & (
  | {
      edit?: undefined;
      stale?: never;
      onUpdate?: never;
      onCreate: (input: Pick<Card, "name" | "kind" | "values">, localId?: string) => Promise<void>;
    }
  | {
      edit: Sheet;
      stale: boolean;
      onCreate?: never;
      onUpdate: (patch: SheetPatchBuild["payload"] | null) => Promise<void>;
    }
);

// Use an opaque local namespace, not the account identifier or session token, in the fragment.
function localBook(user: string, module: string) {
  const key = `agency.cardBook:${JSON.stringify([user, module])}`;
  try {
    const stored = localStorage.getItem(key);
    if (stored && /^[a-f0-9-]{36}$/.test(stored)) return stored;
    const id = createOperationId();
    localStorage.setItem(key, id);
    return id;
  } catch {
    return null;
  }
}

export default function CardWorkshop(props: Props) {
  const [book] = useState(() => localBook(props.userId, props.moduleId));
  const [edition, setEdition] = useState(props.initialEdition);
  const [reload, setReload] = useState(0);
  const [fromTable, setFromTable] = useState(false);
  if (!book)
    return (
      <div className="p-card">
        <p role="alert">浏览器禁止本机存储，无法安全地打开角色簿。请允许存储，或改用快速预设。</p>
        <button className="p-btn" onClick={props.onLeave}>
          返回我的角色卡
        </button>
      </div>
    );
  return (
    <Editor
      key={`${edition}:${reload}`}
      {...props}
      book={book}
      edition={edition}
      change={setEdition}
      fromTable={fromTable}
      retry={(fresh = false) => {
        setFromTable(fresh);
        setReload((n) => n + 1);
      }}
    />
  );
}

function Editor({
  book,
  edition,
  change,
  retry,
  fromTable,
  template,
  rules,
  moduleId,
  userId,
  sync = false,
  edit,
  stale,
  onUpdate,
  sheets,
  onLeave,
  onCreate,
}: Props & {
  book: string;
  edition: string;
  change: (e: string) => void;
  fromTable: boolean;
  retry: (fresh?: boolean) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const pending = useRef<{ id: string; next: string; timer: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [stage, setStage] = useState("正在加载角色卡程序…");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [review, setReview] = useState<Card>();
  const [opened, setOpened] = useState<Card>();
  const [initialLink] = useState(() => edit && localCharacter(userId, edit));
  const { theme } = usePlatformTheme();
  const [initialTheme] = useState(theme);
  useEffect(() => {
    if (ready)
      frame.current?.contentWindow?.postMessage(
        { type: "agencyos:theme-v1", theme },
        location.origin,
      );
  }, [ready, theme]);
  const kind = template.kinds.find((k) => k.ruleSet === edition && k.seat !== "none");
  const count = sheets.filter((s) => s.kind === kind?.id).length;
  const full = !edit && !!kind && count >= kind.limit;

  useLayoutEffect(() => {
    title.current?.focus();
  }, []);
  useEffect(() => {
    if (ready) return;
    const timer = window.setTimeout(
      () => setError((previous) => previous || "车卡工具未能就绪，请重试或返回。"),
      20000,
    );
    return () => window.clearTimeout(timer);
  }, [ready]);
  useLayoutEffect(() => {
    function receive(event: MessageEvent) {
      const job = pending.current;
      if (
        !ready &&
        !job &&
        event.origin === location.origin &&
        event.source &&
        event.source === frame.current?.contentWindow &&
        event.data?.type === "agencyos:card-stage-v1"
      ) {
        if (event.data.stage === "initialize") setStage("正在初始化编辑器和本机角色簿…");
        if (event.data.stage === "failed") setError("角色卡程序加载失败，请检查网络后重试。");
        return;
      }
      const result = cardReply(
        event,
        location.origin,
        frame.current?.contentWindow ?? null,
        job?.id,
      );
      if (!result) return;
      if (result.ready) {
        if (job || ready) return;
        setError("");
        if (!edit) {
          setReady(true);
          return;
        }
        try {
          const card = sheetSeed(edit, template, sync);
          const request = createOperationId();
          const timer = window.setTimeout(() => {
            pending.current = null;
            setError("无法确认本机原稿，请返回纸面卡或重试。");
          }, 16000);
          pending.current = { id: request, next: "open", timer };
          setStage("正在核对桌卡与本机原稿…");
          frame.current?.contentWindow?.postMessage(
            {
              type: "agencyos:read-v1",
              action: "open",
              request,
              card,
              localId: fromTable ? undefined : initialLink,
            },
            location.origin,
          );
        } catch (err) {
          setError((err as Error).message);
        }
        return;
      }
      if (!job) return;
      window.clearTimeout(job.timer);
      pending.current = null;
      setBusy(false);
      if (result.error) {
        setError(result.error);
        return;
      }
      if (job.next === "back") {
        onLeave();
        return;
      }
      if (job.next === "reseed") {
        if (stale) setError("桌卡已更新，请返回纸面卡后重新打开。");
        else retry(true);
        return;
      }
      if (job.next !== "review" && job.next !== "open") {
        change(job.next);
        return;
      }
      try {
        const localId = characterId(result.card);
        const card = { ...reviewCard(result.card, template, edition, sync), localId };
        if (edit) {
          if (!localId) throw Error("无法确认原稿身份，请检查模块版本。");
          if (job.next === "open") {
            if (localCharacter(userId, edit) !== initialLink)
              throw Error("其他页面已重新关联本机原稿，请重试。");
            if (localCharacter(userId, edit, localId) !== localId)
              throw Error("无法记录本机角色关联，请检查浏览器存储设置。");
            setOpened(card);
            setReady(true);
            return;
          }
          if (opened?.localId !== localId) throw Error("角色簿已切换人物，请切回原角色再保存。");
          if (localCharacter(userId, edit) !== localId)
            throw Error("本机原稿关联已改变，请返回纸面卡后重新打开。");
        }
        setReview(card);
      } catch (err) {
        setError((err as Error).message);
      }
    }
    window.addEventListener("message", receive);
    return () => {
      window.removeEventListener("message", receive);
    };
  }, [
    change,
    edition,
    onLeave,
    template,
    edit,
    userId,
    opened,
    ready,
    fromTable,
    initialLink,
    sync,
    stale,
    retry,
  ]);
  useEffect(
    () => () => {
      if (pending.current) window.clearTimeout(pending.current.timer);
    },
    [],
  );

  function request(next: string) {
    if (!ready) {
      if (next === "back") onLeave();
      return;
    }
    if (pending.current || review) return;
    const id = createOperationId();
    setBusy(true);
    setError("");
    const timer = window.setTimeout(() => {
      pending.current = null;
      setBusy(false);
      setError("未收到本机保存确认，请先备份，再重试。");
    }, 12000);
    pending.current = { id, next, timer };
    frame.current?.contentWindow?.postMessage(
      { type: "agencyos:read-v1", request: id, action: next === "review" ? "review" : "leave" },
      location.origin,
    );
  }

  return (
    <section className="card-workshop" aria-label={edit ? "编辑角色卡" : "创建角色卡"}>
      <header>
        <button
          type="button"
          data-workshop-back={ready || error ? "" : undefined}
          className="p-btn ghost small"
          disabled={busy}
          onClick={() => request("back")}
        >
          <ArrowLeft size={16} />
          <span>{edit ? "返回纸面卡" : "我的角色卡"}</span>
        </button>
        <h1 ref={title} tabIndex={-1}>
          <BookOpen size={20} />
          <span>{edit ? `编辑角色卡 · ${edit.name}` : "创建角色卡"}</span>
        </h1>
        <div className="p-forge-rules" role="group" aria-label="角色簿版本">
          {rules.map((v) => (
            <button
              key={v}
              className="p-btn small"
              aria-pressed={v === edition}
              disabled={!ready || busy}
              onClick={() => v !== edition && request(v)}
            >
              {v} 版
            </button>
          ))}
        </div>
        {sync && edit && ready && opened?.localId && (
          <PrivateCard
            {...{ moduleId, userId, edition, frame }}
            sheet={edit}
            localId={opened.localId}
            disabled={!!(busy || stale || review)}
            reload={() => retry()}
          />
        )}
        <button
          className="p-btn primary"
          disabled={!ready || busy || full || stale}
          onClick={() => request("review")}
        >
          <Check size={16} />
          {full ? "角色卡已满" : busy ? "正在核对…" : "核对并保存"}
        </button>
      </header>
      <p role="status">
        {ready ? (
          edit ? (
            sync ? (
              <>
                本机原稿自动保存。核对后才会更新桌卡；消耗与原有差异需手动勾选。{" "}
                {!stale && !fromTable && (
                  <button
                    className="p-btn small"
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          "从桌卡新建并关联一份本机原稿？旧稿仍保留在角色簿，私密笔记、图片与规则全文不会从桌卡回填。",
                        )
                      )
                        request("reseed");
                    }}
                  >
                    从桌卡另建原稿
                  </button>
                )}
              </>
            ) : (
              "本机原稿自动保存。核对后才会更新原桌卡；装备、生命、法术和资源请在「桌面数值」中调整。"
            )
          ) : (
            `本机角色簿 · 每版独立保存。新建或切换人物请点「角色簿」。平台已有 ${count}/${kind?.limit} 张同版桌卡。`
          )
        ) : error ? (
          "角色簿尚未就绪。"
        ) : (
          stage
        )}
      </p>
      {stale && (
        <div className="p-alert error" role="alert">
          桌卡已更新。请返回纸面卡后重新打开，核对原稿差异。
        </div>
      )}
      {edit && opened && compareCard(edit, template, opened, opened).length > 0 && (
        <div className="p-alert" role="status">
          本机原稿与桌卡不同，原有差异默认不写回。请在核对时逐项选择。
        </div>
      )}
      {error && (
        <div className="p-alert error" role="alert">
          {error}{" "}
          {!ready && (
            <button className="p-btn small" onClick={() => retry()}>
              重试
            </button>
          )}
          {!ready && edit && !fromTable && localCharacter(userId, edit) && (
            <p>
              也可以从桌卡另建并关联本机原稿，旧原稿仍留在角色簿。
              <button className="p-btn small" onClick={() => retry(true)}>
                从桌卡另建原稿
              </button>
            </p>
          )}
        </div>
      )}
      <iframe
        ref={frame}
        title="D&D 车卡与 Wiki"
        inert={busy || !!review || (!!edit && !ready)}
        style={edit && !ready ? { visibility: "hidden" } : undefined}
        referrerPolicy="no-referrer"
        src={`/api/module-web/${encodeURIComponent(moduleId)}/#book=${book}&edition=${encodeURIComponent(edition)}&theme=${initialTheme}${edit ? "&edit=1" : ""}`}
      />
      {review && (
        <Review
          card={review}
          template={template}
          close={() => setReview(undefined)}
          edit={edit}
          opened={opened}
          stale={stale}
          save={async (selected) => {
            if (edit) {
              if (localCharacter(userId, edit) !== review.localId)
                throw Error("本机原稿关联已改变，请返回纸面卡后重新打开。");
              await onUpdate(editPatch(edit, template, review, selected));
            } else if (kind && review.kind === kind.id)
              await onCreate(
                {
                  name: review.name,
                  kind: review.kind,
                  values: {
                    ...review.values,
                    ...applySync(kind, template.language, review.sync ?? {}, selected),
                  },
                },
                review.localId,
              );
            else throw Error("角色卡版本已变更，请重新打开。");
          }}
        />
      )}
    </section>
  );
}

function Review({
  card,
  edit,
  opened,
  stale,
  template,
  close,
  save,
}: {
  card: Card;
  edit?: Sheet;
  opened?: Card;
  stale?: boolean;
  template: SheetTemplate;
  close: () => void;
  save: (selected: Set<string>) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const sheetKind = template.kinds.find((k) => k.id === card.kind)!;
  const changes = useMemo<Change[]>(
    () =>
      edit && opened
        ? compareCard(edit, template, opened, card)
        : syncChanges(sheetKind, template.language, card.sync ?? {}),
    [card, edit, opened, sheetKind, template],
  );
  const defaults = () =>
    new Set(changes.filter((c) => !c.existing && !c.protected).map((c) => c.key));
  const [selected, setSelected] = useState(defaults);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const { name, values } = card;
  const fields = sheetKind.groups.flatMap((g) => g.fields);
  const skills = fields
    .filter((f) => f.id.startsWith("skill_") && values[f.id] !== "none")
    .map(
      (f) => pickLabel(f.label, template.language) + (values[f.id] === "expert" ? "（专精）" : ""),
    );
  async function submit() {
    if (saving || stale) return;
    setSaving(true);
    setError("");
    try {
      await save(selected);
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="platform-modal workshop-review"
      aria-label="核对桌卡"
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) close();
      }}
    >
      <div className="platform-modal-head">
        <h2>核对桌卡 · {card.edition} 版</h2>
        <button className="p-btn ghost small" aria-label="关闭" disabled={saving} onClick={close}>
          <X size={16} />
        </button>
      </div>
      <h3>{name}</h3>
      <p>{card.careers.map((row) => `${row.name} · ${row.level} 级`).join(" / ")}</p>
      {card.careers.length > 1 && (
        <p>总等级 {String(values.level)} · 仅可加入 DM 允许兼职的桌。第一项为初始职业。</p>
      )}
      <dl>
        {["str", "dex", "con", "int", "wis", "cha"].map((key, i) => (
          <div key={key}>
            <dt>{["力量", "敏捷", "体质", "智力", "感知", "魅力"][i]}</dt>
            <dd>{String(values[key])}</dd>
          </div>
        ))}
      </dl>
      <p>熟练技能：{skills.join("、") || "无"}</p>
      {card.warnings.length > 0 && (
        <ul className="p-alert" role="status">
          {card.warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}
      {edit ? (
        <p>
          {changes.length
            ? "仅勾选项写回原卡。修改属性将切换为手调。"
            : "与桌卡同步的字段没有变化。"}
        </p>
      ) : (
        <p>
          将以上资料{changes.length > 0 && "和下方勾选项"}
          新建为一张桌卡，不覆盖已有角色。完整原稿保留在本机，不自动上传。
        </p>
      )}
      {card.sync && (
        <p>
          勾选的资料上桌可见。图片、私人笔记和规则全文不写入桌卡。
          {edit && "列表按名称与同名次序匹配，改名视为新增，未匹配的桌卡行保留。"}
        </p>
      )}
      {changes.length > 0 && (
        <fieldset>
          <legend>
            {edit ? `写回「${edit.name}」的改动` : "附加资料"} · 已选 {selected.size}/
            {changes.length}
          </legend>
          {changes.length > 3 && (
            <div className="p-actions">
              <button
                className="p-btn small"
                disabled={saving || stale}
                onClick={() => setSelected(defaults())}
              >
                恢复默认选择
              </button>
              <button
                className="p-btn small"
                disabled={!selected.size || saving || stale}
                onClick={() => setSelected(new Set())}
              >
                全部取消
              </button>
            </div>
          )}
          {changes.map(({ key, label, before, after, existing, protected: sensitive }) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={selected.has(key)}
                disabled={saving || stale}
                onChange={() => {
                  const next = new Set(selected);
                  if (next.has(key)) next.delete(key);
                  else next.add(key);
                  setSelected(next);
                }}
              />
              <span>
                {label}：{edit && `${before} → `}
                <strong>{after}</strong>
                {existing ? "（原有差异）" : sensitive && "（需手动确认）"}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {stale && <p role="alert">桌卡已更新，请关闭核对并返回纸面卡后重新打开。</p>}
      {error && (
        <div className="p-alert error" role="alert">
          {error}
        </div>
      )}
      <div className="p-actions workshop-submit">
        <button className="p-btn" disabled={saving} onClick={close}>
          继续编辑
        </button>
        <button className="p-btn primary" disabled={saving || stale} onClick={submit}>
          {saving
            ? "正在保存…"
            : edit
              ? selected.size
                ? "保存到原角色卡"
                : "仅保留本机原稿"
              : "保存到我的角色卡"}
        </button>
      </div>
    </dialog>
  );
}
