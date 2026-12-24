import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, BookOpen, Check, X } from "lucide-react";
import { createOperationId } from "../../api";
import type { Sheet, SheetTemplate } from "../../types";
import { pickLabel } from "../helpers";
import { cardReply, reviewCard } from "./bridge";
import "./workshop.css";

type Card = ReturnType<typeof reviewCard>;
type Props = {
  moduleId: string;
  userId: string;
  template: SheetTemplate;
  initialEdition: string;
  rules: string[];
  sheets: Sheet[];
  onCreate: (input: Pick<Card, "name" | "kind" | "values">) => Promise<void>;
  onLeave: () => void;
};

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
      retry={() => setReload((n) => n + 1)}
    />
  );
}

function Editor({
  book,
  edition,
  change,
  retry,
  template,
  rules,
  moduleId,
  sheets,
  onLeave,
  onCreate,
}: Props & { book: string; edition: string; change: (e: string) => void; retry: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const pending = useRef<{ id: string; next: string; timer: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [review, setReview] = useState<Card>();
  const kind = template.kinds.find((k) => k.ruleSet === edition && k.seat !== "none");
  const count = sheets.filter((s) => s.kind === kind?.id).length;
  const full = !!kind && count >= kind.limit;

  useLayoutEffect(() => {
    title.current?.focus();
  }, []);
  useEffect(() => {
    if (ready) return;
    const timer = window.setTimeout(
      () => setError("车卡工具未能就绪，请重试或返回使用快速预设。"),
      20000,
    );
    return () => window.clearTimeout(timer);
  }, [ready]);
  useLayoutEffect(() => {
    function receive(event: MessageEvent) {
      const job = pending.current;
      const result = cardReply(
        event,
        location.origin,
        frame.current?.contentWindow ?? null,
        job?.id,
      );
      if (!result) return;
      if (result.ready) {
        setReady(true);
        setError("");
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
      if (job.next !== "review") {
        change(job.next);
        return;
      }
      try {
        setReview(reviewCard(result.card, template, edition));
      } catch (err) {
        setError((err as Error).message);
      }
    }
    window.addEventListener("message", receive);
    return () => {
      window.removeEventListener("message", receive);
    };
  }, [change, edition, onLeave, template]);
  useEffect(
    () => () => {
      if (pending.current) window.clearTimeout(pending.current.timer);
    },
    [],
  );

  function request(next: string) {
    if (pending.current || review) return;
    if (!ready) {
      if (next === "back") onLeave();
      return;
    }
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
    <section className="card-workshop" aria-label="创建角色卡">
      <header>
        <button className="p-btn ghost small" disabled={busy} onClick={() => request("back")}>
          <ArrowLeft size={16} />
          我的角色卡
        </button>
        <h1 ref={title} tabIndex={-1}>
          <BookOpen size={20} />
          创建角色卡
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
        <button
          className="p-btn primary"
          disabled={!ready || busy || full}
          onClick={() => request("review")}
        >
          <Check size={16} />
          {full ? "角色卡已满" : busy ? "正在核对…" : "核对并保存"}
        </button>
      </header>
      <p role="status">
        {ready
          ? `本机角色簿 · 每版独立保存。新建或切换人物请点「角色簿」。平台已有 ${count}/${kind?.limit} 张同版桌卡。`
          : "正在打开角色簿和规则资料…"}
      </p>
      {error && (
        <div className="p-alert error" role="alert">
          {error}{" "}
          {!ready && (
            <button className="p-btn small" onClick={retry}>
              重试
            </button>
          )}
        </div>
      )}
      <iframe
        ref={frame}
        title="D&D 车卡与 Wiki"
        inert={busy || !!review}
        referrerPolicy="no-referrer"
        src={`/api/module-web/${encodeURIComponent(moduleId)}/#book=${book}&edition=${encodeURIComponent(edition)}`}
      />
      {review && (
        <Review
          card={review}
          template={template}
          close={() => setReview(undefined)}
          save={onCreate}
        />
      )}
    </section>
  );
}

function Review({
  card,
  template,
  close,
  save,
}: {
  card: Card;
  template: SheetTemplate;
  close: () => void;
  save: Props["onCreate"];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const { name, kind, values } = card;
  const fields = template.kinds.find((k) => k.id === kind)!.groups.flatMap((g) => g.fields);
  const skills = fields
    .filter((f) => f.id.startsWith("skill_") && values[f.id] !== "none")
    .map(
      (f) => pickLabel(f.label, template.language) + (values[f.id] === "expert" ? "（专精）" : ""),
    );
  async function submit() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await save({ name, kind, values });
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
      <p>
        将以上资料新建为一张桌卡，不覆盖已有角色。完整原卡保留在本机，不自动同步。请在建卡后核对生命、装备、起源、法术与资源。
      </p>
      {error && (
        <div className="p-alert error" role="alert">
          {error}
        </div>
      )}
      <div className="p-actions">
        <button className="p-btn" disabled={saving} onClick={close}>
          继续编辑
        </button>
        <button className="p-btn primary" disabled={saving} onClick={submit}>
          {saving ? "正在保存…" : "保存到我的角色卡"}
        </button>
      </div>
    </dialog>
  );
}
