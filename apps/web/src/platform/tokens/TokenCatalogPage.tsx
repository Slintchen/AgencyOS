import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Check,
  Download,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useAuth } from "../../Auth";
import { ApiError } from "../../api";
import { Workshop, usePreview } from "../tactical-map/Workshop";
import { uploadTokenPng } from "../tactical-map/artist/files";
import { miniPresets, miniRecipe } from "../tactical-map/mini";
import {
  SpriteControls,
  SpriteSheet,
  SpriteWalker,
  reducedMotion,
} from "../tactical-map/SpritePlayer";
import {
  createToken,
  dataUrlBytes,
  deleteToken,
  listTokens,
  patchToken,
  tokenSheet,
  type TokenItem,
  type TokenKind,
  type TokenLibrary,
} from "./api";
import "../tactical-map/themed.css";
import "../tactical-map/workshop.css";
import "./tokens.css";

const styleNames = { mini: "Q 版 · 32 px", lpc: "LPC · 64 px", png: "上传" } as const;
const kindNames: Record<TokenKind, string> = { generated: "生成", uploaded: "上传" };
type Filter = "all" | TokenKind;

const message = (e: unknown) =>
  e instanceof ApiError || e instanceof Error ? e.message : "操作没有完成，请重试。";
function savePng(url: string, name: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|]+/g, "_") + ".png";
  a.click();
}

