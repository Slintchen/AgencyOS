import { useRef, useState, type FormEvent } from "react";
import {
  Check,
  ChevronRight,
  Eye,
  FileInput,
  Link2,
  LockKeyhole,
  Map as MapIcon,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserRound,
} from "lucide-react";
import ground from "../../assets/run/ground.webp";
import lights from "../../assets/run/lights.webp";
import objects from "../../assets/run/objects.webp";
import props from "../../assets/run/props.webp";
import rugs from "../../assets/run/rugs.webp";
import { jailSetup, setupFromMap, type TacticalSetup } from "../tactical-map/setup";
import cell from "./cell.svg";
import type { Chapter, Draft } from "./local";
import { setResourceLink, setResourcePublic, validRequirement } from "./resources";
import type { Resource } from "./sample";

const kinds = ["地图", "人物", "线索"] as const;

function ResourceIcon({ kind }: { kind: Resource["kind"] }) {
  return kind === "地图" ? <MapIcon /> : kind === "人物" ? <UserRound /> : <Search />;
}

function Illustration({ resource }: { resource: Resource }) {
  if (resource.image) return <img src={resource.image} alt="资源附图" />;
  if (resource.kind !== "地图") return null;
  if (resource.id === "cell") return <img src={cell} alt="旧海关地下层参考图，红点标出牢房" />;
  if (resource.id !== "inn") return null;
  return (
    <span className="inn" role="img" aria-label="旧旅馆一楼参考图">
      {[ground, rugs, objects, props, lights].map((src) => (
        <img key={src} src={src} alt="" />
      ))}
    </span>
  );
}

export function ChapterResources({
  chapter,
  library,
  open,
}: {
  chapter: Chapter;
  library: Resource[];
  open: (panel: Resource | "关联资源") => void;
}) {
  const refs = new Set(chapter.resources);
  const linked = library.filter((r) => refs.has(r.id));
  return (
    <>
      <div className="line heading">
        本章资源 <small>{linked.length}</small>
        <button aria-label="关联资源" title="新建或复用本机资源" onClick={() => open("关联资源")}>
          <Plus />
          关联
        </button>
      </div>
      {!linked.length && (
        <button className="outline resource-start" onClick={() => open("关联资源")}>
          从本机资源库关联
        </button>
      )}
      {kinds.map((kind) => {
        const group = linked.filter((r) => r.kind === kind);
        if (!group.length) return null;
        return (
          <section key={kind}>
            <h3>
              <ResourceIcon kind={kind} />
              {kind}
            </h3>
            {group.map((r) => {
              const visible = chapter.publicResources?.includes(r.id);
              return (
                <button key={r.id} className="resource" onClick={() => open(r)}>
                  <Illustration resource={r} />
                  <span className="line">
                    {r.name}
                    <ChevronRight />
                  </span>
                  <small className="resource-scope">
                    {visible ? <Eye /> : <LockKeyhole />}
                    {visible ? "玩家可见" : "仅主持可见"}
                    {r.setup && <b>实桌地图</b>}
                  </small>
                </button>
              );
            })}
          </section>
        );
      })}
      <p className="foot">
        <LockKeyhole /> 新关联的资源仅主持可见。点开资源可编辑说明和本章的初始可见性。
      </p>
    </>
  );
}

type Props = { draft: Draft; chapter: Chapter; update: (draft: Draft) => void; close: () => void };

function replaceChapter(draft: Draft, chapter: Chapter) {
  return draft.chapters.map((c) => (c.id === chapter.id ? chapter : c));
}

