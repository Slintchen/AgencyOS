import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
  UserRound,
} from "lucide-react";
import { API, companyHeaders, getToken, taPatch, upload } from "./api";
import type { Catalog } from "./api";
import { useTerminology } from "./Terminology";
import { useEmployee } from "./Company";
import { Empty } from "./agency/Empty";
import { Loading, Modal, Notice, PageHeading } from "./ui";
import { useResource } from "./useResource";
const WorkLifeDocuments = lazy(() =>
  import("./RuleDocuments").then((module) => ({ default: module.WorkLifeDocuments })),
);

export function MediaImage({
  id,
  alt,
  className,
}: {
  id?: string | null;
  alt: string;
  className?: string;
}) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let active = true;
    let url = "";
    setSrc("");
    if (id)
      fetch(`${API}/ta/media/${id}`, {
        headers: { Authorization: `Bearer ${getToken()}`, ...companyHeaders() },
      })
        .then((r) => {
          if (!r.ok) throw new Error();
          return r.blob();
        })
        .then((blob) => {
          url = URL.createObjectURL(blob);
          if (active) setSrc(url);
        })
        .catch(() => {});
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);
  return src ? (
    <img className={className} src={src} alt={alt} />
  ) : (
    <div className={`portrait-placeholder ${className ?? ""}`}>
      <UserRound size={40} strokeWidth={1} />
      <span>{id ? "图片暂不可用" : "暂无立绘"}</span>
    </div>
  );
}
const qualityNames: Record<string, string> = {
  attentiveness: "缜密",
  duplicity: "欺瞒",
  dynamism: "活力",
  empathy: "共情",
  initiative: "主动",
  persistence: "坚持",
  presence: "气质",
  professionalism: "专业",
  subtlety: "低调",
};
const standings = [
  "良好信誉",
  "需要改进",
  "需要认真改进",
  "那个员工",
  "独自吃午餐",
  "被动攻击的目标",
  "不再受邀参加聚会",
  "我们曾寄予厚望",
  "现在改变还来得及",
  "请不要这样做",
  "冻酸奶室权限已撤销",
];
const ids = () => crypto.randomUUID();
function initialAbilityCards(anomaly: any) {
  return anomaly.abilities.map((ability: any) => ({
    id: ids(),
    ...structuredClone(ability.template),
  }));
}

