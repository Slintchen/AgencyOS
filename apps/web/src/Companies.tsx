import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowRight, Building2, Check, Copy, Plus, Settings2, X } from "lucide-react";
import { post, put, enterCompany } from "./api";
import { useResource } from "./useResource";
import { useAuth } from "./Auth";
import { usePlatform } from "./platform/PlatformProvider";
import { Landing } from "./Landing";
import { Loading } from "./ui";
import type { Company, CompanySite, Site } from "./Company";
import "./taStyles";
import "./companies.css";
const root = "/ta/branches";
const defaults: Site = {
  headline: "稳定现实。\n成就未来。",
  intro: "您所熟悉的世界，\n值得一份不平凡的努力。",
  description: "从您每天经过的街角，到尚未发现的无限可能。三角机构始终在场，让明天如期而至。",
  about:
    "世界偶尔会出现一些难以解释的事。三角机构致力于理解、研究并妥善收容这些异常现象，保护我们共同依赖的现实。",
  accent: "#c8102e",
  cover: null,
};
async function resize(file: File) {
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    file.size > 12 * 1024 * 1024
  )
    throw new Error("请选择 12 MB 以内的 PNG、JPEG 或 WebP 图片。");
  const img = await createImageBitmap(file);
  try {
    const c = document.createElement("canvas");
    const scale = Math.min(1, 1400 / Math.max(img.width, img.height));
    c.width = Math.max(1, Math.round(img.width * scale));
    c.height = Math.max(1, Math.round(img.height * scale));
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    for (const quality of [0.87, 0.72, 0.55, 0.4]) {
      const url = c.toDataURL("image/webp", quality);
      if (url.length <= 720000) return url;
    }
    throw new Error("图片压缩后仍过大，请换一张图片。");
  } finally {
    img.close();
  }
}
function Directory() {
  const { user } = useAuth();
  const { moduleById } = usePlatform();
  const restricted = user?.role !== "gm" && moduleById("ta")?.tables?.openHosting?.policy === "gm";
  const { data, error } = useResource<Company[]>(root);
  const [mode, setMode] = useState<"create" | "join">("join");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const navigate = useNavigate();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const value = String(new FormData(e.currentTarget).get("entry") ?? "").trim();
    setBusy(true);
    setProblem("");
    try {
      const b = await post<Company>(
        mode === "join" ? root + "/join" : root,
        mode === "join" ? { invite: value } : { name: value },
      );
      navigate(root + "/" + b.id);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="ta-directory">
      <div className="ta-directory-top">
        <Link to="/workspace">← 返回模块大厅</Link>
        <strong>▲ TRIANGLE AGENCY</strong>
      </div>
      <div className="ta-directory-intro">
        <small>人事管理 / 01</small>
        <h1>选择所属公司</h1>
        <p>每家公司独立保存特工档案与外勤进度。请先确认本次归岗的地点。</p>
      </div>
      <div className="ta-directory-grid">
        <section>
          <h2>我的公司</h2>
          {data?.length === 0 && <p>您还没有所属公司。请使用邀请码加入总公司或分公司。</p>}
          {!data && !error && <Loading />}
          {error && <p role="alert">{error}</p>}
          {data?.map((b) => (
            <Link className="ta-office-row" key={b.id} to={root + "/" + b.id}>
              <Building2 />
              <span>
                <b>{b.name}</b>
                <small>
                  {b.id === "hq" ? "总部" : "分公司"} / {b.manager ? "总经理" : "员工"}
                </small>
              </span>
              <ArrowRight />
            </Link>
          ))}
        </section>
        <form onSubmit={submit}>
          <div className="ta-form-tabs">
            {(["join", "create"] as const).map((m) => (
              <button
                key={m}
                type="button"
                disabled={restricted && m === "create"}
                aria-pressed={mode === m}
                onClick={() => {
                  setMode(m);
                  setProblem("");
                }}
              >
                {m === "join" ? "加入公司" : "成立分公司"}
              </button>
            ))}
          </div>
          <label>
            {mode === "join" ? "公司邀请码" : "分公司名称"}
            <input
              key={mode}
              required
              name="entry"
              maxLength={mode === "join" ? 20 : 36}
              placeholder={mode === "join" ? "输入总经理发来的邀请码" : "例如，南昌分公司"}
            />
          </label>
          <p>
            {mode === "join"
              ? "加入后会建立独立的员工档案，其他公司的角色卡保持原样。"
              : "您将担任这家分公司的总经理，可以邀请员工、发布任务和编辑官网。"}
          </p>
          {restricted && <p>当前站点仅允许平台 GM 成立分公司。</p>}
          {problem && <p role="alert">{problem}</p>}
          <button className="button primary" disabled={busy}>
            <Plus size={17} />
            {busy ? "办理中…" : mode === "join" ? "确认加入" : "确认成立"}
          </button>
        </form>
      </div>
    </main>
  );
}
function Office({ company, save }: { company: CompanySite; save: (b: CompanySite) => void }) {
  const [editing, setEditing] = useState(false);
  const [site, setSite] = useState<Site>(company.site ?? defaults);
  const [name, setName] = useState(company.name);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const preview = editing ? site : (company.site ?? defaults);
  async function publish(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const next = await put<CompanySite>(root + "/" + company.id, {
        version: company.version,
        name,
        site,
      });
      save(next);
      setEditing(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const start = () => enterCompany(company.id, company.manager ? "/gm" : "/app");
  return (
    <div className={"ta-office" + (editing ? " editing" : "")}>
      <div className="ta-office-tools">
        <Link to={root}>← 切换公司</Link>
        <b>{editing ? name : company.name}</b>
        {company.invite && (
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(company.invite!);
                setCopied(true);
              } catch {
                window.prompt("复制邀请码", company.invite!);
              }
            }}
          >
            {copied ? <Check size={16} /> : <Copy size={16} />}
            {copied ? "已复制邀请码" : "复制邀请码"}
          </button>
        )}
        {company.manager && (
          <button
            onClick={() => {
              setName(company.name);
              setSite(company.site ?? defaults);
              setError("");
              setEditing(!editing);
            }}
          >
            {editing ? <X size={16} /> : <Settings2 size={16} />}
            {editing ? "取消编辑" : "编辑官网"}
          </button>
        )}
      </div>
      {editing && (
        <form className="ta-site-editor" onSubmit={publish}>
          <div className="ta-editor-title">
            <h2>官网编辑</h2>
            <button type="button" disabled={busy} onClick={() => setEditing(false)}>
              取消
            </button>
          </div>
          <p>修改会在页面中实时预览，保存后本公司成员可见。</p>
          <fieldset disabled={busy}>
            <label>
              公司名称
              <input
                required
                maxLength={36}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {(
              [
                ["headline", "封面标题", 32],
                ["intro", "欢迎语", 80],
                ["description", "首页正文", 450],
                ["about", "公司简介", 800],
              ] as const
            ).map(([key, label, max]) => (
              <label key={key}>
                {label}
                <textarea
                  required
                  maxLength={max}
                  rows={key === "about" ? 4 : 2}
                  value={site[key]}
                  onChange={(e) => setSite({ ...site, [key]: e.target.value })}
                />
              </label>
            ))}
            <label>
              主题色
              <input
                type="color"
                value={site.accent}
                onChange={(e) => setSite({ ...site, accent: e.target.value })}
              />
            </label>
            <label>
              替换封面图片
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setBusy(true);
                  setError("");
                  try {
                    const cover = await resize(file);
                    setSite((prev) => ({ ...prev, cover }));
                  } catch (err) {
                    setError((err as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            </label>
            {site.cover && (
              <button type="button" onClick={() => setSite({ ...site, cover: null })}>
                移除图片
              </button>
            )}
            <button type="button" onClick={() => setSite(defaults)}>
              恢复默认内容
            </button>
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <button className="button primary" disabled={busy}>
            {busy ? "处理中…" : "保存官网"}
          </button>
        </form>
      )}
      <Landing office={{ name: editing ? name : company.name, site: preview, start }} />
    </div>
  );
}
function Detail({ id }: { id: string }) {
  const { missionId } = useParams();
  const { data, error, setData } = useResource<CompanySite>(root + "/" + encodeURIComponent(id));
  useEffect(() => {
    if (data && missionId && /^[a-f0-9-]{36}$/.test(missionId))
      enterCompany(data.id, "/field/" + missionId, true);
  }, [data, missionId]);
  if (error)
    return (
      <div className="loading">
        {error}
        <Link to={root}>返回公司列表</Link>
      </div>
    );
  return data ? <Office company={data} save={setData} /> : <Loading />;
}
export default function Companies() {
  const { id } = useParams();
  return id ? <Detail key={id} id={id} /> : <Directory />;
}
