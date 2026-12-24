import { useEffect, useRef, useState } from "react";
import { X, UserRoundPen, Upload, Flashlight } from "lucide-react";
import { useAuth } from "../../Auth";
import { Workshop, usePreview } from "./Workshop";
import { uploadTokenPng } from "./artist/files";
import { MyTokens } from "../tokens/MyTokens";
import { type Send, type View } from "./live";
import slime from "./pieces/presets/slime.png?inline";
import wolf from "./pieces/presets/wolf.png?inline";
import pixie from "./pieces/presets/pixie.png?inline";
import skeleton from "./pieces/presets/skeleton.png?inline";

// Ship actual atlas bytes via design, so older clients need no preset registry.
const presets = [
  ["史莱姆", slime],
  ["狼", wolf],
  ["小精灵", pixie],
  ["骷髅", skeleton],
] as const;

export function Design({
  title,
  monster = false,
  view,
  cardId,
  send,
  close,
}: {
  title: string;
  monster?: boolean;
  view: View;
  cardId: string;
  send: Send;
  close: () => void;
}) {
  const { user } = useAuth();
  const card = view.cards.find((c) => c.id === cardId);
  const d = view.designs.find((d) => d.id === cardId);
  const [sprite, set] = useState(d?.sprite ?? ""),
    [err, error] = useState(""),
    [lamp, light] = useState(d?.lamp ?? { name: "手电筒", range: 12, angle: 60 });
  const dlg = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [generator, showGenerator] = useState(!monster);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const selection = useRef(0);
  const heading = monster ? "怪物棋子外观" : title;
  const url = usePreview(sprite);
  useEffect(() => {
    dlg.current?.showModal();
  }, []);
  function choose(value: string) {
    selection.current++;
    setLoading(false);
    set(value);
    error("");
  }
  async function upload(file: File) {
    const ticket = ++selection.current;
    setLoading(true);
    error("");
    try {
      const value = await uploadTokenPng(file, monster);
      if (ticket === selection.current) choose(value);
    } catch (e) {
      if (ticket === selection.current) error((e as Error).message);
    } finally {
      if (ticket === selection.current) setLoading(false);
    }
  }
  return (
    <dialog
      ref={dlg}
      className="tm-fitting tm-design"
      aria-label={heading}
      onClose={close}
      data-monster={monster}
      data-generator={generator}
      onCancel={(e) => {
        if (saving) e.preventDefault();
      }}
    >
      <div className="tm-row">
        <h2>
          {heading} · {card?.name}
        </h2>
        <button title="关闭" disabled={saving} onClick={close}>
          <X />
        </button>
      </div>
      <div inert={saving}>
        {monster && (
          <div className="tw-monster-presets" role="group" aria-label="怪物预设">
            {presets.map(([name, png]) => (
              <button
                type="button"
                key={name}
                aria-pressed={sprite === png}
                onClick={() => choose(png)}
              >
                <span
                  className="tw-preset-art"
                  aria-hidden
                  style={{ backgroundImage: `url(${png})` }}
                />
                {name}
              </button>
            ))}
          </div>
        )}
        <div className="tm-design-row">
          <b
            style={{ backgroundImage: `url(${url ?? (sprite.startsWith("data:") ? sprite : "")})` }}
          >
            {monster && !sprite && "默认"}
          </b>
          {monster ? (
            <button
              type="button"
              aria-expanded={generator}
              onClick={() => showGenerator(!generator)}
            >
              <UserRoundPen />
              平台生成器
            </button>
          ) : (
            <span>
              移动 {card?.movement ?? view.settings.move} 格 · 视野{" "}
              {card?.vision ?? view.settings.vision} 格
            </span>
          )}
          <button type="button" className="tm-upload" onClick={() => input.current?.click()}>
            <Upload />
            {loading ? "读取中…" : monster ? "上传 PNG" : "上传精灵图"}
          </button>
          <input
            ref={input}
            type="file"
            accept="image/png"
            aria-label="上传精灵图"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
              e.target.value = "";
            }}
          />
          <button
            className="tm-primary"
            disabled={loading || saving}
            onClick={async () => {
              setSaving(true);
              if (await send({ op: "design", id: cardId, sprite })) close();
              else {
                setSaving(false);
                error("保存失败，请检查状态后重试");
              }
            }}
          >
            {sprite ? "保存所选形象" : "使用默认棋子"}
          </button>
        </div>
        <small>
          PNG 不超过 2 MB。{monster && "64×64 单帧会沿用同一造型，自动生成倒地帧。"}
          精灵图每帧 32、48 或 64
          像素，三列四行，依次为正面、向左、向右、背面。可选第五行，中间放倒地帧，左右留空。
          {generator && "使用生成器时先点「应用到棋子」，再保存所选形象。"}
        </small>
        {err && <p role="alert">{err}</p>}
        {generator && (
          <Workshop
            key={user?.id}
            owner={user?.id}
            characterName={card?.name}
            current={sprite}
            apply={(v) => {
              choose(v);
              dlg.current?.scrollTo(0, 0);
            }}
          />
        )}
        <MyTokens choose={choose} fail={error} />
        <details>
          <summary>
            <Flashlight /> 携带光源 · {d?.approved ? "已审核" : d?.lamp ? "待审核" : "未申请"}
          </summary>
          {!!card?.equipment?.length && (
            <label>
              从背包选择
              <select
                value={card.equipment.includes(lamp.name) ? lamp.name : ""}
                onChange={(e) => light({ ...lamp, name: e.target.value })}
              >
                <option value="">自定义光源</option>
                {[...new Set(card.equipment)].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          )}
          <div className="tm-design-row">
            <label>
              名称
              <input
                value={lamp.name}
                maxLength={40}
                onChange={(e) => light({ ...lamp, name: e.target.value })}
              />
            </label>
            <label>
              范围（格）
              <input
                type="number"
                min={1}
                max={64}
                value={lamp.range}
                onChange={(e) => light({ ...lamp, range: +e.target.value })}
              />
            </label>
            <label>
              角度
              <input
                type="number"
                min={1}
                max={360}
                value={lamp.angle}
                onChange={(e) => light({ ...lamp, angle: +e.target.value })}
              />
            </label>
            <button
              onClick={async () => {
                if (!(await send({ op: "design", id: cardId, lamp })))
                  error("申请失败，请检查数值");
              }}
            >
              提交审核
            </button>
          </div>
        </details>
        <button onClick={() => choose("")}>
          <UserRoundPen />
          恢复默认棋子
        </button>
      </div>
    </dialog>
  );
}