function CustomCounters({ items, onChange }: { items: any[]; onChange: (value: any[]) => void }) {
  const edit = (i: number, key: string, value: any) =>
    onChange(items.map((v, n) => (n === i ? { ...v, [key]: value } : v)));
  return (
    <section className="custom-counters">
      <div className="section-title">
        <div>
          <h2>自定义计数器</h2>
          <p>登记额外的次数、数量与目标。</p>
        </div>
        <button
          className="button secondary small"
          disabled={items.length >= 4}
          onClick={() => onChange([...items, { id: ids(), name: "新计数器", max: 10, value: 0 }])}
        >
          <Plus size={15} />
          新增计数器
        </button>
      </div>
      <div className="counter-grid">
        {items.map((c, i) => (
          <div key={c.id ?? i}>
            <header>
              <input
                aria-label="计数器名称"
                value={c.name}
                onChange={(e) => edit(i, "name", e.target.value)}
              />
              <button
                className="icon-button"
                aria-label="移除计数器"
                onClick={() => onChange(items.filter((_, n) => n !== i))}
              >
                <Trash2 size={14} />
              </button>
            </header>
            <div>
              <label>
                当前计数
                <input
                  type="number"
                  min={0}
                  max={999999}
                  value={c.value}
                  onChange={(e) => edit(i, "value", Number(e.target.value))}
                />
              </label>
              <span>/</span>
              <label>
                最大值
                <input
                  type="number"
                  min={0}
                  max={999999}
                  value={c.max}
                  onChange={(e) => edit(i, "max", Number(e.target.value))}
                />
              </label>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
const gmFields = [
  "commendations",
  "demerits",
  "additionalBurnout",
  "workLife",
  "unlockedCodes",
  "agencyTitle",
  "agencyStanding",
  "mvpCount",
  "probationCount",
];
const editable = [
  "name",
  "codename",
  "pronouns",
  "agencyTitle",
  "anomaly",
  "reality",
  "competency",
  "portraitMediaId",
  "appearance",
  "notes",
  "realityTrigger",
  "burnoutRelease",
  "primeDirective",
  "sanctionedBehaviors",
  "qualities",
  "additionalBurnout",
  "commendations",
  "demerits",
  "abilities",
  "requisitions",
  "relationships",
  "workLife",
  "customTracks",
  "customCounters",
  "onboarding",
  "unlockedCodes",
  "agencyStanding",
  "mvpCount",
  "probationCount",
];
export function Bookshelf() {
  const { data, loading, error, reload } = useResource<any[]>("/ta/gm/characters");
  const [search, setSearch] = useState("");
  const characters = (data ?? []).filter((c) =>
    [c.name, c.codename, c.ownerName].some((s) => s?.toLowerCase().includes(search.toLowerCase())),
  );
  return (
    <>
      <PageHeading overline="特工档案室" title="每一份档案，都是一份信任。" />
      <div className="shelf-toolbar">
        <span>{data?.length ?? 0} 份员工档案</span>
        <label className="search-field">
          <Search size={17} />
          <input
            aria-label="搜索特工档案"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索姓名、代号或员工…"
          />
        </label>
      </div>
      {error && (
        <Notice>
          {error}
          <button className="inline-action" onClick={() => reload()}>
            重试
          </button>
        </Notice>
      )}
      {loading ? (
        <Loading />
      ) : !characters.length ? (
        <Empty title="档案架上还没有资料">员工完成入职后，会自动建立唯一角色卡并存放于此。</Empty>
      ) : (
        <div className="bookshelf">
          {characters.map((c, i) => (
            <Link className="dossier-book" to={`/gm/characters/${c.id}`} key={c.id}>
              <div className="book-spine">
                <span>TA / {String(i + 1).padStart(3, "0")}</span>
              </div>
              <div className="book-cover">
                <div className="book-classification">
                  员工档案 <span>▲</span>
                </div>
                <MediaImage id={c.portraitMediaId} alt={`${c.name}的立绘`} />
                <div className="book-title">
                  <small>{c.codename || "代号待登记"}</small>
                  <h2>{c.name}</h2>
                  <p>
                    {c.ownerName} · {c.agencyTitle || "学员"}
                  </p>
                  <span>
                    查阅档案 <ArrowUpRight size={16} />
                  </span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
function AbilityCards({ items, onChange }: { items: any[]; onChange: (v: any[]) => void }) {
  const { label: termLabel } = useTerminology();
  const [nameDraft, setNameDraft] = useState<{ index: number; value: string } | null>(null);
  const edit = (i: number, key: string, value: any) =>
    onChange(items.map((a, n) => (n === i ? { ...a, [key]: value } : a)));
  return (
    <>
      <div className="section-title">
        <div>
          <h2>异常能力</h2>
          <p>完整记录触发条件、成功与失败后果，以及能力问答。</p>
        </div>
        <button
          className="button secondary small"
          onClick={() =>
            onChange([
              ...items,
              {
                id: ids(),
                name: "新能力",
                trigger: "",
                quality: "",
                onSuccess: "",
                onFailure: "",
                extraEffect: "",
                practiced: false,
                question: "",
                answers: [],
              },
            ])
          }
        >
          <Plus size={16} />
          新增能力
        </button>
      </div>
      {items.length === 0 ? (
        <Empty title="尚未登记异常能力">
          在基础档案中选择异常共鸣，系统会自动填入对应的三项完整初始能力。
        </Empty>
      ) : (
        <div className="ability-list">
          {items.map((a, i) => (
            <section className="ability-card" key={a.id}>
              <header>
                <span className="mini-arc anomaly">A</span>
                <input
                  aria-label="能力名称"
                  value={nameDraft?.index === i ? nameDraft.value : termLabel(a.name, "ability.")}
                  onFocus={() => setNameDraft({ index: i, value: termLabel(a.name, "ability.") })}
                  onBlur={() => setNameDraft(null)}
                  onChange={(e) => {
                    setNameDraft({ index: i, value: e.target.value });
                    edit(i, "name", e.target.value);
                  }}
                />
                <button
                  className="icon-button"
                  aria-label={`移除能力${termLabel(a.name, "ability.")}`}
                  onClick={() => onChange(items.filter((_, n) => n !== i))}
                >
                  <Trash2 size={16} />
                </button>
              </header>
              <div className="form-grid">
                <label>
                  触发 / 代价
                  <textarea
                    rows={2}
                    value={a.trigger ?? ""}
                    onChange={(e) => edit(i, "trigger", e.target.value)}
                  />
                </label>
                <label>
                  相关素质
                  <select
                    value={a.quality ?? ""}
                    onChange={(e) => edit(i, "quality", e.target.value)}
                  >
                    <option value="">请选择</option>
                    {Object.entries(qualityNames).map(([k, v]) => (
                      <option value={k} key={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <span className="check-label">
                    <input
                      type="checkbox"
                      checked={!!a.practiced}
                      onChange={(e) => edit(i, "practiced", e.target.checked)}
                    />
                    已练习 Practiced
                  </span>
                </label>
                <label>
                  成功时
                  <textarea
                    rows={3}
                    value={a.onSuccess ?? ""}
                    onChange={(e) => edit(i, "onSuccess", e.target.value)}
                  />
                </label>
                <label>
                  失败时
                  <textarea
                    rows={3}
                    value={a.onFailure ?? ""}
                    onChange={(e) => edit(i, "onFailure", e.target.value)}
                  />
                </label>
                <label>
                  额外效果条件
                  <input
                    value={a.extraCondition ?? ""}
                    onChange={(e) => edit(i, "extraCondition", e.target.value)}
                    placeholder="例如：每个额外的 3"
                  />
                </label>
                <label>
                  页码 / 来源
                  <input
                    value={a.sourceReference ?? ""}
                    onChange={(e) => edit(i, "sourceReference", e.target.value)}
                    placeholder="PAGE # / 文档代码"
                  />
                </label>
                <label className="span-2">
                  额外效果
                  <textarea
                    rows={2}
                    value={a.extraEffect ?? ""}
                    onChange={(e) => edit(i, "extraEffect", e.target.value)}
                    placeholder="例如：每个额外的 3、每第三个 3…"
                  />
                </label>
                <label className="span-2">
                  能力问题 Q
                  <input
                    value={a.question ?? ""}
                    onChange={(e) => edit(i, "question", e.target.value)}
                  />
                </label>
              </div>
              <div className="answers">
                {(a.answers ?? []).map((answer: any, j: number) => (
                  <div key={j}>
                    <input
                      aria-label="答案"
                      value={answer.text}
                      placeholder="答案"
                      onChange={(e) =>
                        edit(
                          i,
                          "answers",
                          a.answers.map((v: any, n: number) =>
                            n === j ? { ...v, text: e.target.value } : v,
                          ),
                        )
                      }
                    />
                    <input
                      aria-label="解锁代码"
                      value={answer.code}
                      placeholder="代码"
                      onChange={(e) =>
                        edit(
                          i,
                          "answers",
                          a.answers.map((v: any, n: number) =>
                            n === j ? { ...v, code: e.target.value } : v,
                          ),
                        )
                      }
                    />
                    <label>
                      进度
                      <input
                        type="number"
                        min={0}
                        max={answer.capacity}
                        value={answer.progress}
                        onChange={(e) =>
                          edit(
                            i,
                            "answers",
                            a.answers.map((v: any, n: number) =>
                              n === j ? { ...v, progress: Number(e.target.value) } : v,
                            ),
                          )
                        }
                      />
                    </label>
                    <label>
                      格数
                      <input
                        type="number"
                        min={1}
                        max={30}
                        value={answer.capacity}
                        onChange={(e) =>
                          edit(
                            i,
                            "answers",
                            a.answers.map((v: any, n: number) =>
                              n === j
                                ? {
                                    ...v,
                                    capacity: Number(e.target.value),
                                    progress: Math.min(v.progress, Number(e.target.value)),
                                  }
                                : v,
                            ),
                          )
                        }
                      />
                    </label>
                    <button
                      className="icon-button"
                      aria-label="移除答案"
                      onClick={() =>
                        edit(
                          i,
                          "answers",
                          a.answers.filter((_: any, n: number) => n !== j),
                        )
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
              {(a.answers ?? []).length < 4 && (
                <button
                  className="inline-action"
                  onClick={() =>
                    edit(i, "answers", [
                      ...(a.answers ?? []),
                      { text: "", code: "", progress: 0, capacity: 3 },
                    ])
                  }
                >
                  ＋ 添加答案轨道
                </button>
              )}
            </section>
          ))}
        </div>
      )}
    </>
  );
}
function SupplyCards({ items, onChange }: { items: any[]; onChange: (v: any[]) => void }) {
  const edit = (i: number, key: string, value: any) =>
    onChange(items.map((a, n) => (n === i ? { ...a, [key]: value } : a)));
  return (
    <>
      <div className="section-title">
        <div>
          <h2>补给与工作 / 生活收益</h2>
          <p>机构批准的工具，以及您值得拥有的福利。</p>
        </div>
        <button
          className="button secondary small"
          onClick={() => onChange([...items, { id: ids(), name: "", effect: "", code: "" }])}
        >
          <Plus size={16} />
          新增补给
        </button>
      </div>
      <div className="supply-grid">
        {items.map((r, i) => (
          <section className="supply-card" key={r.id ?? i}>
            <header>
              <input
                aria-label="补给名称"
                placeholder="名称"
                value={r.name}
                onChange={(e) => edit(i, "name", e.target.value)}
              />
              <button
                className="icon-button"
                aria-label="移除补给"
                onClick={() => onChange(items.filter((_, n) => n !== i))}
              >
                <Trash2 size={15} />
              </button>
            </header>
            <label>
              页码 / 代码
              <input value={r.code ?? ""} onChange={(e) => edit(i, "code", e.target.value)} />
            </label>
            <label>
              效果
              <textarea
                rows={5}
                value={r.effect ?? ""}
                onChange={(e) => edit(i, "effect", e.target.value)}
              />
            </label>
            <label>
              剩余使用次数
              <input
                type="number"
                min={0}
                max={999}
                value={r.uses ?? ""}
                onChange={(e) =>
                  edit(i, "uses", e.target.value === "" ? undefined : Number(e.target.value))
                }
              />
            </label>
          </section>
        ))}
      </div>
      {!items.length && (
        <Empty title="尚无补给记录">使用“新增补给”登记职能装备或已取得的福利。</Empty>
      )}
    </>
  );
}
function Relationships({ items, onChange }: { items: any[]; onChange: (v: any[]) => void }) {
  const edit = (i: number, key: string, value: any) =>
    onChange(items.map((a, n) => (n === i ? { ...a, [key]: value } : a)));
  return (
    <>
      <div className="section-title">
        <div>
          <h2>关系矩阵</h2>
          <p>连接，是您与常人生活之间的锚点。</p>
        </div>
        <button
          className="button secondary small"
          onClick={() =>
            onChange([
              ...items,
              {
                id: ids(),
                name: "",
                playedBy: "",
                description: "",
                connection: items.length === 0 ? 6 : 3,
                networked: false,
                bonus: "",
                active: false,
              },
            ])
          }
        >
          <Plus size={16} />
          新增关系
        </button>
      </div>
      <div className="relationship-grid">
        {items.map((r, i) => (
          <section className="relationship-card" key={r.id}>
            <header>
              <span className="mini-arc reality">R</span>
              <input
                aria-label="关系名称"
                placeholder="关系名称"
                value={r.name}
                onChange={(e) => edit(i, "name", e.target.value)}
              />
              <button
                className="icon-button"
                aria-label="移除关系"
                onClick={() => onChange(items.filter((_, n) => n !== i))}
              >
                <Trash2 size={15} />
              </button>
            </header>
            <label>
              由谁扮演
              <input
                value={r.playedBy ?? ""}
                onChange={(e) => edit(i, "playedBy", e.target.value)}
                placeholder="另一名玩家或总经理"
              />
            </label>
            <label>
              描述
              <textarea
                rows={3}
                value={r.description ?? ""}
                onChange={(e) => edit(i, "description", e.target.value)}
              />
            </label>
            <span className="field-label">连接</span>
            <div className="connection-track">
              {Array.from({ length: 10 }, (_, v) => (
                <button
                  key={v}
                  className={r.connection === v ? "selected" : ""}
                  onClick={() => edit(i, "connection", v)}
                >
                  {v}
                </button>
              ))}
            </div>
            <label>
              连接奖励
              <textarea
                rows={2}
                value={r.bonus ?? ""}
                onChange={(e) => edit(i, "bonus", e.target.value)}
              />
            </label>
            <div className="check-row">
              <label>
                <input
                  type="checkbox"
                  checked={!!r.networked}
                  onChange={(e) => edit(i, "networked", e.target.checked)}
                />
                加入关系网
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={!!r.active}
                  onChange={(e) => edit(i, "active", e.target.checked)}
                />
                奖励生效
              </label>
            </div>
          </section>
        ))}
      </div>
      {!items.length && (
        <Empty title="尚未建立关系">初始建立三段核心关系，连接分别为 6、3、3。</Empty>
      )}
    </>
  );
}
export function CharacterEditor({ own = false }: { own?: boolean } = {}) {
  const { id } = useParams();
  const { user } = useEmployee();
  const gm = !own && user?.role === "gm" && !!id;
  const resource = useResource<any>(gm ? `/ta/gm/characters/${id}` : "/ta/characters/me");
  const catalog = useResource<Catalog>("/ta/catalog");
  const [form, setForm] = useState<any>(null);
  const [tab, setTab] = useState("identity");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [dirty, setDirty] = useState(false);
  const [qaChoices, setQaChoices] = useState([0, 0, 0]);
  const [pendingAnomaly, setPendingAnomaly] = useState<string | null>(null);
  useEffect(() => {
    if (resource.data) {
      setForm(structuredClone(resource.data));
      setDirty(false);
    }
  }, [resource.data]);
  const edit = (key: string, value: any) => {
    setForm((f: any) => ({ ...f, [key]: value }));
    setDirty(true);
    setSuccess("");
  };
  async function save() {
    setBusy(true);
    setError("");
    setSuccess("");
    const payload: any = { version: form.version };
    for (const key of editable)
      if (
        form[key] !== undefined &&
        (gm || !gmFields.includes(key)) &&
        JSON.stringify(form[key]) !== JSON.stringify(resource.data?.[key])
      )
        payload[key] = form[key];
    try {
      const saved = await taPatch(gm ? `/gm/characters/${id}` : "/characters/me", payload);
      resource.setData(saved);
      setSuccess("档案已保存。");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function portrait(file?: File) {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const media = await upload(file, "portrait", undefined, gm ? form.ownerId : undefined);
      edit("portraitMediaId", media.id);
      setSuccess("立绘已上传，请保存档案。");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function selectAnomaly(next: string, confirmed = false) {
    const selected = catalog.data?.anomalies.find((a) => a.id === next);
    if (next && (!selected || selected.abilities.some((a) => !a.template))) {
      setError("初始能力模板尚未载入，请刷新页面后重试。");
      return;
    }
    if (!confirmed && resource.data?.abilities?.length) {
      setPendingAnomaly(next);
      return;
    }
    setForm((f: any) => ({
      ...f,
      anomaly: next,
      abilities: next ? initialAbilityCards(selected) : [],
    }));
    setDirty(true);
    setError("");
    setSuccess(
      next ? "已自动填入对应的三项初始能力，请保存档案。" : "已清除异常共鸣选择，请保存档案。",
    );
    setPendingAnomaly(null);
  }
  useEffect(() => {
    if (!form?.anomaly || form.abilities?.length) return;
    const selected = catalog.data?.anomalies.find((a) => a.id === form.anomaly);
    if (!selected || selected.abilities.some((a) => !a.template)) return;
    setForm((f: any) =>
      f?.anomaly === selected.id && !f.abilities?.length
        ? { ...f, abilities: initialAbilityCards(selected) }
        : f,
    );
    setDirty(true);
  }, [catalog.data, form?.anomaly, form?.abilities?.length]);
  function applyQA() {
    const comp = catalog.data?.competencies.find((c) => c.id === form.competency);
    if (!comp) return;
    const qualities = Object.fromEntries(
      Object.keys(qualityNames).map((q) => [q, { current: 0, max: 0 }]),
    );
    comp.qa_choices.forEach((pair, i) => {
      qualities[pair[qaChoices[i]]].max += 3;
      qualities[pair[qaChoices[i]]].current += 3;
    });
    edit("qualities", qualities);
  }
  if (resource.loading || catalog.loading || (!form && !resource.error))
    return <Loading label="正在调取员工档案…" />;
  if (resource.error || !form)
    return (
      <Notice>
        {resource.error || "档案暂不可用"}
        <button className="inline-action" onClick={() => resource.reload()}>
          重试
        </button>
      </Notice>
    );
  const text = (key: string, label: string, rows?: number) => (
    <label>
      {label}
      {rows ? (
        <textarea rows={rows} value={form[key] ?? ""} onChange={(e) => edit(key, e.target.value)} />
      ) : (
        <input
          value={form[key] ?? ""}
          disabled={!gm && gmFields.includes(key)}
          onChange={(e) => edit(key, e.target.value)}
          maxLength={key === "name" ? 80 : 500}
        />
      )}
    </label>
  );
  return (
    <>
      {gm && (
        <Link className="back-link" to="/gm/characters">
          <ArrowLeft size={15} />
          返回档案书架
        </Link>
      )}
      <PageHeading
        overline={`特工档案 / ${form.codename || "待登记"}`}
        title={gm ? `${form.name}的特工档案` : "每个独特的您，只有一份档案。"}
      >
        <button className="button primary" onClick={save} disabled={busy || !dirty}>
          <Save size={17} />
          {busy ? "正在保存…" : "保存档案"}
        </button>
      </PageHeading>
      {error && <Notice>{error}</Notice>}
      {catalog.error && <Notice>{catalog.error}</Notice>}
      {success && <Notice kind="success">{success}</Notice>}
      <div className="card-tabs tabs">
        {[
          ["identity", "基础档案"],
          ["abilities", "异常能力"],
          ["supplies", "补给与收益"],
          ["relationships", "关系矩阵"],
          ["growth", "工作 / 生活"],
          ["custom", "自定义轨道"],
        ].map(([v, l]) => (
          <button key={v} className={tab === v ? "active" : ""} onClick={() => setTab(v)}>
            {l}
          </button>
        ))}
      </div>
      <div className="character-paper">
        {pendingAnomaly !== null && (
          <Modal title="切换异常共鸣" onClose={() => setPendingAnomaly(null)}>
            <p>
              确认后，将以所选异常共鸣的三项初始能力替换当前能力列表，包括已填写内容与能力成长进度。保存档案后生效。
            </p>
            <div className="form-actions">
              <button className="button secondary" onClick={() => setPendingAnomaly(null)}>
                保留当前能力
              </button>
              <button
                className="button primary"
                onClick={() => selectAnomaly(pendingAnomaly, true)}
              >
                确认切换并载入能力
              </button>
            </div>
          </Modal>
        )}
        {tab === "identity" && (
          <>
            <div className="character-top">
              <div className="portrait-block">
                <MediaImage id={form.portraitMediaId} alt={`${form.name}立绘`} />
                <label className="button secondary small">
                  <Upload size={15} />
                  上传角色立绘
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    hidden
                    disabled={busy}
                    onChange={(e) => portrait(e.target.files?.[0])}
                  />
                </label>
              </div>
              <div className="identity-fields">
                <div className="form-grid">
                  {text("name", "角色名")}
                  {text("codename", "代号")}
                  {text("pronouns", "代词")}
                  {text("agencyTitle", "特工职称")}
                </div>
                <div className="standing">
                  <span>特工信誉</span>
                  <b>{form.agencyStanding || standings[Math.min(form.demerits, 10)]}</b>
                </div>
                <div className="arc-selectors">
                  {[
                    ["anomaly", "A", "异常共鸣", "anomalies"],
                    ["reality", "R", "现实身份", "realities"],
                    ["competency", "C", "公司职能", "competencies"],
                  ].map(([key, letter, title, collection]) => (
                    <label className={`arc-selector ${key}`} key={key}>
                      <span className={`mini-arc ${key}`}>{letter}</span>
                      <span>
                        {title}
                        <select
                          value={form[key] ?? ""}
                          onChange={(e) =>
                            key === "anomaly"
                              ? selectAnomaly(e.target.value)
                              : edit(key, e.target.value)
                          }
                        >
                          <option value="">尚未选择</option>
                          {((catalog.data?.[collection as keyof Catalog] as any[]) ?? []).map(
                            (c) => (
                              <option value={c.id} key={c.id}>
                                {c.zh} / {c.en}
                              </option>
                            ),
                          )}
                        </select>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
            <div className="metric-inputs">
              {[
                ["commendations", "嘉奖"],
                ["demerits", "处分"],
                ["additionalBurnout", "额外力竭"],
              ].map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    type="number"
                    min={key === "commendations" ? -999999 : 0}
                    max={key === "additionalBurnout" ? 100 : 999999}
                    value={form[key]}
                    disabled={!gm}
                    onChange={(e) => edit(key, Number(e.target.value))}
                  />
                </label>
              ))}
            </div>
            <div className="character-body">
              <section className="character-rules">
                {text("realityTrigger", "现实触发", 3)}
                {text("burnoutRelease", "力竭释放", 3)}
                {text("primeDirective", "最高原则", 3)}
                <label>
                  授权行为（每行一项，最多三项）
                  <textarea
                    rows={4}
                    value={(form.sanctionedBehaviors ?? []).join("\n")}
                    onChange={(e) =>
                      edit("sanctionedBehaviors", e.target.value.split("\n").slice(0, 3))
                    }
                  />
                </label>
                <div className="initial-setup">
                  <h3>初始 ARC 登记</h3>
                  <p>
                    选择异常共鸣后，系统自动填入三项完整初始能力。首次建卡还需分配初始 9 点 QA。
                  </p>
                  {form.competency &&
                    catalog.data?.competencies
                      .find((c) => c.id === form.competency)
                      ?.qa_choices.map((pair, i) => (
                        <label key={`${form.competency}-${i}`}>
                          自我评估 {i + 1}
                          <select
                            value={qaChoices[i]}
                            onChange={(e) =>
                              setQaChoices((v) =>
                                v.map((n, j) => (j === i ? Number(e.target.value) : n)),
                              )
                            }
                          >
                            {pair.map((q, n) => (
                              <option value={n} key={q}>
                                {qualityNames[q]} +3
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                  <button
                    className="button secondary small"
                    disabled={
                      !form.competency ||
                      (!gm &&
                        Object.values(resource.data?.qualities ?? {}).some((q: any) => q.max > 0))
                    }
                    onClick={applyQA}
                  >
                    应用初始 QA 分配
                  </button>
                </div>
              </section>
              <section className="qa-section">
                <h2>
                  素质保证 <span>QA</span>
                </h2>
                <div className="qa-legend">
                  <span>当前可用</span>
                  <span>上限 MAX</span>
                </div>
                {Object.entries(qualityNames).map(([q, label]) => {
                  const budget = form.qualities?.[q] ?? { current: 0, max: 0 };
                  return (
                    <div className="qa-row" key={q}>
                      <span>
                        {label}
                        <small>{q.toUpperCase()}</small>
                      </span>
                      <div className="qa-dots">
                        {Array.from({ length: 9 }, (_, n) => (
                          <button
                            key={n}
                            disabled={n >= budget.max || !gm}
                            className={n < budget.current ? "filled" : ""}
                            aria-label={`${label}当前 ${n + 1}`}
                            onClick={() =>
                              edit("qualities", {
                                ...form.qualities,
                                [q]: { ...budget, current: budget.current === n + 1 ? n : n + 1 },
                              })
                            }
                          >
                            ▲
                          </button>
                        ))}
                      </div>
                      <input
                        type="number"
                        aria-label={`${label}上限`}
                        min={0}
                        max={9}
                        value={budget.max}
                        disabled={!gm}
                        onChange={(e) => {
                          const max = Math.min(9, Math.max(0, Number(e.target.value)));
                          edit("qualities", {
                            ...form.qualities,
                            [q]: { max, current: Math.min(max, budget.current) },
                          });
                        }}
                      />
                    </div>
                  );
                })}
                <p className="muted">
                  QA 为零时，该素质处于力竭。点击三角标记可更新当前值，上限独立保存。
                </p>
              </section>
            </div>
            <div className="form-grid onboarding-fields">
              {text("agencyStanding", "特工信誉（管理层核定）")}
              {text("appearance", "外观与能力表现", 3)}
              {text("notes", "档案备注", 3)}
            </div>
          </>
        )}
        {tab === "abilities" && (
          <AbilityCards items={form.abilities ?? []} onChange={(v) => edit("abilities", v)} />
        )}{" "}
        {tab === "supplies" && (
          <SupplyCards items={form.requisitions ?? []} onChange={(v) => edit("requisitions", v)} />
        )}{" "}
        {tab === "relationships" && (
          <Relationships
            items={form.relationships ?? []}
            onChange={(v) => edit("relationships", v)}
          />
        )}{" "}
        {tab === "growth" && (
          <>
            <div className="growth-counts">
              <label>
                MVP 获得次数
                <input
                  type="number"
                  min={0}
                  max={999}
                  value={form.mvpCount ?? 0}
                  disabled={!gm}
                  onChange={(e) => edit("mvpCount", Number(e.target.value))}
                />
              </label>
              <label>
                观察期次数
                <input
                  type="number"
                  min={0}
                  max={999}
                  value={form.probationCount ?? 0}
                  disabled={!gm}
                  onChange={(e) => edit("probationCount", Number(e.target.value))}
                />
              </label>
            </div>
            {!gm && (
              <Notice kind="info">
                普通成长由您在 GM 分配的幕间时间内选择；轨道奖励与资源收益由总经理核定。
              </Notice>
            )}
            <Suspense fallback={<Loading label="正在载入成长文档…" />}>
              <WorkLifeDocuments
                value={form.workLife}
                timeBudget={form.timeBudget ?? 0}
                timeSpent={form.timeSpent ?? 0}
                readOnly={!gm}
                onChange={(v) => edit("workLife", v)}
                characterId={id}
                version={form.version}
                dirty={dirty}
                onReloadCard={resource.reload}
                permissions={form.unlockedCodes ?? ["A1"]}
                onPermissionsChange={(v) => edit("unlockedCodes", v)}
              />
            </Suspense>
          </>
        )}{" "}
        {tab === "custom" && (
          <>
            <div className="section-title">
              <div>
                <h2>自定义轨道</h2>
                <p>为个人目标或分部事项登记额外进度。</p>
              </div>
              <button
                className="button secondary small"
                onClick={() =>
                  edit("customTracks", [
                    ...(form.customTracks ?? []),
                    { id: ids(), name: "新轨道", capacity: 15, value: 0 },
                  ])
                }
              >
                <Plus size={16} />
                新增轨道
              </button>
            </div>
            {(form.customTracks ?? []).map((t: any, i: number) => (
              <div className="custom-track" key={t.id}>
                <div>
                  <input
                    aria-label="轨道名称"
                    value={t.name}
                    onChange={(e) =>
                      edit(
                        "customTracks",
                        form.customTracks.map((v: any, n: number) =>
                          n === i ? { ...v, name: e.target.value } : v,
                        ),
                      )
                    }
                  />
                  <label>
                    格数
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={t.capacity}
                      onChange={(e) =>
                        edit(
                          "customTracks",
                          form.customTracks.map((v: any, n: number) =>
                            n === i
                              ? {
                                  ...v,
                                  capacity: Number(e.target.value),
                                  value: Math.min(v.value, Number(e.target.value)),
                                }
                              : v,
                          ),
                        )
                      }
                    />
                  </label>
                  <label>
                    已完成
                    <input
                      type="number"
                      min={0}
                      max={t.capacity}
                      value={t.value}
                      onChange={(e) =>
                        edit(
                          "customTracks",
                          form.customTracks.map((v: any, n: number) =>
                            n === i ? { ...v, value: Number(e.target.value) } : v,
                          ),
                        )
                      }
                    />
                  </label>
                  <button
                    className="icon-button"
                    aria-label="移除自定义轨道"
                    onClick={() =>
                      edit(
                        "customTracks",
                        form.customTracks.filter((_: any, n: number) => n !== i),
                      )
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
                <div className="custom-track-boxes">
                  {Array.from({ length: Math.min(30, Math.max(1, t.capacity)) }, (_, n) => (
                    <button
                      className={n < t.value ? "filled" : ""}
                      key={n}
                      onClick={() =>
                        edit(
                          "customTracks",
                          form.customTracks.map((v: any, j: number) =>
                            j === i ? { ...v, value: t.value === n + 1 ? n : n + 1 } : v,
                          ),
                        )
                      }
                    >
                      {n + 1}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {!(form.customTracks ?? []).length && (
              <Empty title="尚无额外轨道">可添加 15 格或 30 格目标轨道，并记录进度。</Empty>
            )}
            <CustomCounters
              items={form.customCounters ?? []}
              onChange={(v) => edit("customCounters", v)}
            />
          </>
        )}
        <div className="card-save-bar">
          <span>
            {dirty ? (
              "您有尚未保存的修改。"
            ) : (
              <>
                {" "}
                <Check size={14} /> 当前档案已保存
              </>
            )}
          </span>
          <button className="button primary small" disabled={!dirty || busy} onClick={save}>
            <Save size={16} />
            {busy ? "保存中…" : "保存修改"}
          </button>
        </div>
      </div>
    </>
  );
}
