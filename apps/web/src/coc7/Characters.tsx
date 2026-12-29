import { SheetSections, emptySheet } from "./SheetSections";
import { MythosLibrary } from "./MythosLibrary";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Dices,
  FileUp,
  Plus,
  Save,
  Search,
  UserRound,
} from "lucide-react";
import { useAuth } from "../Auth";
import { api, patch, post } from "../api";
import { clearDraft, useDraftBusy, useDraftRef, useDraftScope, useDraftState } from "../drafts";
import {
  CocDraftNotice,
  CocError,
  CocModal,
  OccupationOptions,
  SkillCheckList,
  occupationLabel,
  occupationSource,
  skillName,
  statNote,
  useCoc,
} from "./shared";
import { DossierAvatar, PortraitEditor, uploadPortrait } from "./portrait";
import type { Card, Catalog, ImportPreview, Profile, Skill, Stats, Scenario } from "./types";
import { cardOrigin } from "./types";
import { HistoryFilters, HistoryPager } from "./History";
import { useHistoryPage } from "./useHistory";
import { applyTemplate, selectionFits, toggleOccupation, occupationVersion } from "./occupation";
import { usePlatform } from "../platform/PlatformProvider";
import { RevisionConfirm, RevisionNotice, revisionApplicant } from "./Enrollment";

