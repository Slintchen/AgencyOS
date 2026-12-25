import { useContext, useRef, useState, type PointerEvent } from "react";
import { MapSession } from "./mapSession";
import {
  ImagePlus,
  FlipHorizontal2,
  FlipVertical2,
  RotateCw,
  FolderOpen,
  LockKeyhole,
  EyeOff,
  Plus,
  Trash2,
  X,
  Check,
  Upload,
  Copyright,
  Expand,
  ArrowUpRight,
} from "lucide-react";
import { investigationRelease } from "../../investigationRelease";
import { investigation, investigationSheets, itemAt } from "./investigation";
import { actorOf, actors, getSheet, groups, library, readNotices } from "./library";
import { names, pawn, colors } from "./inn";
import { importPng, type Sheet } from "./sheets";
import {
  controllable,
  openPosition,
  objectStamp,
  sheetStride,
  single,
  type Scene,
  type Stamp,
  type Mode,
  type Pawn,
} from "./model";
import portraits from "./pawns.png";
import { footprint, turn } from "./transform";
import { terrainBase, terrainNames, terrainSlot } from "./terrain";
import { innWall } from "./walls";
import tiles from "./inn.png";
import { Tailor, usePreview } from "./Workshop";
import { styleOf } from "./costume";

function Portrait({ p }: { p: Pawn }) {
  const generated = usePreview(p.sprite);
  const url = generated || actorOf(p.sprite)?.url;
  return (
    <b
      style={{
        backgroundImage: `url(${url ?? portraits})`,
        backgroundSize: url ? "300% 500%" : undefined,
        backgroundPosition: url ? `50% ${p.down ? 100 : 0}%` : `${(p.portrait * 100) / 3}% center`,
      }}
    />
  );
}

export function Credits() {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  return (
    <>
      <button
        type="button"
        title="素材署名与许可"
        aria-label="素材署名与许可"
        onClick={async () => {
          ref.current?.showModal();
          try {
            setText(await readNotices());
          } catch {
            setText("署名文件加载失败，请重新打开。");
          }
        }}
      >
        <Copyright />
      </button>
      <dialog className="tm-notices" ref={ref} aria-label="素材署名与许可">
        <div className="tm-row">
          <h2>素材署名与许可</h2>
          <button title="关闭" onClick={() => ref.current?.close()}>
            <X />
          </button>
        </div>
        <a className="tm-release" href={investigationRelease} target="_blank" rel="noreferrer">
          调查场景像素素材集 · GitHub Releases <ArrowUpRight />
        </a>
        <pre>{text || "正在读取…"}</pre>
      </dialog>
    </>
  );
}