/** The sheet of a saved token: composed from its recipe, or its uploaded PNG. */
function useSheet(item?: TokenItem) {
  const composed = usePreview(item?.kind === "generated" ? item.recipe : undefined);
  const [loaded, setLoaded] = useState<{ sha: string; url: string }>();
  const sha = item?.kind === "uploaded" ? item.sha256 : undefined;
  useEffect(() => {
    if (!item || !sha) return;
    let active = true;
    tokenSheet(item).then(
      (url) => active && setLoaded({ sha, url }),
      () => active && setLoaded({ sha, url: "" }),
    );
    return () => {
      active = false;
    };
    // The hash names the image; the rest of the item does not change it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sha]);
  if (!item) return undefined;
  if (item.kind === "generated") return composed;
  return loaded?.sha === sha ? loaded?.url : undefined;
}

/** A modal on the workspace page; closing it (Esc, ×, backdrop) calls `close`. */
function Modal({
  title,
  wide,
  close,
  children,
}: {
  title: string;
  wide?: boolean;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`tc-modal${wide ? " wide" : ""}`}
      aria-label={title}
      onClose={close}
      onClick={(e) => {
        if (e.target === ref.current) ref.current.close();
      }}
    >
      <div className="tc-modal-head">
        <h2>{title}</h2>
        <button type="button" className="tc-icon" title="关闭" onClick={() => ref.current?.close()}>
          <X />
        </button>
      </div>
      <div className="tc-modal-body">{children}</div>
    </dialog>
  );
}

function Quota({
  label,
  used,
  limit,
  hint,
}: {
  label: string;
  used: number;
  limit: number;
  hint: string;
}) {
  const full = used >= limit;
  return (
    <div className="tc-quota" data-full={full || undefined} title={hint}>
      <div className="tc-quota-text">
        <span>{label}</span>
        <strong>
          {used}
          <small> / {limit}</small>
        </strong>
      </div>
      <div
        className="tc-quota-bar"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={used}
      >
        <i style={{ width: `${Math.min(100, (used / limit) * 100)}%` }} />
      </div>
    </div>
  );
}

/** A card in the grid: still on the front frame, walking while hovered or focused. */
function TokenCard({ item, open }: { item: TokenItem; open: () => void }) {
  const url = useSheet(item);
  const [awake, setAwake] = useState(false);
  const scale = item.frame === 32 ? 3 : 2;
  return (
    <button
      type="button"
      className="tc-card"
      onClick={open}
      onPointerEnter={() => setAwake(true)}
      onPointerLeave={() => setAwake(false)}
      onFocus={() => setAwake(true)}
      onBlur={() => setAwake(false)}
    >
      <span className="tc-card-stage">
        {url ? (
          <SpriteWalker
            url={url}
            frame={item.frame}
            scale={scale}
            row={0}
            playing={awake && !reducedMotion()}
          />
        ) : (
          <span className="tc-card-note">{url === "" ? "无法读取" : "…"}</span>
        )}
      </span>
      <span className="tc-card-meta">
        <strong title={item.name}>{item.name}</strong>
        <small>
          <span className="tc-kind" data-kind={item.kind}>
            {kindNames[item.kind]}
          </span>
          {item.style === "png" ? `${item.frame} px` : styleNames[item.style]}
        </small>
      </span>
    </button>
  );
}

/** The full preview of a sheet: a big walking stage, directions, playback and every frame. */
function SheetPreview({ url, frame }: { url?: string; frame: 32 | 64 }) {
  const [row, setRow] = useState(0);
  const [playing, setPlaying] = useState(() => !reducedMotion());
  const [speed, setSpeed] = useState(1);
  const [picked, pick] = useState<{ row: number; column: number }>();
  return (
    <div className="tc-preview">
      <div className="tc-preview-stage">
        {url ? (
          <SpriteWalker
            url={url}
            frame={frame}
            scale={frame === 32 ? 6 : 3}
            row={picked?.row ?? row}
            playing={playing}
            speed={speed}
            still={picked?.column}
            label="棋子预览"
          />
        ) : (
          <span className="tc-card-note">{url === "" ? "无法读取图片" : "读取中…"}</span>
        )}
        <i className="ws-shadow" aria-hidden="true" />
      </div>
      <SpriteControls
        row={row}
        setRow={(r) => {
          setRow(r);
          pick(undefined);
        }}
        playing={playing}
        setPlaying={(p) => {
          setPlaying(p);
          pick(undefined);
        }}
        speed={speed}
        setSpeed={setSpeed}
      />
      <div className="tc-frames">
        <span>精灵图 · 点一帧单独查看</span>
        <SpriteSheet
          url={url}
          frame={frame}
          scale={frame === 32 ? 1.5 : 0.75}
          picked={picked}
          pick={pick}
          row={picked?.row ?? row}
        />
      </div>
    </div>
  );
}

function NameField({
  value,
  set,
  max,
}: {
  value: string;
  set: (value: string) => void;
  max: number;
}) {
  return (
    <label className="tc-name">
      <span>名字</span>
      <input
        className="p-input"
        value={value}
        maxLength={max}
        placeholder="给棋子起个名字"
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
}

/** Make a token with the generator, or change a generated one. */
function GeneratorDialog({
  library,
  editing,
  close,
  saved,
}: {
  library: TokenLibrary;
  editing?: TokenItem;
  close: () => void;
  saved: (item: TokenItem) => void;
}) {
  const { user } = useAuth();
  const [name, setName] = useState(editing?.name ?? `棋子 ${library.counts.generated + 1}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const full = library.counts.generated >= library.limits.generated;
  async function save(key: string, asNew: boolean, kind: "generated" | "uploaded" = "generated") {
    setBusy(true);
    setError("");
    try {
      const clean = name.trim() || "未命名棋子";
      saved(
        kind === "uploaded"
          ? await createToken({ kind: "uploaded", name: clean, sprite: key })
          : editing && !asNew
            ? await patchToken(editing.id, { name: clean, sprite: key, version: editing.version })
            : await createToken({ kind: "generated", name: clean, sprite: key }),
      );
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }
  return (
    <Modal title={editing ? `编辑「${editing.name}」` : "新建棋子"} wide close={close}>
      {error && (
        <p className="p-alert error" role="alert">
          {error}
        </p>
      )}
      <Workshop
        key={user?.id}
        owner={editing ? undefined : user?.id}
        characterName={name}
        current={editing?.recipe}
        actions={(key, ready, kind = "generated") => (
          <>
            <NameField value={name} set={setName} max={library.limits.name} />
            {editing && (
              <button
                type="button"
                className="p-btn"
                disabled={!ready || busy || full}
                title={full ? "生成的棋子已满 50 个" : undefined}
                onClick={() => save(key, true)}
              >
                <Plus />
                另存为新棋子
              </button>
            )}
            <button
              type="button"
              className="p-btn primary"
              disabled={
                !ready ||
                busy ||
                (kind === "uploaded"
                  ? library.counts.uploaded >= library.limits.uploaded
                  : !editing && full)
              }
              onClick={() => save(key, false, kind)}
            >
              <Check />
              {editing ? "保存修改" : "保存到目录"}
            </button>
          </>
        )}
      />
    </Modal>
  );
}

/** Upload a sheet, see every frame, then keep it (or replace an uploaded token's sheet). */
function UploadDialog({
  library,
  replacing,
  close,
  saved,
}: {
  library: TokenLibrary;
  replacing?: TokenItem;
  close: () => void;
  saved: (item: TokenItem) => void;
}) {
  const [sheet, setSheet] = useState<{ url: string; frame: 32 | 64 }>();
  const [name, setName] = useState(replacing?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function read(file?: File) {
    if (!file) return;
    setError("");
    try {
      const url = await uploadTokenPng(file);
      if (dataUrlBytes(url) > library.limits.pngBytes)
        throw Error(`整理后的精灵图超过 ${Math.round(library.limits.pngBytes / 1024)} KB`);
      const img = new Image();
      img.src = url;
      await img.decode();
      setSheet({ url, frame: img.width >= 192 ? 64 : 32 });
      if (!name) setName(file.name.replace(/\.png$/i, "").slice(0, library.limits.name));
    } catch (e) {
      setError(message(e));
    }
  }
  async function save() {
    if (!sheet) return;
    setBusy(true);
    setError("");
    try {
      const clean = name.trim() || "未命名棋子";
      saved(
        replacing
          ? await patchToken(replacing.id, {
              name: clean,
              sprite: sheet.url,
              version: replacing.version,
            })
          : await createToken({ kind: "uploaded", name: clean, sprite: sheet.url }),
      );
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }
  return (
    <Modal title={replacing ? `替换「${replacing.name}」的图片` : "上传精灵图"} wide close={close}>
      {error && (
        <p className="p-alert error" role="alert">
          {error}
        </p>
      )}
      <div className="tc-upload">
        <div
          className="tc-drop"
          data-dragging={dragging || undefined}
          data-filled={sheet ? true : undefined}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            read(e.dataTransfer.files[0]);
          }}
        >
          {sheet ? (
            <SheetPreview url={sheet.url} frame={sheet.frame} />
          ) : (
            <button type="button" className="tc-drop-pick" onClick={() => input.current?.click()}>
              <Upload />
              <strong>选择或拖入 PNG</strong>
              <span>
                3 列 × 4 行（正面、向左、向右、背面）的行走图，或带倒地一行的 3 × 5 精灵图； 每帧
                32、48 或 64 像素，文件不超过 2 MB。
              </span>
            </button>
          )}
          <input
            ref={input}
            type="file"
            accept="image/png"
            hidden
            onChange={(e) => {
              read(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
        <footer className="tc-upload-foot">
          {sheet && (
            <button type="button" className="p-btn" onClick={() => input.current?.click()}>
              <RefreshCw />
              换一张
            </button>
          )}
          <NameField value={name} set={setName} max={library.limits.name} />
          <button type="button" className="p-btn primary" disabled={!sheet || busy} onClick={save}>
            <Check />
            {replacing ? "替换图片" : "保存到目录"}
          </button>
        </footer>
      </div>
    </Modal>
  );
}

function DetailDialog({
  item,
  library,
  close,
  edit,
  replace,
  changed,
  removed,
}: {
  item: TokenItem;
  library: TokenLibrary;
  close: () => void;
  edit: () => void;
  replace: () => void;
  changed: (item: TokenItem) => void;
  removed: (id: string) => void;
}) {
  const url = useSheet(item);
  const [name, setName] = useState(item.name);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function rename() {
    const clean = name.trim();
    if (!clean || clean === item.name) return setName(item.name);
    setBusy(true);
    try {
      changed(await patchToken(item.id, { name: clean, version: item.version }));
      setError("");
    } catch (e) {
      setError(message(e));
      setName(item.name);
    }
    setBusy(false);
  }
  async function remove() {
    setBusy(true);
    try {
      await deleteToken(item.id);
      removed(item.id);
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }
  return (
    <Modal title={item.name} wide close={close}>
      {error && (
        <p className="p-alert error" role="alert">
          {error}
        </p>
      )}
      <div className="tc-detail">
        <SheetPreview url={url} frame={item.frame} />
        <aside className="tc-detail-side">
          <form
            className="tc-rename"
            onSubmit={(e) => {
              e.preventDefault();
              rename();
            }}
          >
            <NameField value={name} set={setName} max={library.limits.name} />
            {name.trim() !== item.name && (
              <button type="submit" className="p-btn small" disabled={busy || !name.trim()}>
                <Check />
                改名
              </button>
            )}
          </form>
          <dl className="tc-facts">
            <dt>来源</dt>
            <dd>{item.kind === "generated" ? "棋子生成器" : "上传的精灵图"}</dd>
            <dt>画风</dt>
            <dd>{item.style === "png" ? `${item.frame} px 像素` : styleNames[item.style]}</dd>
            {item.size !== undefined && (
              <>
                <dt>大小</dt>
                <dd>{(item.size / 1024).toFixed(1)} KB</dd>
              </>
            )}
            <dt>更新</dt>
            <dd>{new Date(item.updatedAt).toLocaleString("zh-CN", { hour12: false })}</dd>
          </dl>
          <div className="tc-detail-actions">
            {item.kind === "generated" ? (
              <button type="button" className="p-btn" onClick={edit}>
                <Pencil />
                在生成器中编辑
              </button>
            ) : (
              <button type="button" className="p-btn" onClick={replace}>
                <RefreshCw />
                替换图片
              </button>
            )}
            <button
              type="button"
              className="p-btn"
              disabled={!url}
              onClick={() => url && savePng(url, item.name)}
            >
              <Download />
              导出 PNG
            </button>
            {confirm ? (
              <div className="tc-confirm" role="group" aria-label="确认删除">
                <span>删除后不能恢复。</span>
                <button
                  type="button"
                  className="p-btn small danger"
                  disabled={busy}
                  onClick={remove}
                >
                  确认删除
                </button>
                <button
                  type="button"
                  className="p-btn small ghost"
                  onClick={() => setConfirm(false)}
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="p-btn ghost tc-delete"
                onClick={() => setConfirm(true)}
              >
                <Trash2 />
                删除
              </button>
            )}
          </div>
          <p className="tc-tip">
            在战术地图的「绑定棋子」窗口里，从「我的棋子」选它就能用在角色卡上。
          </p>
        </aside>
      </div>
    </Modal>
  );
}

/** Three of the generator's presets, walking: the empty catalog's picture. */
function EmptyParade() {
  const keys = [miniPresets[0], miniPresets[2], miniPresets[4]].map((v) => miniRecipe(v));
  return (
    <div className="tc-parade" aria-hidden="true">
      {keys.map((key, i) => (
        <ParadeWalker key={key} recipe={key} row={[2, 0, 1][i]} />
      ))}
    </div>
  );
}
function ParadeWalker({ recipe, row }: { recipe: string; row: number }) {
  const url = usePreview(recipe);
  return url ? (
    <SpriteWalker url={url} frame={32} scale={3} row={row} playing={!reducedMotion()} />
  ) : (
    <span style={{ width: 96, height: 96 }} />
  );
}

type Open =
  | { kind: "create" }
  | { kind: "upload" }
  | { kind: "detail"; id: string }
  | { kind: "edit"; id: string }
  | { kind: "replace"; id: string };

export default function TokenCatalogPage() {
  const [library, setLibrary] = useState<TokenLibrary>();
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<Open>();
  const load = useCallback(() => {
    listTokens().then(
      (data) => {
        setLibrary(data);
        setError("");
      },
      (e) => setError(message(e)),
    );
  }, []);
  useEffect(load, [load]);

  const put = (item: TokenItem) =>
    setLibrary((lib) => {
      if (!lib) return lib;
      const known = lib.items.some((i) => i.id === item.id);
      const items = known
        ? lib.items.map((i) => (i.id === item.id ? item : i))
        : [item, ...lib.items];
      const counts = { ...lib.counts };
      if (!known) counts[item.kind] += 1;
      return { ...lib, items, counts };
    });
  const drop = (id: string) =>
    setLibrary((lib) => {
      if (!lib) return lib;
      const gone = lib.items.find((i) => i.id === id);
      const counts = { ...lib.counts };
      if (gone) counts[gone.kind] -= 1;
      return { ...lib, items: lib.items.filter((i) => i.id !== id), counts };
    });

  const items = library?.items.filter((i) => filter === "all" || i.kind === filter) ?? [];
  const current = open && "id" in open ? library?.items.find((i) => i.id === open.id) : undefined;
  const upFull = library ? library.counts.uploaded >= library.limits.uploaded : false;

  return (
    <div className="tc tm-themed">
      <header className="p-head tc-head">
        <div>
          <h1>沙盘棋子目录</h1>
          <p>为战术地图准备的棋子外观。生成器做的和上传的精灵图分开计数，互不占用。</p>
        </div>
        <div className="p-actions">
          <button
            type="button"
            className="p-btn"
            disabled={!library || upFull}
            title={upFull ? "上传的棋子已满 10 个，删掉一个再上传" : undefined}
            onClick={() => setOpen({ kind: "upload" })}
          >
            <Upload size={16} />
            上传精灵图
          </button>
          <button
            type="button"
            className="p-btn primary"
            disabled={!library}
            onClick={() => setOpen({ kind: "create" })}
          >
            <Sparkles size={16} />
            新建棋子
          </button>
        </div>
      </header>

      {error && (
        <p className="p-alert error" role="alert">
          {error}{" "}
          <button type="button" className="p-btn small ghost" onClick={load}>
            重试
          </button>
        </p>
      )}

      {library && (
        <>
          <div className="tc-bar">
            <div className="p-tabs tc-tabs" role="tablist" aria-label="筛选">
              {(
                [
                  ["all", "全部", library.items.length],
                  ["generated", "生成", library.counts.generated],
                  ["uploaded", "上传", library.counts.uploaded],
                ] as const
              ).map(([id, label, n]) => (
                <button
                  type="button"
                  role="tab"
                  key={id}
                  aria-selected={filter === id}
                  className={`p-tab${filter === id ? " active" : ""}`}
                  onClick={() => setFilter(id)}
                >
                  {label}
                  <span className="tc-count">{n}</span>
                </button>
              ))}
            </div>
            <div className="tc-quotas">
              <Quota
                label="生成"
                used={library.counts.generated}
                limit={library.limits.generated}
                hint="用生成器做的棋子，最多保留 50 个"
              />
              <Quota
                label="上传"
                used={library.counts.uploaded}
                limit={library.limits.uploaded}
                hint="上传的精灵图，最多保留 10 个"
              />
            </div>
          </div>

          {library.items.length === 0 ? (
            <div className="p-empty tc-empty">
              <EmptyParade />
              <h2>还没有自己的棋子</h2>
              <p>
                用生成器拼一个，或者上传画好的精灵图。存在这里的棋子可以在任何一桌的战术地图里绑定到角色卡。
              </p>
              <div className="p-actions">
                <button
                  type="button"
                  className="p-btn primary"
                  onClick={() => setOpen({ kind: "create" })}
                >
                  <Sparkles size={16} />
                  新建棋子
                </button>
                <button type="button" className="p-btn" onClick={() => setOpen({ kind: "upload" })}>
                  <Upload size={16} />
                  上传精灵图
                </button>
              </div>
            </div>
          ) : items.length === 0 ? (
            <div className="p-empty">
              {filter === "generated" ? "还没有用生成器做的棋子。" : "还没有上传的棋子。"}
            </div>
          ) : (
            <div className="tc-grid">
              {items.map((item) => (
                <TokenCard
                  key={item.id}
                  item={item}
                  open={() => setOpen({ kind: "detail", id: item.id })}
                />
              ))}
              {filter !== "uploaded" && (
                <button
                  type="button"
                  className="tc-card tc-card-new"
                  onClick={() => setOpen({ kind: "create" })}
                >
                  <span className="tc-card-stage">
                    <Plus />
                  </span>
                  <span className="tc-card-meta">
                    <strong>新建棋子</strong>
                    <small>还能存 {library.limits.generated - library.counts.generated} 个</small>
                  </span>
                </button>
              )}
            </div>
          )}

          {open?.kind === "create" && (
            <GeneratorDialog
              library={library}
              close={() => setOpen(undefined)}
              saved={(item) => {
                put(item);
                setOpen({ kind: "detail", id: item.id });
              }}
            />
          )}
          {open?.kind === "upload" && (
            <UploadDialog
              library={library}
              close={() => setOpen(undefined)}
              saved={(item) => {
                put(item);
                setOpen({ kind: "detail", id: item.id });
              }}
            />
          )}
          {open?.kind === "detail" && current && (
            <DetailDialog
              key={current.id + current.version}
              item={current}
              library={library}
              close={() => setOpen(undefined)}
              edit={() => setOpen({ kind: "edit", id: current.id })}
              replace={() => setOpen({ kind: "replace", id: current.id })}
              changed={put}
              removed={(id) => {
                drop(id);
                setOpen(undefined);
              }}
            />
          )}
          {open?.kind === "edit" && current && (
            <GeneratorDialog
              library={library}
              editing={current}
              close={() => setOpen({ kind: "detail", id: current.id })}
              saved={(item) => {
                put(item);
                setOpen({ kind: "detail", id: item.id });
              }}
            />
          )}
          {open?.kind === "replace" && current && (
            <UploadDialog
              library={library}
              replacing={current}
              close={() => setOpen({ kind: "detail", id: current.id })}
              saved={(item) => {
                put(item);
                setOpen({ kind: "detail", id: item.id });
              }}
            />
          )}
        </>
      )}
      {!library && !error && <p className="tc-loading">正在读取棋子目录…</p>}
    </div>
  );
}
