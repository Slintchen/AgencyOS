import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Backpack,
  BookOpen,
  Dices,
  Download,
  ImagePlus,
  Send,
  Square,
} from "lucide-react";
import { api, download, getToken, post } from "../api";
import { useAuth } from "../Auth";
import { CocError, CocModal, useCoc } from "./shared";
import { CocRules } from "./CocApp";
import { ResourceEditor } from "./Characters";
import { GrowthEditor } from "./GrowthEditor";
import { RoomBackpack } from "./RoomBackpack";
import { NpcPanel } from "./Npcs";
import type { Card, Catalog, Message, Scenario } from "./types";

export function CocRoom() {
  const { id } = useParams(),
    { user } = useAuth();
  const {
    data: room,
    error: loadError,
    refresh,
  } = useCoc<{ scenario: Scenario; characters: Card[] }>(
    "/scenarios/" + id + "/room",
  );
  const { data: catalog } = useCoc<Catalog>("/catalog");
  const [messages, setMessages] = useState<Message[]>([]),
    [older, setOlder] = useState<Message[]>([]),
    [hasMore, setHasMore] = useState(false),
    [content, setContent] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [rollOpen, setRollOpen] = useState(false),
    [rules, setRules] = useState(false),
    [end, setEnd] = useState(false),
    [resource, setResource] = useState<Card | null>(null),
    [growth, setGrowth] = useState<Card | null>(null),
    [backpackId, setBackpackId] = useState<string | null>(null),
    [newRoll, setNewRoll] = useState("");
  const tail = useRef<HTMLDivElement>(null),
    scroller = useRef<HTMLDivElement>(null);
  const lastId = useRef("");
  const paginationInitialized = useRef(false);
  useEffect(() => {
    let live = true;
    setMessages([]);
    setOlder([]);
    setHasMore(false);
    setNewRoll("");
    paginationInitialized.current = false;
    lastId.current = "";
    async function poll() {
      try {
        const r = await api<{ items: Message[]; hasMore: boolean }>(
          "/coc7/scenarios/" + id + "/messages",
        );
        if (live) {
          const atBottom =
            !scroller.current ||
            scroller.current.scrollHeight -
              scroller.current.scrollTop -
              scroller.current.clientHeight <
              100;
          setMessages((previous) =>
            Array.from(
              new Map([...previous, ...r.items].map((m) => [m.id, m])).values(),
            ).sort(
              (a, b) =>
                a.createdAt.localeCompare(b.createdAt) ||
                a.id.localeCompare(b.id),
            ),
          );
          if (!paginationInitialized.current) {
            setHasMore(r.hasMore);
            paginationInitialized.current = true;
          }
          const next = r.items.at(-1)?.id ?? "";
          if (next !== lastId.current && atBottom)
            setTimeout(
              () =>
                tail.current?.scrollIntoView({
                  block: "end",
                  behavior: "smooth",
                }),
              80,
            );
          lastId.current = next;
        }
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    }
    void poll();
    const interval = setInterval(() => {
      void poll();
      void refresh();
    }, 4500);
    return () => {
      live = false;
      clearInterval(interval);
    };
  }, [id, refresh]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!content.trim()) return;
    setBusy(true);
    setError("");
    try {
      const m = await post<Message>("/coc7/scenarios/" + id + "/messages", {
        content,
      });
      setMessages((v) => [...v.filter((x) => x.id !== m.id), m]);
      setContent("");
      setTimeout(() => tail.current?.scrollIntoView({ block: "end" }), 50);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function upload(file: File) {
    setBusy(true);
    setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      const m = await api<Message>("/coc7/scenarios/" + id + "/images", {
        method: "POST",
        body,
      });
      setMessages((v) => [...v, m]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function loadOlder() {
    try {
      const first = older[0] ?? messages[0];
      if (!first) return;
      const r = await api<{ items: Message[]; hasMore: boolean }>(
        "/coc7/scenarios/" + id + "/messages?before=" + first.id,
      );
      setOlder((v) => [...r.items, ...v]);
      setHasMore(r.hasMore);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function finish() {
    setBusy(true);
    setError("");
    try {
      await post("/coc7/scenarios/" + id + "/end");
      setEnd(false);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!room) return <CocError error={loadError} />;
  const s = room.scenario,
    own = s.keeperId === user?.id,
    active = s.status === "active";
  const all = Array.from(
    new Map([...older, ...messages].map((m) => [m.id, m])).values(),
  );
  return (
    <div className="abyss-field">
      <header className="abyss-field-header">
        <Link to={"/coc/scenarios/" + id}>
          <ArrowLeft size={18} />
          <span>调查档案</span>
        </Link>
        <div>
          <small>INVESTIGATION IN PROGRESS</small>
          <h1>{s.title}</h1>
        </div>
        <span className={"abyss-tag " + s.status}>
          {active ? "调查进行中" : "记录已封存"}
        </span>
      </header>
      <div className="abyss-field-layout">
        <section className="abyss-chat">
          <header>
            <span>
              <i />
              调查记录
            </span>
            <button
              onClick={() =>
                void download(
                  "/coc7/scenarios/" + id + "/export",
                  s.title + "-调查记录.txt",
                ).catch((e) => setError(e.message))
              }
            >
              <Download size={16} />
              导出记录
            </button>
          </header>
          <div className="abyss-messages" ref={scroller}>
            {hasMore && (
              <button
                className="abyss-load-older"
                onClick={() => void loadOlder()}
              >
                读取更早的记录
              </button>
            )}
            {all.map((m) => (
              <article
                key={m.id}
                className={`abyss-message ${m.kind} ${m.userId === user?.id ? "own" : ""}`}
              >
                <div className="abyss-message-author">
                  <b>{m.author}</b>
                  {m.visibility === "keeper" && (
                    <span className="abyss-npc-secret">暗骰 · 仅守密人</span>
                  )}
                  <time>
                    {new Date(m.createdAt).toLocaleTimeString("zh-CN", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                </div>
                {m.kind === "image" && m.imageUrl ? (
                  <ProtectedImage path={m.imageUrl} />
                ) : m.kind === "roll" && m.roll ? (
                  <RollResult message={m} animate={newRoll === m.id} />
                ) : (
                  <p>{m.content}</p>
                )}
              </article>
            ))}
            <div ref={tail} />
          </div>
          <CocError error={error} />
          {active ? (
            <form className="abyss-composer" onSubmit={submit}>
              <div className="abyss-composer-tools">
                <button
                  type="button"
                  disabled={busy || !room.characters.length}
                  onClick={() => setRollOpen(true)}
                >
                  <Dices size={18} />
                  发起检定
                </button>
                <label className="abyss-image-button">
                  <ImagePlus size={18} />
                  图片
                  <input
                    type="file"
                    aria-label="发送调查图片"
                    accept="image/png,image/jpeg,image/gif,image/webp"
                    disabled={busy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void upload(f);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
              <div>
                <textarea
                  aria-label="调查现场消息"
                  placeholder="低声说出你的发现…"
                  maxLength={6000}
                  rows={2}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      if (content.trim() && !busy) void submit(e);
                    }
                  }}
                />
                <button
                  className="abyss-primary"
                  disabled={busy || !content.trim()}
                  aria-label="发送消息"
                >
                  <Send size={18} />
                </button>
              </div>
            </form>
          ) : (
            <p className="abyss-chat-closed">调查结束。愿幸存者仍能安眠。</p>
          )}
        </section>
        <aside className="abyss-field-sidebar">
          <div className="abyss-panel">
            <small>FIELD COMPANIONS</small>
            <h2>同行者</h2>
            {s.participants.map((p) => (
              <div className="abyss-roster" key={p.userId}>
                <span>{p.characterName.slice(0, 1)}</span>
                <div>
                  <b>{p.characterName}</b>
                  <small>{p.displayName}</small>
                </div>
              </div>
            ))}
          </div>
          {room.characters.map((c) => (
            <div className="abyss-panel" key={c.id}>
              <h3>{c.profile.name}</h3>
              <div className="abyss-mini-resources">
                <span>
                  HP{" "}
                  <b>
                    {c.resources.hp}/{c.derived.hpMax}
                  </b>
                </span>
                <span>
                  SAN <b>{c.resources.san}</b>
                </span>
                <span>
                  MP{" "}
                  <b>
                    {c.resources.mp}/{c.derived.mpMax}
                  </b>
                </span>
                <span>
                  幸运 <b>{c.resources.luck}</b>
                </span>
              </div>
              <Link to={"/coc/characters/" + c.id}>查看人物卡 ↗</Link>
              <button onClick={() => setBackpackId(c.id)}>
                <Backpack size={16} />
                背包
              </button>
              {own && active && (
                <div className="abyss-actions">
                  <button onClick={() => setResource(c)}>更新状态</button>
                  <button onClick={() => setGrowth(c)}>添加成长</button>
                </div>
              )}
            </div>
          ))}
          {own && (
            <NpcPanel
              scenarioId={id!}
              active={active}
              compact
              onRolled={(m) => {
                setMessages((v) => [...v.filter((x) => x.id !== m.id), m]);
                setNewRoll(m.id);
              }}
            />
          )}
          <button className="abyss-rules-button" onClick={() => setRules(true)}>
            <BookOpen size={18} />
            规则备忘
          </button>
          {own && active && (
            <button className="abyss-danger" onClick={() => setEnd(true)}>
              <Square size={16} />
              结束调查
            </button>
          )}
          <p className="abyss-muted">
            理智损失、伤害与疯狂由守密人裁定并记录。
          </p>
        </aside>
      </div>
      {rollOpen && catalog && (
        <RollDialog
          characters={room.characters}
          catalog={catalog}
          scenarioId={id!}
          close={() => setRollOpen(false)}
          rolled={(m) => {
            setMessages((v) => [...v.filter((x) => x.id !== m.id), m]);
            setNewRoll(m.id);
            setRollOpen(false);
            setTimeout(
              () =>
                tail.current?.scrollIntoView({
                  block: "end",
                  behavior: "smooth",
                }),
              50,
            );
          }}
        />
      )}
      {rules && <CocRules close={() => setRules(false)} />}{" "}
      {end && (
        <CocModal title="将本次调查封存？" close={() => setEnd(false)}>
          <p>结束后房间记录保留，聊天与检定将转为只读。</p>
          <button
            className="abyss-danger"
            disabled={busy}
            onClick={() => void finish()}
          >
            结束调查
          </button>
        </CocModal>
      )}
      {resource && (
        <ResourceEditor
          card={resource}
          scenarioId={id!}
          close={() => setResource(null)}
          saved={() => {
            setResource(null);
            void refresh();
          }}
        />
      )}
      {growth && (
        <GrowthEditor
          card={growth}
          scenarioId={id!}
          close={() => setGrowth(null)}
          saved={() => {
            setGrowth(null);
            void refresh();
          }}
        />
      )}
      {backpackId && room.characters.find((c) => c.id === backpackId) && (
        <RoomBackpack
          card={room.characters.find((c) => c.id === backpackId)!}
          scenarioId={id!}
          keeper={own}
          active={active}
          close={() => setBackpackId(null)}
          saved={() => {
            void refresh();
          }}
        />
      )}
    </div>
  );
}
function ProtectedImage({ path }: { path: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let live = true,
      url = "";
    fetch("/api/v1" + path, {
      headers: { Authorization: "Bearer " + getToken() },
    })
      .then((r) => {
        if (!r.ok) throw new Error();
        return r.blob();
      })
      .then((blob) => {
        url = URL.createObjectURL(blob);
        if (live) setSrc(url);
        else URL.revokeObjectURL(url);
      })
      .catch(() => {});
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  return src ? (
    <a href={src} target="_blank" rel="noreferrer">
      <img src={src} alt="调查现场上传的图片" />
    </a>
  ) : (
    <p className="abyss-muted">正在读取图片…</p>
  );
}
function RollResult({
  message,
  animate,
}: {
  message: Message;
  animate: boolean;
}) {
  const r = message.roll!;
  if (r.kind === "damage")
    return (
      <div className="abyss-roll">
        <small>
          {r.characterName} / {r.label} · 伤害
        </small>
        <p>{r.purpose}</p>
        <div className="abyss-roll-display">
          <strong>{r.total}</strong>
          <span>{r.expression}</span>
        </div>
        <footer>
          {r.details.map((t, i) => (
            <span key={i}>
              {t.term}
              {t.dice.length ? " [" + t.dice.join(",") + "]" : ""}{" "}
            </span>
          ))}
        </footer>
      </div>
    );
  return <PercentileRollResult roll={r} animate={animate} />;
}
function PercentileRollResult({
  roll: r,
  animate,
}: {
  roll: Extract<NonNullable<Message["roll"]>, { value: number }>;
  animate: boolean;
}) {
  const [display, setDisplay] = useState(
    animate ? "??" : String(r.value).padStart(2, "0"),
  );
  const [done, setDone] = useState(!animate);
  useEffect(() => {
    if (!animate) return;
    let i = 0;
    const timer = setInterval(() => {
      i++;
      if (i >= 12) {
        clearInterval(timer);
        setDisplay(String(r.value).padStart(2, "0"));
        setDone(true);
      } else
        setDisplay(String(Math.floor(Math.random() * 100)).padStart(2, "0"));
    }, 85);
    return () => clearInterval(timer);
  }, [animate, r.value]);
  return (
    <div
      className={`abyss-roll ${done ? (r.success ? "success" : "failure") : "rolling"}`}
    >
      <small>
        {r.characterName} / {r.label}
      </small>
      <p>{r.purpose}</p>
      <div className="abyss-roll-display">
        <strong>{display}</strong>
        <span>
          / {r.target}
          <small>
            {{ regular: "通常", hard: "困难", extreme: "极难" }[r.difficulty]}
          </small>
        </span>
        <b>
          {done
            ? ({
                critical: "大成功",
                extreme: "极难成功",
                hard: "困难成功",
                regular: "成功",
                failure: "失败",
                fumble: "大失败",
              }[r.level] ?? r.level)
            : "命运揭晓中…"}
        </b>
      </div>
      {done &&
        r.difficulty !== "regular" &&
        !r.success &&
        r.level !== "failure" &&
        r.level !== "fumble" && (
          <p className="abyss-muted">未达到本次要求的成功等级</p>
        )}
      <footer>
        十位 {r.tens.map((t) => String(t * 10).padStart(2, "0")).join(" / ")} ·
        个位 {r.units}
        {r.bonus !== 0 &&
          ` · ${r.bonus > 0 ? "奖励" : "惩罚"} ${Math.abs(r.bonus)} 枚 · 候选 ${r.candidates.join(" / ")}`}
      </footer>
    </div>
  );
}
function RollDialog({
  characters,
  catalog,
  scenarioId,
  close,
  rolled,
}: {
  characters: Card[];
  catalog: Catalog;
  scenarioId: string;
  close: () => void;
  rolled: (m: Message) => void;
}) {
  const [characterId, setCharacterId] = useState(characters[0].id),
    [kind, setKind] = useState("skill"),
    [key, setKey] = useState("right-34"),
    [difficulty, setDifficulty] = useState("regular"),
    [bonus, setBonus] = useState(0),
    [purpose, setPurpose] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const c = characters.find((c) => c.id === characterId)!;
  const target =
    kind === "attribute"
      ? c.stats[key]
      : kind === "skill"
        ? c.skills.find((s) => s.id === key)?.value
        : kind === "sanity"
          ? c.resources.san
          : c.resources.luck;
  const special = kind === "sanity" || kind === "luck";
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      rolled(
        await post<Message>("/coc7/scenarios/" + scenarioId + "/rolls", {
          characterId,
          kind,
          key,
          difficulty: special ? "regular" : difficulty,
          bonus: special ? 0 : bonus,
          purpose,
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <CocModal title="向未知发起检定" close={close}>
      <form onSubmit={submit}>
        <label>
          调查员
          <select
            value={characterId}
            onChange={(e) => setCharacterId(e.target.value)}
          >
            {characters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.profile.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          检定类别
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setKey(e.target.value === "attribute" ? "STR" : "right-34");
            }}
          >
            <option value="skill">技能检定</option>
            <option value="attribute">属性检定</option>
            <option value="sanity">理智检定</option>
            <option value="luck">幸运检定</option>
          </select>
        </label>
        {kind === "skill" && (
          <label>
            使用技能
            <select value={key} onChange={(e) => setKey(e.target.value)}>
              {c.skills.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.specialty ? "（" + s.specialty + "）" : ""} · {s.value}
                </option>
              ))}
            </select>
          </label>
        )}
        {kind === "attribute" && (
          <label>
            使用属性
            <select value={key} onChange={(e) => setKey(e.target.value)}>
              {catalog.statKeys.map((k) => (
                <option key={k} value={k}>
                  {catalog.statNames[k]} · {c.stats[k]}
                </option>
              ))}
            </select>
          </label>
        )}
        {!special && (
          <div className="abyss-form-grid">
            <label>
              要求难度
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value)}
              >
                <option value="regular">通常</option>
                <option value="hard">困难</option>
                <option value="extreme">极难</option>
              </select>
            </label>
            <label>
              净奖励／惩罚骰
              <select
                value={bonus}
                onChange={(e) => setBonus(Number(e.target.value))}
              >
                {[-2, -1, 0, 1, 2].map((n) => (
                  <option key={n} value={n}>
                    {n < 0 ? "惩罚 " + -n : n > 0 ? "奖励 " + n : "无"}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        <p className="abyss-total">
          检定值 <strong>{target ?? 0}</strong>
        </p>
        <label>
          你打算做什么？
          <textarea
            required
            maxLength={500}
            rows={3}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="描述调查员的行动或本次检定原因"
          />
        </label>
        <CocError error={error} />
        <button className="abyss-primary" disabled={busy}>
          <Dices size={18} />
          {busy ? "命运即将揭晓…" : "掷出百分骰"}
        </button>
      </form>
    </CocModal>
  );
}