export function ResourceLibrary({
  draft,
  chapter,
  open,
  update,
  close,
}: Props & {
  open: (panel: Resource | "新资源") => void;
}) {
  const [query, search] = useState("");
  const counts = new Map<string, number>();
  for (const c of draft.chapters) {
    for (const id of c.resources) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const matches = draft.library.filter((r) =>
    `${r.kind} ${r.name}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="resource-library">
      <button
        className="outline"
        disabled={draft.library.length >= 2048}
        onClick={() => open("新资源")}
      >
        <Plus /> 新建本地资源
      </button>
      {draft.library.length >= 2048 && <p>资源库已满，请先删除不再使用的资源。</p>}
      <p>
        {chapter.title || "本章"} · 点击资源名称即可关联或解除，不会删除原件。新关联默认仅主持可见。
      </p>
      {!!draft.library.length && (
        <input
          type="search"
          aria-label="搜索资源"
          placeholder="按名称或类型查找"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      )}
      <div className="resource-list">
        {!matches.length && (
          <p>{draft.library.length ? "没有匹配的资源。" : "还没有地图、人物或线索。"}</p>
        )}
        {matches.map((r) => {
          const linked = chapter.resources.includes(r.id);
          const uses = counts.get(r.id);
          return (
            <div key={r.id}>
              <button
                className="choice"
                aria-pressed={linked}
                onClick={() =>
                  update({
                    ...draft,
                    chapters: replaceChapter(draft, setResourceLink(chapter, r.id, !linked)),
                  })
                }
              >
                <ResourceIcon kind={r.kind} />
                <span>
                  {r.name}
                  <small>
                    {r.setup ? "实桌地图" : r.kind} · {uses ? `${uses} 章使用` : "未使用"}
                    {linked &&
                      (chapter.publicResources?.includes(r.id) ? " · 本章公开" : " · 本章私有")}
                  </small>
                </span>
                {linked ? <Check aria-label="已关联" /> : <Link2 aria-label="关联" />}
              </button>
              <button aria-label={`编辑资源：${r.name}`} title="编辑资源" onClick={() => open(r)}>
                <Pencil />
              </button>
            </div>
          );
        })}
      </div>
      <button className="primary" onClick={close}>
        完成
      </button>
    </div>
  );
}

function readImage(file: File) {
  return new Promise<string>((resolve, reject) => {
    if (!file.size || !["image/png", "image/jpeg", "image/webp"].includes(file.type))
      return reject(Error("请选择非空的 PNG、JPEG 或 WebP 图片。"));
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(Error("图片读取失败。"));
    reader.readAsDataURL(file);
  });
}

function SetupFields({
  setup,
  change,
  read,
}: {
  setup?: TacticalSetup;
  change: (setup?: TacticalSetup, title?: string) => void;
  read: (work: () => Promise<void>) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  return (
    <fieldset className="resource-map">
      <legend>实桌地图 · 可选</legend>
      <p>从地图编辑器导入 .agency-map.json 工程（≤ 96 MB），只在本机读取。替换地图需保存后生效。</p>
      <div className="resource-actions">
        <input
          ref={file}
          hidden
          type="file"
          accept=".json,application/json"
          aria-label="选择地图工程"
          onChange={(e) => {
            const selected = e.target.files?.[0];
            e.target.value = "";
            if (!selected) return;
            read(async () => {
              const { parseMap } = await import("../tactical-map/projectFile");
              const map = await setupFromMap(await parseMap(selected));
              change(map, selected.name.replace(/(\.agency-map)?\.json$/i, ""));
            });
          }}
        />
        <button type="button" className="outline" onClick={() => file.current?.click()}>
          <FileInput /> 导入地图工程
        </button>
        <button type="button" onClick={() => change(jailSetup(), "牢房 · 铁门后的脚步")}>
          使用牢房示例
        </button>
      </div>
      {setup && (
        <div className="resource-summary" role="status">
          <b>{setup.scenes.map((scene) => scene.name).join(" / ")}</b>
          <p>
            {setup.scenes.length} 个场景 · {setup.slots.length} 个玩家位置 · {setup.events.length}{" "}
            个事件
          </p>
          {!!setup.slots.length && (
            <p>
              仅保留位置和名称（{setup.slots.map((s) => s.name).join("、")}
              ），部署时由主持重新指定人物卡。
            </p>
          )}
          {!!setup.events.length && (
            <>
              <p>事件每桌仅触发一次，区域触发只检查落点，不检查途经格。</p>
              <ul>
                {setup.events.map((event) => (
                  <li key={event.id}>
                    {event.title} ·{" "}
                    {event.triggers.some((t) => t.type === "manual")
                      ? "主持可手动触发"
                      : "自动触发"}
                    {event.audience.kind === "witnesses" && " · 仅目击者可见"}
                  </li>
                ))}
              </ul>
            </>
          )}
          <p>开桌后由主持另行部署。</p>
          <button type="button" className="destructive" onClick={() => change()}>
            移除实桌地图
          </button>
        </div>
      )}
    </fieldset>
  );
}

export function ResourceEditor({
  draft,
  chapter,
  resource,
  update,
  close,
}: Props & { resource?: Resource }) {
  const [kind, setKind] = useState<Resource["kind"]>(resource?.kind ?? "地图");
  const [name, setName] = useState(resource?.name ?? "");
  const [image, setImage] = useState(resource?.image);
  const [setup, setSetup] = useState(resource?.setup);
  const [visible, setVisible] = useState(
    !!resource && !!chapter.publicResources?.includes(resource.id),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const linked = !resource || chapter.resources.includes(resource.id);
  const others = resource
    ? draft.chapters.filter((c) => c !== chapter && c.resources.includes(resource.id))
    : [];
  const shared = resource ? others.filter((c) => c.publicResources?.includes(resource.id)) : [];

  async function read(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "文件读取失败，请重新选择。");
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    const requires = String(form.get("requires"))
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (requires.length > 64 || requires.some((s) => !validRequirement(s)))
      return setError("最多填写 64 项必需依赖，每项不超过 256 个字符。");
    if (new Set(requires).size !== requires.length)
      return setError("必需依赖中有重复项，请删除后再保存。");
    const item: Resource = {
      id: resource?.id ?? crypto.randomUUID(),
      name: name.trim(),
      kind,
      detail: String(form.get("detail")),
      ...(setup && { setup }),
      ...(image && { image }),
      ...(requires.length && { requires }),
    };
    if (!item.name || item.name.length > 256)
      return setError("请填写不超过 256 个字符的资源名称。");
    if (
      resource &&
      shared.length &&
      (item.name !== resource.name || item.detail !== resource.detail || kind !== resource.kind) &&
      !confirm(
        `另有 ${shared.length} 章向玩家公开此资源，修改后的名称、类型和说明也会在这些章节公开。确定保存？`,
      )
    )
      return;
    const next = resource ? chapter : setResourceLink(chapter, item.id, true);
    update({
      ...draft,
      library: resource
        ? draft.library.map((r) => (r.id === item.id ? item : r))
        : [...draft.library, item],
      chapters: linked
        ? replaceChapter(draft, setResourcePublic(next, item.id, visible))
        : draft.chapters,
    });
    close();
  }

  return (
    <form className="resource-editor" onSubmit={submit}>
      <fieldset className="resource-fields" disabled={busy}>
        <div className="resource-identity">
          <label>
            资源类型
            <select
              aria-label="资源类型"
              name="kind"
              value={kind}
              disabled={!!setup}
              onChange={(e) => setKind(e.target.value as Resource["kind"])}
            >
              {kinds.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label>
            资源名称
            <input
              required
              aria-label="资源名称"
              name="name"
              value={name}
              maxLength={256}
              pattern=".*\S.*"
              placeholder="填写名称"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        </div>
        <label>
          资源说明
          <textarea
            aria-label="资源说明"
            name="detail"
            defaultValue={resource?.detail}
            placeholder="写下人物简介、地图描述或线索内容…"
          />
        </label>
        <div className="resource-privacy">
          {linked ? (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={visible}
                  onChange={(e) => setVisible(e.target.checked)}
                />
                本章玩家可见
              </label>
              <p>
                {visible
                  ? "本章将公开名称、类型和全部说明，请勿填写主持秘密。"
                  : "本章初始仅主持可见。"}
                附图和地图工程不会出现在玩家的章节资料中。
              </p>
            </>
          ) : (
            <p>未关联本章。可在资源库点击名称关联。</p>
          )}
          {!!others.length && (
            <p>
              另有 {others.length} 章复用，编辑会一并更新。
              {!!shared.length && (
                <strong>玩家可见：{shared.map((c) => c.title || "未命名章节").join("、")}。</strong>
              )}
            </p>
          )}
        </div>
        {kind === "地图" && (
          <SetupFields
            setup={setup}
            read={read}
            change={(map, title) => {
              setError("");
              setSetup(map);
              if (title) setName((s) => (s.trim() ? s : title.slice(0, 256)));
            }}
          />
        )}
        <details open={!!resource?.image}>
          <summary>本机附图 · 可选</summary>
          <p>附图随完整工程保存，不包含在私有快照中。</p>
          <input
            type="file"
            aria-label="选择本机附图"
            name="image"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const selected = e.target.files?.[0];
              e.target.value = "";
              if (selected) void read(async () => setImage(await readImage(selected)));
            }}
          />
          {image ? (
            <>
              <img src={image} alt="附图预览" />
              <button type="button" className="destructive" onClick={() => setImage(undefined)}>
                移除附图
              </button>
            </>
          ) : (
            resource && <Illustration resource={{ ...resource, image: undefined, kind }} />
          )}
        </details>
        <details open={!!resource?.requires?.length}>
          <summary>
            必需依赖{resource?.requires?.length ? ` · ${resource.requires.length} 项` : ""}
          </summary>
          <p>每行一个能力或扩展标识，最多 64 项。缺失时可以保存在本机，但不能发布。</p>
          <textarea
            name="requires"
            aria-label="必需依赖"
            defaultValue={resource?.requires?.join("\n")}
            placeholder="例如：tables.tactical-events-v1"
            spellCheck={false}
          />
        </details>
      </fieldset>
      {busy && <p role="status">正在本机读取…</p>}
      {error && (
        <p role="alert" className="save-error">
          {error}
        </p>
      )}
      <div className="resource-actions">
        {resource && linked && (
          <button
            type="button"
            className="destructive"
            disabled={busy}
            onClick={() => {
              update({
                ...draft,
                chapters: replaceChapter(draft, setResourceLink(chapter, resource.id, false)),
              });
              close();
            }}
          >
            解除本章关联
          </button>
        )}
        {resource && !linked && !others.length && (
          <button
            type="button"
            className="destructive"
            disabled={busy}
            onClick={() => {
              if (!confirm(`从本机工程删除「${resource.name}」及其附图和地图？此操作无法撤销。`))
                return;
              update({ ...draft, library: draft.library.filter((r) => r !== resource) });
              close();
            }}
          >
            <Trash2 /> 删除资源
          </button>
        )}
        <button type="button" className="outline" onClick={close}>
          取消
        </button>
        <button className="primary" disabled={busy}>
          {resource ? "保存修改" : "加入本章"}
        </button>
      </div>
    </form>
  );
}