export function Palette({
  sheets,
  stamp,
  choose,
  add,
  transform,
  manage,
}: {
  transform: (stamp: Stamp) => void;
  manage: () => void;
  sheets: Sheet[];
  stamp: Stamp;
  choose: (v: Stamp) => void;
  add: (s: Sheet) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const session = useContext(MapSession);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const start = useRef<number | null>(null);
  const sheetId = Math.floor((stamp.tile - 1) / sheetStride);
  const sheet = getSheet(sheets, sheetId);
  const pack = investigationSheets.get(sheetId);
  const items = stamp.whole && pack?.items;
  const [wide, setWide] = useState(false);
  const { columns, rows } = sheet;
  const cats = [
    ...new Set(
      sheets
        .slice(1)
        .filter((s) => !s.removed)
        .map((s) => s.category || "未分类"),
    ),
  ];
  const dims = footprint(stamp);
  const index = (stamp.tile - 1) % sheetStride;
  const label = (i: number) =>
    sheetId === terrainSlot
      ? terrainNames[i]
      : sheetId === 0
        ? names[i]
        : (itemAt(sheetId, i)?.name ?? `图块 ${(i % columns) + 1}, ${Math.floor(i / columns) + 1}`);
  function drag(e: PointerEvent<HTMLDivElement>) {
    if (start.current === null) return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = Math.floor(((e.clientX - box.x) * columns) / box.width),
      y = Math.floor(((e.clientY - box.y) * rows) / box.height);
    if (x < 0 || y < 0 || x >= columns || y >= rows) return;
    const sx = start.current % columns,
      sy = Math.floor(start.current / columns);
    choose({
      tile: sheetId * sheetStride + 1 + Math.min(sx, x) + Math.min(sy, y) * columns,
      width: Math.abs(x - sx) + 1,
      height: Math.abs(y - sy) + 1,
      columns,
    });
  }
  return (
    <>
      <div className="tm-row">
        <h3>图块集</h3>
        <button title="自定义素材库" aria-label="自定义素材库" onClick={manage}>
          <FolderOpen />
        </button>
        {columns > 6 && (
          <button
            title="展开图集"
            aria-label="展开图集"
            aria-pressed={wide}
            onClick={() => setWide(!wide)}
          >
            <Expand />
          </button>
        )}
        <button
          className="tm-link"
          onClick={() => {
            setError("");
            dialog.current?.showModal();
          }}
        >
          <ImagePlus />
          导入 PNG
        </button>
      </div>
      <select
        aria-label="图块集"
        value={sheetId}
        onChange={(e) => {
          setWide(false);
          choose(objectStamp(Number(e.target.value) * sheetStride + 1));
        }}
      >
        <option value={0}>
          {sheets[0].name} · {sheets[0].size} px
        </option>
        {cats.map((c) => (
          <optgroup label={"我的素材 · " + c} key={c}>
            {sheets.map((s, id) =>
              id > 0 && !s.removed && (s.category || "未分类") === c ? (
                <option key={id} value={id}>
                  {s.name} · {s.size} px
                </option>
              ) : null,
            )}
          </optgroup>
        ))}
        {groups.map((group) => (
          <optgroup key={group} label={group}>
            {[...library]
              .filter(([, s]) => s.group === group)
              .map(([id, s]) => (
                <option key={id} value={id}>
                  {s.name} · {s.size} px
                </option>
              ))}
          </optgroup>
        ))}
      </select>
      {sheetId !== terrainSlot && (
        <div className="tm-transform">
          <button
            title="顺时针旋转 90°"
            onClick={() => transform({ ...stamp, op: turn(stamp.op ?? 0, "rotate") })}
          >
            <RotateCw />
          </button>
          <button
            title="水平翻转"
            onClick={() => transform({ ...stamp, op: turn(stamp.op ?? 0, "flipX") })}
          >
            <FlipHorizontal2 />
          </button>
          <button
            title="垂直翻转"
            onClick={() => transform({ ...stamp, op: turn(stamp.op ?? 0, "flipY") })}
          >
            <FlipVertical2 />
          </button>
          <button disabled={!stamp.op} onClick={() => transform({ ...stamp, op: 0 })}>
            复位
          </button>
          <small>
            {((stamp.op ?? 0) % 4) * 90}°{(stamp.op ?? 0) >= 4 ? " 镜像" : ""}
          </small>
        </div>
      )}
      {pack && (
        <div className="tm-pack-controls">
          <div className="tm-segment">
            <button
              aria-pressed={!!items}
              onClick={() =>
                choose(objectStamp(itemAt(sheetId, index) ? stamp.tile : sheetId * sheetStride + 1))
              }
            >
              整件
            </button>
            <button aria-pressed={!items} onClick={() => choose(single(stamp.tile))}>
              逐格
            </button>
          </div>
          <a
            className="tm-release"
            aria-label="前往 GitHub Releases 下载整组素材"
            title="前往 GitHub Releases 下载整组素材"
            href={investigationRelease}
            target="_blank"
            rel="noreferrer"
          >
            GitHub 下载
            <ArrowUpRight />
          </a>
        </div>
      )}
      <div
        className={wide && columns > 6 ? "tm-scroll tm-wide" : "tm-scroll"}
        key={sheetId}
        onKeyDown={(e) => {
          if (e.key === "Escape") setWide(false);
        }}
      >
        {wide && columns > 6 && (
          <button
            className="tm-collapse"
            title="收起图集"
            aria-label="收起图集"
            onClick={() => setWide(false)}
          >
            <X />
          </button>
        )}
        {items ? (
          <div className="tm-pack-grid">
            {items.map((item) => {
              const offset = item.y * columns + item.x;
              const cell = wide ? 32 : 23;
              return (
                <button
                  key={offset}
                  aria-pressed={index === offset}
                  title={`${item.name} · ${item.width} × ${item.height} 格`}
                  onClick={() => {
                    choose(objectStamp(sheetId * sheetStride + offset + 1));
                    setWide(false);
                  }}
                >
                  <b
                    style={{
                      backgroundImage: `url("${sheet.url}")`,
                      width: item.width * cell,
                      height: item.height * cell,
                      backgroundSize: `${columns * cell}px ${rows * cell}px`,
                      backgroundPosition: `${-item.x * cell}px ${-item.y * cell}px`,
                    }}
                  />
                  <span>{item.name}</span>
                </button>
              );
            })}
          </div>
        ) : sheetId === terrainSlot ? (
          <div className="tm-terrains">
            {terrainNames.map((name, i) => {
              const pos = terrainBase[i];
              return (
                <button
                  key={name}
                  aria-pressed={i === index}
                  onClick={() => choose(single(terrainSlot * sheetStride + 1 + i))}
                >
                  <b
                    style={{
                      backgroundImage: `url(${tiles})`,
                      backgroundPosition: `${(pos % 5) * 25}% ${(Math.floor(pos / 5) * 100) / 9}%`,
                    }}
                  />
                  {name}
                </button>
              );
            })}
          </div>
        ) : (
          <div
            className="tm-palette"
            style={{
              gridTemplateColumns: `repeat(${columns},1fr)`,
              minWidth: columns * (wide || !library.has(sheetId) ? 34 : 16),
              maxWidth: columns * 52,
              backgroundImage: `url("${sheet.url}")`,
            }}
            onPointerDown={(e) => {
              const i = (e.target as HTMLElement).dataset.index;
              if (i === undefined) return;
              start.current = Number(i);
              e.currentTarget.setPointerCapture(e.pointerId);
              drag(e);
            }}
            onPointerMove={drag}
            onPointerUp={(e) => {
              drag(e);
              start.current = null;
              setWide(false);
            }}
            onPointerCancel={() => {
              start.current = null;
            }}
          >
            {Array.from({ length: columns * rows }, (_, i) => (
              <button
                key={i}
                data-index={i}
                title={label(i)}
                aria-label={label(i)}
                onClick={(e) => {
                  if (e.detail === 0) choose(single(sheetId * sheetStride + i + 1));
                }}
              />
            ))}
            <b
              style={{
                left: `${((index % columns) * 100) / columns}%`,
                top: `${(Math.floor(index / columns) * 100) / rows}%`,
                width: `${(stamp.width * 100) / columns}%`,
                height: `${(stamp.height * 100) / rows}%`,
              }}
            />
          </div>
        )}
      </div>
      <div className="tm-row tm-info">
        <strong>{label(index)}</strong>
        <span>
          {dims.width} × {dims.height} 格
        </span>
      </div>
      {pack && (
        <small className="tm-pack-credit">
          {investigation.author} ·{" "}
          <a href={investigation.licenseUrl} target="_blank" rel="noreferrer">
            {investigation.license}
          </a>
        </small>
      )}
      {!pack && sheetId !== terrainSlot && (
        <small>
          {innWall(stamp.tile) ? "同层墙体自动连接 · 门窗随墙拼接" : "拖选多个图块可组合成笔刷"}
        </small>
      )}
      <dialog
        ref={dialog}
        aria-label="导入图块集"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const data = new FormData(form);
            setBusy(true);
            setError("");
            try {
              const next = await importPng(
                data.get("file") as File,
                Number(data.get("size")),
                !!session,
              );
              add({ ...next, category: String(data.get("category")).trim() || "未分类" });
              dialog.current?.close();
              form.reset();
            } catch (err) {
              setError(err instanceof Error ? err.message : "导入失败");
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="tm-row">
            <h2>导入图块集</h2>
            <button
              type="button"
              title="关闭"
              disabled={busy}
              onClick={() => dialog.current?.close()}
            >
              <X />
            </button>
          </div>
          <p>
            选取有权使用的普通 PNG 图集，{session ? "保存后随剧本一起携带" : "只保存在当前浏览器"}
            。暂不支持 A1–A4 自动图块拼接或工程脚本。
          </p>
          <label>
            素材分类
            <input name="category" placeholder="例如：室内家具" maxLength={24} />
          </label>
          <label>
            图块边长
            <select name="size" defaultValue="48">
              {[16, 24, 32, 48, 64].map((size) => (
                <option key={size} value={size}>
                  {size} px
                </option>
              ))}
            </select>
          </label>
          <label>
            PNG 文件 · 最大 3 MB
            <input required type="file" name="file" accept="image/png" />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="tm-primary" disabled={busy}>
            <Upload />
            导入图集
          </button>
        </form>
      </dialog>
    </>
  );
}

export function Roster({
  free,
  map,
  selected,
  select,
  mode,
  commit,
}: {
  free: boolean;
  map: Scene;
  selected: string;
  select: (id: string) => void;
  mode: Mode;
  commit: (scene: Scene) => void;
}) {
  const current = map.pawns.find((p) => p.id === selected);
  const style = styleOf(current?.sprite);
  const undrawn = usePreview(current?.sprite) === "";
  const editable = mode !== "player";
  function patch(part: Partial<Pawn>) {
    commit({ ...map, pawns: map.pawns.map((p) => (p === current ? { ...p, ...part } : p)) });
  }
  const firstOpen = openPosition(map, free);
  return (
    <>
      <div className="tm-row">
        <h3>场上棋子 · {map.pawns.length}</h3>
        {editable && (
          <button
            className="tm-link"
            disabled={!firstOpen || map.pawns.length >= 32}
            onClick={() => {
              if (!firstOpen) return;
              const p = firstOpen,
                value = pawn(crypto.randomUUID(), "新棋子", map.pawns.length % 4, p.x, p.y);
              commit({ ...map, pawns: [...map.pawns, value] });
              select(value.id);
            }}
          >
            <Plus />
            添加
          </button>
        )}
      </div>
      <div className="tm-roster">
        {map.pawns.map((p) => (
          <button
            className="tm-person"
            key={p.id}
            aria-pressed={selected === p.id}
            onClick={() => select(p.id)}
          >
            <Portrait p={p} />
            <span>
              <strong>{p.name}</strong>
              <small>
                {p.player ? "玩家控制" : "主持控制"}
                {!free && ` · ${p.x}, ${p.y}`}
              </small>
            </span>
            {p.hidden && <EyeOff />}
            {p.locked && <LockKeyhole />}
          </button>
        ))}
      </div>
      {current && editable ? (
        <div className="tm-detail">
          <div className="tm-row">
            <h3>棋子设置</h3>
            <button
              title="移除棋子"
              onClick={() => {
                commit({ ...map, pawns: map.pawns.filter((p) => p !== current) });
                select("");
              }}
            >
              <Trash2 />
            </button>
          </div>
          <input
            aria-label="棋子名"
            key={current.id + current.name}
            defaultValue={current.name}
            maxLength={12}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (name && name !== current.name) patch({ name });
              else e.target.value = current.name;
            }}
          />
          <select
            aria-label="棋子外观"
            value={current.sprite ?? ""}
            onChange={(e) => patch({ sprite: e.target.value || undefined, down: false, facing: 0 })}
          >
            <option value="">经典棋子</option>
            {style && <option value={current.sprite}>{style} · 自定义造型</option>}
            {actors.map((a) => (
              <option key={a.file} value={a.file}>
                LPC · {a.name}
              </option>
            ))}
          </select>
          <Tailor key={current.id} current={current.sprite} apply={(sprite) => patch({ sprite })} />
          {undrawn && (
            <small role="alert">
              造型没有画出来，地图上暂时显示经典棋子。造型仍保存在地图里，可以刷新页面重试。
            </small>
          )}
          {current.sprite ? (
            <button
              className="tm-check"
              aria-pressed={!!current.down}
              onClick={() => patch({ down: !current.down })}
            >
              <span>{current.down && <Check />}</span>倒地
            </button>
          ) : (
            <div className="tm-avatars">
              {colors.map((color, i) => (
                <button
                  key={i}
                  title={`外观 ${i + 1}`}
                  aria-pressed={current.portrait === i}
                  style={{ borderColor: current.portrait === i ? color : undefined }}
                  onClick={() => patch({ portrait: i })}
                >
                  <b
                    style={{
                      backgroundImage: `url(${portraits})`,
                      backgroundPosition: `${(i * 100) / 3}% center`,
                    }}
                  />
                </button>
              ))}
            </div>
          )}
          {(
            [
              ["player", "交给玩家控制"],
              ["hidden", "向玩家隐藏"],
              ["locked", "锁定试跑位置"],
            ] as const
          ).map(([field, label]) => (
            <button
              className="tm-check"
              key={field}
              aria-pressed={current[field]}
              onClick={() => patch({ [field]: !current[field] })}
            >
              <span>{current[field] && <Check />}</span>
              {label}
            </button>
          ))}
        </div>
      ) : (
        <p>
          {current && !controllable(current, mode)
            ? "这枚棋子由主持人控制或已锁定。"
            : mode === "player"
              ? "只可移动已交给玩家且未锁定的棋子。"
              : "选中棋子后可调整位置、外观和控制权。"}
        </p>
      )}
    </>
  );
}
