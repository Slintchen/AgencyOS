import { useEffect, useRef, useState, type FormEvent } from "react";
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
import { jailSetup, type TacticalSetup } from "../tactical-map/setup";
import { readMapSource } from "../tactical-map/projectFile";
import { putResource, type MapEdit } from "./mapEdits";
import { downloadProject } from "./MapWorkspace";
import { AdaptationEditor } from "./AdaptationEditor";
import { MapEffectEditor } from "./MapEffectEditor";
import cell from "./cell.svg";
import type { Chapter, Draft } from "./local";
import { setResourceLink, validRequirement } from "./resources";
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
                <button
                  key={r.id}
                  className="resource"
                  data-resource={r.id}
                  onClick={() => open(r)}
                >
                  <Illustration resource={r} />
                  <span className="line">
                    {r.name}
                    <ChevronRight />
                  </span>
                  <small className="resource-scope">
                    {visible ? <Eye /> : <LockKeyhole />}
                    {visible ? "玩家可见" : "仅主持可见"}
                    {r.setup && <b>实桌地图</b>}
                    {r.mapSource && <b>{r.mapUse === "setup" ? "随稿地图" : "创作参考"}</b>}
                    {!!r.mapEffects?.length && <b>联动 · {r.mapEffects.length} 版</b>}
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
                    {r.mapSource ? "可编辑地图" : r.setup ? "仅实桌模板" : r.kind} ·{" "}
                    {uses ? `${uses} 章使用` : "未使用"}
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
  openMap,
  resource,
  use,
  setUse,
  fork,
  shared,
}: {
  setup?: TacticalSetup;
  change: (setup?: TacticalSetup, title?: string) => void;
  openMap: (mode: "edit" | "fork" | "new", file?: File) => void;
  resource?: Resource;
  use: MapEdit["use"];
  setUse: (use: MapEdit["use"]) => void;
  fork: boolean;
  shared: boolean;
}) {
  const file = useRef<HTMLInputElement>(null);
  const separate = useRef(false);
  const source = resource?.mapSource;
  function choose(asNew: boolean) {
    separate.current = asNew;
    file.current?.click();
  }
  return (
    <fieldset className="resource-map">
      <legend>{source ? "可编辑地图" : setup ? "仅有实桌模板" : "地图工程 · 可选"}</legend>
      {source && (
        <div className="resource-summary">
          <b>{source.scenes.map((r) => r.scene.name).join(" / ")}</b>
          <p>
            {source.scenes.length} 个场景 · {source.book?.events.length ?? 0} 个事件 ·{" "}
            {Object.keys(source.images).length} 张底图
          </p>
        </div>
      )}
      {setup && (
        <p>模板无法还原原图和编辑节点。可保留模板，另建一张地图；有原工程也可以确认替换。</p>
      )}
      <p>
        地图工程（.agency-map.json，最多 96
        MiB）只在本机读取。「保存并返回」会同时保存剧本与此表单。
      </p>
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
            if (selected) openMap(separate.current ? "new" : "edit", selected);
          }}
        />
        <button type="button" className="outline" onClick={() => openMap(setup ? "new" : "edit")}>
          <MapIcon />{" "}
          {source ? (shared ? "编辑共用地图" : "编辑地图") : setup ? "另建空白地图" : "新建地图"}
        </button>
        {source && fork && (
          <button type="button" onClick={() => openMap("fork")}>
            另存副本，仅替换本章
          </button>
        )}
        {source && (
          <button
            type="button"
            onClick={() => downloadProject(resource.name + ".agency-map.json", source)}
          >
            导出地图工程
          </button>
        )}
        <button type="button" onClick={() => choose(!!setup)}>
          <FileInput /> {setup ? "导入为新资源" : source ? "导入并替换源稿" : "导入地图工程"}
        </button>
        {source && (
          <button type="button" onClick={() => choose(true)}>
            导入为新资源
          </button>
        )}
        {setup && (
          <button type="button" className="destructive" onClick={() => choose(false)}>
            导入原工程并替换模板
          </button>
        )}
        {!source && !setup && (
          <button type="button" onClick={() => change(jailSetup(), "牢房 · 铁门后的脚步")}>
            使用牢房示例
          </button>
        )}
      </div>
      <label>
        {setup ? "新导入工程的用途" : "源稿用途"}
        <select
          aria-label="源稿用途"
          value={use}
          onChange={(e) => setUse(e.target.value === "setup" ? "setup" : "reference")}
        >
          <option value="reference">创作参考</option>
          <option value="setup">随稿生成实桌模板</option>
        </select>
      </label>
      <p>
        {use === "setup"
          ? "发布时按当前设计生成模板，不能部署的事件仍可本地保存。"
          : "私有发布只包含资源文字和显式依赖，不会上传地图。"}
        {setup && "现有实桌模板的发布方式不变。"}
      </p>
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
  editMap,
  update,
  close,
}: Props & { resource?: Resource; editMap: (edit: MapEdit) => void }) {
  const [kind, setKind] = useState<Resource["kind"]>(resource?.kind ?? "地图");
  const [name, setName] = useState(resource?.name ?? "");
  const [image, setImage] = useState(resource?.image);
  const [setup, setSetup] = useState(resource?.setup);
  const [mapUse, setMapUse] = useState<MapEdit["use"]>(resource?.mapUse ?? "reference");
  const [mapEffects, setMapEffects] = useState(resource?.mapEffects);
  const [detail, setDetail] = useState(resource?.detail ?? "");
  const [adaptations, setAdaptations] = useState(resource?.adaptations);
  const [dependencies, setDependencies] = useState(resource?.requires?.join("\n") ?? "");
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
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

  function fields(fallback = ""): Resource {
    const requires = dependencies
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (requires.length > 64 || requires.some((s) => !validRequirement(s)))
      throw Error("最多填写 64 项必需依赖，每项不超过 256 个字符。");
    if (new Set(requires).size !== requires.length)
      throw Error("必需依赖中有重复项，请删除后再保存。");
    if (adaptations?.length && kind !== "人物") throw Error("请先处理人物的规则适配再切换类型。");
    if (mapEffects?.length && kind !== "地图") throw Error("请先处理地图的规则联动再切换类型。");
    const item: Resource = {
      id: resource?.id ?? crypto.randomUUID(),
      name: name.trim() || fallback,
      kind,
      detail,
      ...(setup && { setup }),
      ...(resource?.mapSource && { mapSource: resource.mapSource, mapUse }),
      ...(mapEffects?.length && { mapEffects }),
      ...(image && { image }),
      ...(requires.length && { requires }),
      ...(adaptations?.length && { adaptations }),
    };
    if (!item.name || item.name.length > 256) throw Error("请填写不超过 256 个字符的资源名称。");
    return item;
  }

  function openMap(mode: "edit" | "fork" | "new", file?: File) {
    void read(async () => {
      const fallback =
        file?.name
          .replace(/(\.agency-map)?\.json$/i, "")
          .trim()
          .slice(0, 256) || "新地图";
      const item = fields(fallback);
      if (mode === "new") {
        if (
          mapEffects !== resource?.mapEffects &&
          !confirm("另建地图不会保存原图暂存的联动修改，也不会将联动转给新图。确定继续？")
        )
          return;
        delete item.mapEffects;
      }
      if (mode !== "edit") {
        item.id = crypto.randomUUID();
        item.name = mode === "new" ? fallback : item.name.slice(0, 250) + " · 副本";
        if (draft.library.length >= 2048) throw Error("资源库已满，请先删除不再使用的资源。");
      }
      const source = file
        ? await readMapSource(file)
        : mode === "new"
          ? undefined
          : resource?.mapSource;
      if (alive.current)
        editMap({
          item,
          source,
          use: mapUse,
          visible: mode === "edit" && visible,
          forkOf: mode === "fork" ? resource?.id : undefined,
          replacing:
            mode === "edit" &&
            ((!!file && !!(resource?.mapSource || setup)) ||
              (!resource?.mapSource && !!mapEffects?.length)),
        });
    });
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    let item: Resource;
    try {
      item = fields();
    } catch (error) {
      return setError(error instanceof Error ? error.message : "请检查资源信息。");
    }
    if (
      resource &&
      shared.length &&
      (item.name !== resource.name || item.detail !== resource.detail || kind !== resource.kind) &&
      !confirm(
        `另有 ${shared.length} 章向玩家公开此资源，修改后的名称、类型和说明也会在这些章节公开。确定保存？`,
      )
    )
      return;
    if (
      resource &&
      others.length &&
      (resource.mapUse !== item.mapUse ||
        resource.setup !== item.setup ||
        resource.mapEffects !== item.mapEffects) &&
      !confirm(
        `将一并更改「${others.map((c) => c.title).join("、")}」使用的地图、联动或发布用途，确定保存？`,
      )
    )
      return;
    update(putResource(draft, chapter, item, visible));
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
              disabled={
                !!setup || !!resource?.mapSource || !!adaptations?.length || !!mapEffects?.length
              }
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
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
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
              另有 {others.length} 章复用：{others.map((c) => c.title || "未命名章节").join("、")}
              。编辑会一并更新。
              {!!shared.length && (
                <strong>玩家可见：{shared.map((c) => c.title || "未命名章节").join("、")}。</strong>
              )}
            </p>
          )}
        </div>
        {kind === "人物" && (!!draft.rules.length || !!resource?.adaptations?.length) && (
          <div>
            <AdaptationEditor
              scope="people"
              name={name.trim() || "新人物"}
              rules={draft.rules}
              value={adaptations}
              change={setAdaptations}
            />
            {adaptations !== resource?.adaptations && (
              <p role="status">适配改动已暂存，保存人物后会同步到所有引用章节。</p>
            )}
            {!!adaptations?.length && <p>如需切换资源类型，请先逐版确认删除人物适配。</p>}
          </div>
        )}
        {kind === "地图" && (
          <SetupFields
            setup={setup}
            resource={resource}
            openMap={openMap}
            use={mapUse}
            setUse={setMapUse}
            shared={!!others.length}
            fork={!!resource && linked}
            change={(map, title) => {
              if (mapEffects?.length && map !== setup) {
                const verb = map ? "换用示例" : "移除实桌地图";
                if (!confirm(`${verb}会清除全部规则联动，含已解除标记的数据。确定继续？`)) return;
                setMapEffects(undefined);
              }
              setError("");
              setSetup(map);
              if (title) setName((s) => (s.trim() ? s : title.slice(0, 256)));
            }}
          />
        )}
        {kind === "地图" && (setup || resource?.mapSource || mapEffects?.length) ? (
          <div>
            <MapEffectEditor
              rules={draft.rules}
              setup={setup}
              source={mapUse === "setup" ? resource?.mapSource : undefined}
              value={mapEffects}
              change={setMapEffects}
            />
            {mapEffects !== resource?.mapEffects && (
              <p role="status">联动改动已暂存，保存地图资源后会同步到所有引用章节。</p>
            )}
          </div>
        ) : null}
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
            value={dependencies}
            onChange={(e) => setDependencies(e.target.value)}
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
              if (
                (adaptations !== resource.adaptations || mapEffects !== resource.mapEffects) &&
                !confirm("解除本章关联会放弃未保存的适配或联动改动，资源库中的原件不变。继续？")
              )
                return;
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
              const extra = resource.adaptations?.length
                ? `附图及全部 ${resource.adaptations.length} 版适配（含已解除标记的数据）`
                : resource.mapEffects?.length
                  ? `附图、地图及全部 ${resource.mapEffects.length} 版联动（含已解除标记的数据）`
                  : "附图和地图";
              if (!confirm(`从本机工程删除「${resource.name}」及其${extra}？此操作无法撤销。`))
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