const defaultProfile = (): Profile => ({
  name: "",
  age: 25,
  gender: "",
  era: "1920年代",
  residence: "",
  birthplace: "",
  occupationId: "occ-2",
  occupationTitle: "",
  occupationSkills: [],
  skills: [],
  backstory: "",
  possessions: "",
  ...emptySheet(),
});
const total = (stats: Stats) => Object.values(stats).reduce((n, v) => n + v, 0);
export function CocCharacters() {
  const { user } = useAuth();
  const history = useHistoryPage<Card>("characters");
  const [importOpen, setImportOpen] = useState(false);
  return (
    <>
      <div className="abyss-page-title">
        <div>
          <small>THE NAMES WE REMEMBER</small>
          <h1>{user?.role === "gm" ? "调查员档案室" : "我的调查员"}</h1>
          <p>
            {user?.role === "gm"
              ? "查看全部玩家的调查员，核对角色资料并管理当前状态。"
              : "每次调查，一段不同的人生。你可以持有多份人物档案。"}
          </p>
        </div>
        <div className="abyss-actions">
          {user?.role === "gm" && <Link to="/coc/scenarios">前往剧本管理 NPC</Link>}
          <button onClick={() => setImportOpen(true)}>
            <FileUp size={17} />
            导入人物卡
          </button>
          <Link className="abyss-primary" to="/coc/characters/new">
            <Plus size={17} />
            新建调查员
          </Link>
        </div>
      </div>
      <HistoryFilters history={history} />
      <div className="abyss-card-grid">
        {history.items?.map((c) => (
          <Link className="abyss-dossier" to={"/coc/characters/" + c.id} key={c.id}>
            <div className="abyss-dossier-top">
              <span>PERSONNEL FILE</span>
              <span>{c.id.slice(0, 6).toUpperCase()}</span>
            </div>
            <DossierAvatar card={c} />
            <h2>{c.profile.name}</h2>
            <p>
              {occupationLabel(c) && <>{occupationLabel(c)} · </>}
              {c.profile.age} 岁 · {c.profile.era}
            </p>
            <div className="abyss-dossier-stats">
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
                幸运 <b>{c.resources.luck}</b>
              </span>
            </div>
            <footer>
              <span>
                {cardOrigin(c)}
                {c.provenance === "xlsx_self_declared"
                  ? c.method === "random"
                    ? " / 随机"
                    : " / 购点"
                  : ""}
              </span>
              <ArrowUpRight size={18} />
            </footer>
            {user?.role === "gm" && <small className="abyss-owner">玩家：{c.ownerName}</small>}
          </Link>
        ))}
        {history.items?.length === 0 && (
          <div className="abyss-empty">
            <BookIcon />
            <h3>{history.filtered ? "没有符合条件的调查员" : "档案架仍是空的"}</h3>
            <p>
              {history.filtered
                ? "请调整筛选条件或返回首页。"
                : "创建调查员，或导入已有的 Excel 人物卡。"}
            </p>
          </div>
        )}
      </div>
      <HistoryPager history={history} />
      {importOpen && (
        <ImportCard
          close={() => setImportOpen(false)}
          saved={() => {
            setImportOpen(false);
            history.restart();
          }}
        />
      )}
    </>
  );
}
function BookIcon() {
  return <UserRound size={32} />;
}
function ImportCard({ close, saved }: { close: () => void; saved: () => void }) {
  const { data: catalog } = useCoc<Catalog>("/catalog");
  const scope = useDraftScope("coc-import");
  const [preview, setPreview] = useDraftState<ImportPreview | null>(scope, "preview", null),
    [draft, setDraft] = useDraftState<Record<string, string>>(scope, "draft", {}),
    [name, setName] = useDraftState(scope, "name", ""),
    [method, setMethod] = useDraftState(scope, "method", ""),
    latestUpload = useDraftRef(scope, "upload", ""),
    [trust, setTrust] = useState(false),
    [reading, setReading] = useState(false),
    [sending, setSending] = useDraftBusy(scope),
    [checking, setChecking] = useState(false),
    [fillError, setFillError] = useState(""),
    [error, setError] = useState("");
  const missing = preview?.missing ?? [];
  const field = (key: string) => missing.find((f) => f.field === key);
  const pending = missing.filter((f) => f.required && f.value === null);
  function show(p: ImportPreview) {
    setPreview(p);
    setDraft(
      Object.fromEntries(
        (p.missing ?? []).map((f) => [f.field, f.value === null ? "" : String(f.value)]),
      ),
    );
  }
  /** A recheck only applies to the preview it was asked about. */
  function refresh(p: ImportPreview) {
    setPreview((previous) => (previous?.id === p.id ? p : previous));
  }
  async function upload(file: File) {
    setReading(true);
    setError("");
    const id = crypto.randomUUID();
    latestUpload.current = id;
    try {
      const data = new FormData();
      data.append("file", file);
      // Opt in: blanks come back as fields to fill in instead of rejecting the file.
      const p = await api<ImportPreview>("/coc7/imports?allowMissing=true", {
        method: "POST",
        body: data,
      });
      // Closed and reopened meanwhile: a newer upload, or starting over, wins.
      if (latestUpload.current !== id) return;
      show(p);
      setName(p.profile.name);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      if (latestUpload.current === id) latestUpload.current = "";
      setReading(false);
    }
  }
  /** Draft text → request values; integers are checked here, ranges on the server. */
  function values(keys: string[]) {
    const out: Record<string, number | string | null> = {};
    for (const key of keys) {
      const f = field(key),
        text = (draft[key] ?? "").trim();
      if (!f) continue;
      if (!text) out[key] = null;
      else if (f.kind === "occupation") out[key] = text;
      else if (/^\d+$/.test(text) && Number(text) >= (f.min ?? 0) && Number(text) <= (f.max ?? 999))
        out[key] = Number(text);
      else throw new Error(`${f.label}须为 ${f.min}–${f.max} 的整数。`);
    }
    return out;
  }
  async function fill(keys: string[]) {
    if (!preview) return;
    setFillError("");
    let body;
    try {
      body = values(keys);
    } catch (e) {
      setFillError((e as Error).message);
      return;
    }
    // Skip the request when nothing changed since the last server round trip.
    if (keys.every((k) => (body[k] ?? null) === (field(k)?.value ?? null))) return;
    setChecking(true);
    try {
      refresh(await patch<ImportPreview>("/coc7/imports/" + preview.id, { values: body }));
    } catch (e) {
      setFillError((e as Error).message);
    } finally {
      setChecking(false);
    }
  }
  async function confirm(e: FormEvent) {
    e.preventDefault();
    if (!preview) return;
    setSending(true);
    setError("");
    try {
      await post("/coc7/imports/" + preview.id + "/confirm", {
        name,
        method,
        trustDeclaration: trust,
        ...(missing.length ? { values: values(missing.map((f) => f.field)) } : {}),
      });
      clearDraft(scope);
      saved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }
  const busy = reading || sending;
  const stats = preview?.stats;
  const statPending = (k: string) => field(k)?.value === null;
  const allocated = (preview?.profile.skills ?? []).filter(
    (s) => s.occupation || s.personal || s.growth || !catalog?.skills.some((d) => d.id === s.id),
  );
  const flagged = new Set(
    (preview?.skillChecks ?? []).filter((c) => c.level === "error").flatMap((c) => c.skillIds),
  );
  return (
    <CocModal
      title="从表格导入调查员"
      close={() => {
        if (!sending) close();
      }}
      wide
    >
      <CocDraftNotice scope={scope} locked={sending} />
      <p className="abyss-muted">
        支持 COC七版半自动人物卡 v1.9.5（移动端）、规则空白卡 18.11.1、CY23 Plus Final、洛版
        v10，以及其他带 .st 骰娘指令的 .xlsx 人物卡，最大 4 MB。请先在 Excel/WPS
        中填写并重新计算保存；表格缺少的数值可以在导入时手动补填。
      </p>
      {!preview || !catalog ? (
        <label className="abyss-upload">
          <FileUp size={30} />
          <span>{busy ? "正在阅读人物卡…" : "选择 .xlsx 人物卡"}</span>
          <input
            aria-label="上传 Excel 人物卡"
            type="file"
            accept=".xlsx"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              // Clear the selection so a corrected file with the same name can be picked again.
              e.target.value = "";
              if (f) void upload(f);
            }}
          />
        </label>
      ) : (
        <form onSubmit={confirm}>
          <div className="abyss-import-summary">
            {preview.template && (
              <span>
                模板 <b>{preview.template}</b>
              </span>
            )}
            <span>
              八项属性合计{" "}
              <b>{catalog.statKeys.some(statPending) ? "待补填" : total(preview.stats)}</b>
            </span>
            <span>
              职业{" "}
              <b>
                {[
                  preview.profile.occupationTitle,
                  field("occupationId")?.value === null
                    ? "技能点职业待选择"
                    : catalog.occupations.find((o) => o.id === preview.profile.occupationId)?.name,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </b>
            </span>
            <span>
              已分配技能 <b>{allocated.length}</b>
            </span>
            <span>
              幸运 <b>{field("luck")?.value === null ? "待补填" : preview.luck}</b>
            </span>
          </div>
          {missing.length > 0 && (
            <section className="abyss-import-missing" aria-label="表格缺少的数值">
              <h4>
                表格缺少的数值
                <b className={pending.length ? "bad" : "ok"}>
                  {pending.length ? `还需补填 ${pending.length} 项` : "已补齐"}
                </b>
              </h4>
              <p className="abyss-muted">
                以下数值表格没有提供或无法使用，请手动填写（*
                为必填）。补填的数值会注明给守密人核对。
              </p>
              <div className="abyss-fill-grid">
                {missing.map((f) => (
                  <label
                    key={f.field}
                    className={f.required && f.value === null ? "pending" : undefined}
                  >
                    <span>
                      {f.label}
                      {f.required ? " *" : "（可选）"}
                    </span>
                    {f.kind === "occupation" ? (
                      <select
                        value={draft[f.field] ?? ""}
                        disabled={checking}
                        onChange={(e) => {
                          const v = e.target.value;
                          setDraft((d) => ({ ...d, [f.field]: v }));
                          setFillError("");
                          setChecking(true);
                          patch<ImportPreview>("/coc7/imports/" + preview.id, {
                            values: { [f.field]: v || null },
                          })
                            .then(refresh)
                            .catch((err) => setFillError((err as Error).message))
                            .finally(() => setChecking(false));
                        }}
                      >
                        <option value="">请选择职业</option>
                        <OccupationOptions catalog={catalog} />
                      </select>
                    ) : (
                      <input
                        inputMode="numeric"
                        aria-describedby={"fill-hint-" + f.field}
                        placeholder={
                          f.required
                            ? `${f.min}–${f.max}`
                            : `留空：${preview.resources[f.field as "hp" | "mp" | "san"] || "按属性计算"}`
                        }
                        value={draft[f.field] ?? ""}
                        onChange={(e) => setDraft((d) => ({ ...d, [f.field]: e.target.value }))}
                        onBlur={() => void fill([f.field])}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void fill([f.field]);
                          }
                        }}
                      />
                    )}
                    <small id={"fill-hint-" + f.field}>{f.hint}</small>
                  </label>
                ))}
              </div>
              <CocError error={fillError} />
            </section>
          )}
          <div className="abyss-stat-grid">
            {catalog.statKeys.map((k) => (
              <div key={k} className={statPending(k) ? "pending" : undefined}>
                <small>
                  {k}
                  {field(k) && !statPending(k) ? " · 手动补填" : ""}
                </small>
                <strong>{statPending(k) ? "待填" : stats?.[k]}</strong>
              </div>
            ))}
          </div>
          <SkillCheckList checks={preview.skillChecks ?? []} />
          {checking && <p className="abyss-muted">正在重新检查…</p>}
          {allocated.length > 0 && (
            <details className="abyss-import-skills" open={flagged.size > 0}>
              <summary>查看导入的技能（{allocated.length} 项已分配或自设）</summary>
              <div className="abyss-sheet-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>技能</th>
                      <th>初始</th>
                      <th>职业</th>
                      <th>兴趣</th>
                      <th>成长</th>
                      <th>成功率</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allocated.map((s) => (
                      <tr key={s.id} className={flagged.has(s.id) ? "flagged" : undefined}>
                        <td>{skillName(s, catalog)}</td>
                        <td>{s.base ?? "—"}</td>
                        <td>{s.occupation || ""}</td>
                        <td>{s.personal || ""}</td>
                        <td>{s.growth || ""}</td>
                        <td>{(s.base ?? 0) + s.occupation + s.personal + s.growth}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
          <label>
            调查员姓名{!preview.profile.name && "（表格未填写，请输入）"}
            <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <fieldset>
            <legend>请如实声明这张人物卡的属性来源</legend>
            <label className="abyss-check">
              <input
                type="radio"
                required
                name="origin"
                value="random"
                checked={method === "random"}
                onChange={(e) => setMethod(e.target.value)}
              />
              随机属性卡
            </label>
            <label className="abyss-check">
              <input
                type="radio"
                name="origin"
                value="point_buy"
                checked={method === "point_buy"}
                onChange={(e) => setMethod(e.target.value)}
              />
              购点／手动属性卡
            </label>
          </fieldset>
          {preview.warnings.map((w: string) => (
            <p className="abyss-muted" key={w}>
              {w}
            </p>
          ))}
          <label className="abyss-check">
            <input
              type="checkbox"
              checked={trust}
              onChange={(e) => setTrust(e.target.checked)}
              required
            />
            我确认以上来源声明属实，并同意交由守密人核对人物卡。
          </label>
          {pending.length > 0 && (
            <p className="abyss-error" role="note">
              还需补填：{pending.map((f) => f.label).join("、")}。
            </p>
          )}
          <button
            className="abyss-primary"
            disabled={
              busy || checking || !trust || !method || pending.some((f) => !draft[f.field]?.trim())
            }
          >
            <Check size={17} />
            {busy ? "正在收录…" : "确认导入"}
          </button>
        </form>
      )}
      <CocError error={error} />
    </CocModal>
  );
}
export function CocCharacterEditor() {
  const { id } = useParams();
  const { sessionGen } = useAuth();
  const [params] = useSearchParams();
  const { data: catalog, error: catalogError } = useCoc<Catalog>("/catalog");
  return catalog ? (
    <CharacterForm key={`${sessionGen}:${id ?? "new"}:${params}`} catalog={catalog} id={id} />
  ) : (
    <CocError error={catalogError} />
  );
}
function CharacterForm({ catalog, id }: { catalog: Catalog; id?: string }) {
  const { user, meLoaded } = useAuth(),
    navigate = useNavigate();
  const { moduleById } = usePlatform();
  const enrollment = moduleById("coc7")?.capabilities.includes("coc7.enrollment-v1");
  const [searchParams] = useSearchParams();
  const revise = searchParams.get("revise");
  const [confirmRevision, setConfirmRevision] = useState(false);
  const [card, setCard] = useState<Card | null>(null),
    [profile, setProfile] = useState<Profile>(() =>
      applyTemplate(defaultProfile(), catalog.occupations.find((o) => o.id === "occ-2")!.template),
    ),
    [method, setMethod] = useState<"random" | "point_buy">("random"),
    [batch, setBatch] = useState<any>(null),
    [choice, setChoice] = useState(0),
    [manual, setManual] = useState<Stats>(Object.fromEntries(catalog.statKeys.map((k) => [k, 50]))),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [skillSearch, setSkillSearch] = useState(""),
    [resourceOpen, setResourceOpen] = useState(false),
    [notice, setNotice] = useState(""),
    [pendingPortrait, setPendingPortrait] = useState<Blob | null>(null),
    [portraitBusy, setPortraitBusy] = useState(false),
    [scenario, setScenario] = useState<Scenario | null>(null);
  useEffect(() => {
    let live = true;
    if (id)
      api<Card>("/coc7/characters/" + id)
        .then((c) => {
          if (live) {
            setCard(c);
            setProfile(c.profile);
            setMethod(c.method);
          }
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    const scenarioId = revise ?? searchParams.get("scenario");
    if (scenarioId)
      api<Scenario>("/coc7/scenarios/" + encodeURIComponent(scenarioId), { cache: "no-store" })
        .then((s) => {
          if (!live) return;
          if (s.id !== scenarioId || s.status !== "recruiting") {
            if (revise !== null) setError("退改链接已失效，请返回剧本查看最新审核状态。");
            return;
          }
          setScenario(s);
          if (!id) setProfile((p) => ({ ...p, era: s.era }));
        })
        .catch((e) => {
          if (live && revise !== null) setError(e.message);
        });
    return () => {
      live = false;
    };
  }, [id, searchParams, revise]);
  const stats = card?.stats ?? (method === "random" ? batch?.sets[choice]?.stats : manual);
  const occupation = catalog.occupations.find((o) => o.id === profile.occupationId)!;
  const occupationMax =
    card && card.profile.occupationId === profile.occupationId
      ? card.budget.occupationMax
      : stats
        ? stats.EDU * occupation.factor +
          (occupation.secondary.length
            ? Math.max(...occupation.secondary.map((k) => stats[k])) * 2
            : 0)
        : 0;
  const personalMax = (stats?.INT ?? 0) * 2;
  const used = profile.skills.reduce(
    (p, s) => ({
      occupation: p.occupation + s.occupation,
      personal: p.personal + s.personal,
    }),
    { occupation: 0, personal: 0 },
  );
  const imported = card?.provenance === "xlsx_self_declared";
  const applicant =
    enrollment && meLoaded && scenario && card && revise
      ? revisionApplicant(scenario, card, user?.id, searchParams)
      : undefined;
  const locked = !applicant && !!card?.editAccess?.enrolled && user?.role !== "gm";
  const template = occupation.template;
  const templateActive = !imported && profile.occupationTemplateVersion === occupationVersion;
  // Use the saved, resolved skills (including defaults), never the editable draft, for locks.
  const specialtyLocks = new Map(
    card?.skills
      .filter((s) => s.growth > 0 || card.masteredSkills?.includes(s.id))
      .map((s) => [s.id, s.specialty]),
  );
  function applyOccupationChange(next: Profile) {
    // Both applying a template and checking a choice can replace a specialty automatically.
    // Refuse the whole change before it resets any existing point allocations.
    setNotice("");
    for (const s of catalog.skills) {
      if (!s.specialty || !specialtyLocks.has(s.id)) continue;
      const current = specialtyLocks.get(s.id);
      const proposed =
        next.skills.find((row) => row.id === s.id)?.specialty || s.defaultSpecialty || "";
      if (proposed !== current) {
        setError(
          `「${s.name}${current || "未填写专长"}」已有成长或精通记录，不能改为「${proposed}」。已保留原有职业和点数。`,
        );
        return;
      }
    }
    setError("");
    setProfile(next);
  }
  const update = <K extends keyof Profile>(key: K, value: Profile[K]) =>
    setProfile((p) => ({ ...p, [key]: value }));
  const skillUpdate = (id: string, key: keyof Skill, value: string | number) =>
    setProfile((p) => {
      const list = [...p.skills],
        i = list.findIndex((s) => s.id === id);
      const s = i < 0 ? { id, specialty: "", occupation: 0, personal: 0, growth: 0 } : list[i];
      const changed = { ...s, [key]: value };
      if (i < 0) list.push(changed);
      else list[i] = changed;
      return { ...p, skills: list };
    });
  async function generate() {
    setBusy(true);
    setError("");
    try {
      setBatch(await post("/coc7/generation-batches"));
      setChoice(0);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const waitForPortrait = !card && portraitBusy;
  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    if (revise !== null) {
      if (applicant) setConfirmRevision(true);
      return;
    }
    if (!stats || (!card && !batch)) {
      setError("请先生成五组属性和幸运。");
      return;
    }
    // A new card takes its picture only once that picture is ready; saving earlier would create
    // the card without it. (A saved card's picture is sent on its own and needs no wait.)
    if (waitForPortrait) {
      setError("立绘还在处理，请稍候再保存。");
      return;
    }
    setBusy(true);
    try {
      let c = card
        ? await patch<Card>("/coc7/characters/" + card.id, {
            version: card.version,
            profile,
          })
        : await post<Card>("/coc7/characters", {
            batchId: batch.id,
            choice,
            method,
            ...(method === "point_buy" ? { stats: manual } : {}),
            profile,
          });
      let saved = "调查员档案已保存。";
      // A portrait chosen before the card existed is uploaded now. The card is saved either way;
      // a failed upload only changes the notice, and the picture can be uploaded again.
      if (!card && pendingPortrait)
        try {
          c = await uploadPortrait(c.id, pendingPortrait);
          setPendingPortrait(null);
        } catch (e) {
          saved = `调查员档案已保存，但立绘未能上传：${(e as Error).message}请在档案上方重新上传。`;
        }
      setCard(c);
      setProfile(c.profile);
      setNotice(saved);
      if (!id) navigate("/coc/characters/" + c.id, { replace: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (revise !== null && !applicant) {
    const loading = id && revise && enrollment && (!card || !scenario || !meLoaded);
    return (
      <>
        <Link className="abyss-back" to={`/coc/scenarios/${encodeURIComponent(revise)}`}>
          <ArrowLeft size={15} /> 返回剧本核对报名
        </Link>
        {loading && !error ? (
          <p>正在核对报名与退改意见…</p>
        ) : (
          <CocError error={error || "退改链接已失效或当前无法修改，请返回剧本查看最新审核状态。"} />
        )}
      </>
    );
  }
  if (id && !card)
    return (
      <>
        <CocError error={error} />
        <p>正在开启人物档案…</p>
      </>
    );
  return (
    <>
      <Link className="abyss-back" to={applicant ? `/coc/scenarios/${revise}` : "/coc/characters"}>
        <ArrowLeft size={15} />
        {applicant ? "放弃本次修改，返回剧本" : "返回调查员档案"}
      </Link>
      <div className="abyss-page-title">
        <PortraitEditor
          card={card}
          name={profile.name}
          pending={pendingPortrait}
          setPending={setPendingPortrait}
          // Take only the portrait: the rest of the returned card may be newer than this form.
          changed={(c) => setCard((current) => current && { ...current, portrait: c.portrait })}
          disabled={busy || !!applicant}
          onBusy={setPortraitBusy}
        >
          <small>INVESTIGATOR DOSSIER</small>
          <h1>
            {card ? card.profile.name : "建立新的身份"}
            {applicant && " · 退改副本"}
          </h1>
          <p>
            {card ? `${cardOrigin(card)} · ${card.ownerName}` : "先选择一组属性，再记录这段人生。"}
          </p>
        </PortraitEditor>
        {card && !applicant && user?.role === "gm" && (
          <button onClick={() => setResourceOpen(true)}>更新调查员状态</button>
        )}
      </div>
      {scenario && applicant && <RevisionNotice scenario={scenario} participant={applicant} />}
      {scenario && !applicant && (
        <div className="abyss-panel">
          <b>为《{scenario.title}》准备人物卡</b>
          <p>
            {scenario.pointBuy ? `可使用购点卡，上限 ${scenario.pointCap} 点` : "仅接受随机属性卡"}{" "}
            · {scenario.recommendation || "暂无加点建议"}
          </p>
        </div>
      )}
      {locked && (
        <p className="abyss-review-summary">
          这张角色卡已报名调查，至剧本结束前无法在局外修改。请在调查现场操作背包，或联系守密人调整资料。
          {enrollment ? (
            <>
              若守密人已退回，请前往<Link to="/coc/scenarios">招募启事</Link>
              ，在对应剧本中按意见修改，无需退出报名。
            </>
          ) : (
            "招募期间可退出报名后改卡。"
          )}
        </p>
      )}
      {card &&
        card.ownerId === user?.id &&
        !applicant &&
        moduleById("coc7")?.capabilities.includes("coc7.mythos-v1") && (
          <MythosLibrary
            key={`${card.ownerId}:${card.id}`}
            characterId={card.id}
            locked={!!card.editAccess?.enrolled || busy || portraitBusy}
            changed={(version) => {
              // Never advance a stale form past someone else's changes.
              if (version !== card.version + 1) {
                setError("档案已在别处更新，请先核对并刷新，再保存其他资料。");
                return;
              }
              setCard((current) =>
                current?.id === card.id && current.version + 1 === version
                  ? { ...current, version }
                  : current,
              );
            }}
          />
        )}
      <form onSubmit={save} className="abyss-character-form">
        <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <section className="abyss-panel">
            <div className="abyss-section-title">
              <div>
                <small>01 / CHARACTERISTICS</small>
                <h2>属性与命运</h2>
              </div>
              {!card && (
                <button type="button" disabled={busy} onClick={() => void generate()}>
                  <Dices size={17} />
                  {batch ? "重新生成五组" : "生成五组属性"}
                </button>
              )}
            </div>
            {!card && (
              <>
                <div className="abyss-toggle">
                  <button
                    type="button"
                    className={method === "random" ? "selected" : ""}
                    onClick={() => setMethod("random")}
                  >
                    五组随机 · 选一组
                  </button>
                  <button
                    type="button"
                    className={method === "point_buy" ? "selected" : ""}
                    onClick={() => setMethod("point_buy")}
                  >
                    购点 · 手动分配
                  </button>
                </div>
                <p className="abyss-muted">
                  随机：五项 3D6×5（15～90），体型／智力／教育为
                  (2D6+6)×5（40～90）。幸运独立生成，不占属性总额。
                  {batch && `本次幸运：${batch.luck}`}
                </p>
              </>
            )}
            {!card && batch && method === "random" && (
              <div className="abyss-random-table">
                <table>
                  <thead>
                    <tr>
                      <th>组别</th>
                      {catalog.statKeys.map((k) => (
                        <th key={k}>{catalog.statNames[k]}</th>
                      ))}
                      <th>合计</th>
                      <th>选择</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batch.sets.map((set: any, i: number) => (
                      <tr className={i === choice ? "selected" : ""} key={i}>
                        <th>0{i + 1}</th>
                        {catalog.statKeys.map((k) => (
                          <td key={k}>{set.stats[k]}</td>
                        ))}
                        <td>{set.total}</td>
                        <td>
                          <input
                            type="radio"
                            aria-label={"选择第" + (i + 1) + "组"}
                            name="set"
                            checked={choice === i}
                            onChange={() => setChoice(i)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {(card || method === "point_buy") && (
              <div className="abyss-stat-grid">
                {catalog.statKeys.map((k) => (
                  <label key={k}>
                    <span>
                      {catalog.statNames[k]} <small>{k}</small>
                    </span>
                    {card ? (
                      <strong>{stats[k]}</strong>
                    ) : (
                      <input
                        type="number"
                        min={15}
                        max={90}
                        step={5}
                        required
                        value={manual[k]}
                        onChange={(e) =>
                          setManual((s) => ({
                            ...s,
                            [k]: Number(e.target.value),
                          }))
                        }
                      />
                    )}
                    <small>
                      困难 {Math.floor((stats?.[k] ?? 0) / 2)} / 极难{" "}
                      {Math.floor((stats?.[k] ?? 0) / 5)}
                    </small>
                    <small className="abyss-stat-note">{statNote(catalog, k, stats?.[k])}</small>
                  </label>
                ))}
              </div>
            )}
            {stats && (
              <p className="abyss-total">
                八项属性合计 <strong>{total(stats)}</strong>
                {card && `　幸运 ${card.resources.luck} / 初始 ${card.initialLuck}`}
              </p>
            )}
            {card && (
              <div className="abyss-resource-grid">
                <div>
                  HP
                  <strong>
                    {card.resources.hp}
                    <small> / {card.derived.hpMax}</small>
                  </strong>
                </div>
                <div>
                  MP
                  <strong>
                    {card.resources.mp}
                    <small> / {card.derived.mpMax}</small>
                  </strong>
                </div>
                <div>
                  SAN
                  <strong>
                    {card.resources.san}
                    <small> / {card.derived.sanMax}</small>
                  </strong>
                </div>
                <div>
                  移动力<strong>{card.derived.move}</strong>
                </div>
                <div>
                  伤害加值<strong>{card.derived.damageBonus}</strong>
                </div>
                <div>
                  体格<strong>{card.derived.build}</strong>
                </div>
              </div>
            )}
          </section>
          <section className="abyss-panel">
            <div className="abyss-section-title">
              <div>
                <small>02 / IDENTITY</small>
                <h2>调查员资料</h2>
              </div>
            </div>
            <div className="abyss-form-grid">
              <label>
                姓名
                <input
                  required
                  maxLength={60}
                  value={profile.name}
                  onChange={(e) => update("name", e.target.value)}
                />
              </label>
              <label>
                年龄
                <input
                  required
                  type="number"
                  min={15}
                  max={89}
                  value={profile.age}
                  onChange={(e) => update("age", Number(e.target.value))}
                />
              </label>
              <label>
                性别
                <input
                  maxLength={40}
                  value={profile.gender}
                  onChange={(e) => update("gender", e.target.value)}
                />
              </label>
              <label>
                年代
                <input
                  maxLength={60}
                  value={profile.era}
                  onChange={(e) => update("era", e.target.value)}
                />
              </label>
              <label>
                现居地
                <input
                  maxLength={120}
                  value={profile.residence}
                  onChange={(e) => update("residence", e.target.value)}
                />
              </label>
              <label>
                出生地
                <input
                  maxLength={120}
                  value={profile.birthplace}
                  onChange={(e) => update("birthplace", e.target.value)}
                />
              </label>
              <label>
                职业名称
                <input
                  maxLength={60}
                  placeholder="选填，如：星空智慧圣女"
                  value={profile.occupationTitle ?? ""}
                  onChange={(e) => update("occupationTitle", e.target.value)}
                />
              </label>
              <label>
                职业（计算技能点）
                <select
                  value={profile.occupationId}
                  disabled={imported}
                  onChange={(e) =>
                    applyOccupationChange(
                      applyTemplate(
                        { ...profile, occupationId: e.target.value },
                        catalog.occupations.find((o) => o.id === e.target.value)!.template,
                        true,
                      ),
                    )
                  }
                >
                  <OccupationOptions catalog={catalog} />
                </select>
              </label>
            </div>
            <p className="abyss-muted">
              职业名称是调查员实际的背景职业，各处优先显示它，留空则显示职业；职业用于计算技能点与本职技能。录入最终属性。年龄相关的属性调整与教育提升请与守密人核对；移动力由系统计算。
            </p>
          </section>
          <section className="abyss-panel">
            <div className="abyss-section-title">
              <div>
                <small>03 / SKILLS</small>
                <h2>经验与专长</h2>
              </div>
            </div>
            <p>{occupation.skills}</p>
            {occupation.book && <p className="abyss-muted">{occupationSource(occupation)}。</p>}
            <p className="abyss-muted">
              职业点：{occupation.formula}，信用评级范围 {occupation.credit}
              。固定技能自动勾选；更换职业会重置职业点与本职勾选，保留兴趣点。
            </p>
            {templateActive ? (
              <div className="abyss-point-rule">
                <p>固定本职：{template.fixed.map((r) => r.label).join("、")}。</p>
                {template.choices.map((g) => (
                  <p key={g.key}>
                    分组选项：{g.label}（最多 {g.count} 项）。
                  </p>
                ))}
                <p>
                  {template.free
                    ? `还可任选 ${template.free} 项其他技能作为本职。`
                    : "没有额外的自由任选名额。"}{" "}
                  信用评级另行分配职业点。
                </p>
                {template.note && <p className="abyss-muted">{template.note}</p>}
              </div>
            ) : (
              !imported && (
                <div className="abyss-point-rule">
                  <p>
                    旧版角色卡保留原有分配。应用当前职业模板会重置职业点，重新勾选固定本职技能，并保留兴趣点及成长。
                  </p>
                  <button
                    type="button"
                    onClick={() => applyOccupationChange(applyTemplate(profile, template, true))}
                  >
                    应用职业技能模板（重置职业点）
                  </button>
                </div>
              )
            )}
            <div className="abyss-budget">
              <span className={used.occupation > occupationMax ? "over" : ""}>
                职业 {used.occupation} / {occupationMax}
              </span>
              <span className={used.personal > personalMax ? "over" : ""}>
                兴趣 {used.personal} / {personalMax}
              </span>
              <span>本职 {profile.occupationSkills.length} / 8</span>
            </div>
            {imported ? (
              <p className="abyss-muted">
                导入卡的技能含原有成长，保持表格数值。更新技能请更正表格后重新导入。
              </p>
            ) : null}
            <label className="abyss-search">
              <Search size={16} />
              <input
                placeholder="查找技能或专长"
                value={skillSearch}
                onChange={(e) => setSkillSearch(e.target.value)}
              />
            </label>
            <div className="abyss-skills-table">
              <table>
                <thead>
                  <tr>
                    <th>本职</th>
                    <th>技能 / 专长</th>
                    <th>初始</th>
                    <th>职业</th>
                    <th>兴趣</th>
                    <th>成长</th>
                    <th>成功率</th>
                  </tr>
                </thead>
                <tbody>
                  {catalog.skills
                    .filter((s) => s.name.includes(skillSearch))
                    .map((s) => {
                      const row = profile.skills.find((v) => v.id === s.id);
                      const branch = s.options?.find(
                        (o) => o.name === (row?.specialty || s.defaultSpecialty),
                      );
                      const base =
                        row?.base ??
                        branch?.base ??
                        (s.base === "DEX/2"
                          ? Math.floor((stats?.DEX ?? 0) / 2)
                          : s.base === "EDU"
                            ? (stats?.EDU ?? 0)
                            : Number(s.base));
                      const value =
                        base +
                        (row?.occupation ?? 0) +
                        (row?.personal ?? 0) +
                        (row?.growth ?? 0) +
                        (card?.growth?.[s.id] ?? 0);
                      return (
                        <tr key={s.id}>
                          <td>
                            <input
                              type="checkbox"
                              aria-label={s.name + "为本职技能"}
                              checked={profile.occupationSkills.includes(s.id)}
                              disabled={
                                imported ||
                                s.id === "left-25" ||
                                s.id === "left-26" ||
                                (templateActive &&
                                  (template.fixed.some((r) => r.id === s.id) ||
                                    (!profile.occupationSkills.includes(s.id) &&
                                      !selectionFits(
                                        [...profile.occupationSkills, s.id],
                                        template,
                                      ))))
                              }
                              onChange={(e) => {
                                if (templateActive) {
                                  applyOccupationChange(
                                    toggleOccupation(profile, s.id, e.target.checked, template),
                                  );
                                  return;
                                }
                                const ids = profile.occupationSkills.filter((k) => k !== s.id);
                                if (e.target.checked && ids.length < 8) ids.push(s.id);
                                update("occupationSkills", ids);
                              }}
                            />
                          </td>
                          <td>
                            {s.name}
                            {s.specialty && (
                              <input
                                aria-label={s.name + "专长"}
                                placeholder="填写专长"
                                list={s.options ? "specialties-" + s.id : undefined}
                                value={
                                  specialtyLocks.get(s.id) ??
                                  row?.specialty ??
                                  s.defaultSpecialty ??
                                  ""
                                }
                                disabled={
                                  imported ||
                                  specialtyLocks.has(s.id) ||
                                  (templateActive &&
                                    template.fixed.some((r) => r.id === s.id && !!r.specialty))
                                }
                                maxLength={60}
                                onChange={(e) => skillUpdate(s.id, "specialty", e.target.value)}
                              />
                            )}{" "}
                            {s.specialty && specialtyLocks.has(s.id) && (
                              <small>
                                {card?.masteredSkills?.includes(s.id) ? "已精通" : "已有成长"}
                                ，专长不可更换
                              </small>
                            )}
                            {s.options && (
                              <datalist id={"specialties-" + s.id}>
                                {s.options.map((o) => (
                                  <option key={o.name} value={o.name}>
                                    {o.base}%
                                  </option>
                                ))}
                              </datalist>
                            )}
                          </td>
                          <td>{base}</td>
                          <td>
                            <input
                              aria-label={s.name + "职业点"}
                              type="number"
                              min={0}
                              max={99 - base}
                              value={row?.occupation ?? 0}
                              disabled={
                                imported ||
                                s.id === "left-26" ||
                                (!profile.occupationSkills.includes(s.id) && s.id !== "left-25")
                              }
                              onChange={(e) =>
                                skillUpdate(s.id, "occupation", Number(e.target.value))
                              }
                            />
                          </td>
                          <td>
                            <input
                              aria-label={s.name + "兴趣点"}
                              type="number"
                              min={0}
                              max={99 - base}
                              value={row?.personal ?? 0}
                              disabled={imported || s.id === "left-26" || s.id === "left-25"}
                              onChange={(e) =>
                                skillUpdate(s.id, "personal", Number(e.target.value))
                              }
                            />
                          </td>
                          <td>{(row?.growth ?? 0) + (card?.growth?.[s.id] ?? 0)}</td>
                          <td>
                            {value}
                            <small>
                              {Math.floor(value / 2)} / {Math.floor(value / 5)}
                            </small>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </section>
          <SheetSections
            profile={profile}
            change={update}
            catalog={catalog}
            stats={stats}
            card={card}
            readonly={locked}
          />
          <div className="abyss-savebar">
            <div>
              <CocError error={error} />
              {notice && (
                <p className="abyss-success" role="status">
                  {notice}
                </p>
              )}
            </div>
            <button
              className="abyss-primary"
              disabled={locked || busy || waitForPortrait || (!card && !batch) || !stats}
            >
              <Save size={17} />
              {applicant
                ? "重新送审"
                : busy
                  ? "正在保存…"
                  : waitForPortrait
                    ? "正在处理立绘…"
                    : "保存调查员档案"}
            </button>
          </div>
        </fieldset>
      </form>
      {confirmRevision && applicant && card && scenario && (
        <RevisionConfirm
          scenario={scenario}
          card={card}
          profile={profile}
          close={() => setConfirmRevision(false)}
        />
      )}
      {resourceOpen && card && !applicant && (
        <ResourceEditor
          card={card}
          close={() => setResourceOpen(false)}
          saved={(c) => {
            setCard(c);
            setResourceOpen(false);
          }}
        />
      )}
    </>
  );
}
export function ResourceEditor({
  card,
  close,
  saved,
  scenarioId,
  compact,
}: {
  card: Card;
  close: () => void;
  saved: (c: Card) => void;
  scenarioId?: string;
  compact?: boolean;
}) {
  // Values typed against an older version of the sheet would undo what happened since.
  const [version] = useState(card.version);
  const scope = useDraftScope(`coc-resources:${card.id}:${version}`);
  const [r, setR] = useDraftState(scope, "resources", card.resources),
    [reason, setReason] = useDraftState(scope, "reason", ""),
    [error, setError] = useState(""),
    // The sheet moves on as soon as the server applies the change, before its answer arrives.
    [busy, setBusy] = useDraftBusy(useDraftScope(`coc-resources:${card.id}`)),
    [operationId] = useState(() => crypto.randomUUID());
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const updated = await patch<Card>("/coc7/characters/" + card.id + "/resources", {
        ...r,
        reason,
        version: card.version,
        operationId,
        scenarioId,
      });
      clearDraft(scope);
      saved(updated);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <CocModal
      title={"更新状态 · " + card.profile.name}
      close={() => {
        if (!busy) close();
      }}
    >
      <form onSubmit={submit}>
        <CocDraftNotice scope={scope} locked={busy} />
        <div className={compact ? "m3-counters" : "abyss-form-grid"}>
          {(["hp", "mp", "san", "luck"] as const).map((k) => {
            const name = { hp: "HP", mp: "MP", san: "理智", luck: "幸运" }[k];
            const max = {
              hp: card.derived.hpMax,
              mp: card.derived.mpMax,
              san: card.derived.sanMax,
              luck: 99,
            }[k];
            const input = (
              <input
                aria-label={name}
                type="number"
                min={0}
                max={max}
                disabled={busy}
                required
                value={r[k]}
                onChange={(e) => setR((s) => ({ ...s, [k]: Number(e.target.value) }))}
              />
            );
            if (!compact)
              return (
                <label key={k}>
                  {name}
                  {input}
                </label>
              );
            const step = (delta: number) =>
              setR((s) => ({ ...s, [k]: Math.max(0, Math.min(max, s[k] + delta)) }));
            return (
              <div key={k}>
                <span>
                  {name} <small>上限 {max}</small>
                </span>
                <button
                  type="button"
                  disabled={busy || r[k] <= 0}
                  aria-label={`减少${name}`}
                  onClick={() => step(-1)}
                >
                  −
                </button>
                {input}
                <button
                  type="button"
                  disabled={busy || r[k] >= max}
                  aria-label={`增加${name}`}
                  onClick={() => step(1)}
                >
                  +
                </button>
              </div>
            );
          })}
        </div>
        {compact && <p className="abyss-muted">保存后，调整原因和数值变化将发到调查员所在频道。</p>}
        <label>
          调整原因
          <input
            required
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="例如：遭遇造成的理智损失"
          />
        </label>
        <CocError error={error} />
        <button className="abyss-primary" disabled={busy}>
          保存状态
        </button>
      </form>
    </CocModal>
  );
}
