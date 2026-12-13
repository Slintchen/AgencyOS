import { useEffect, useRef, useState } from "react";
import { X, UserRoundPen, Upload, Flashlight } from "lucide-react";
import { Workshop, usePreview } from "./Workshop";
import { canvas, decodePng, readPng } from "./artist/files";
import { type Send, type View } from "./live";

export function Design({
  title,
  view,
  cardId,
  send,
  close,
}: {
  title: string;
  view: View;
  cardId: string;
  send: Send;
  close: () => void;
}) {
  const card = view.cards.find((c) => c.id === cardId);
  const d = view.designs.find((d) => d.id === cardId);
  const [sprite, set] = useState(d?.sprite ?? ""),
    [err, error] = useState(""),
    [lamp, light] = useState(d?.lamp ?? { name: "手电筒", range: 12, angle: 60 });
  const dlg = useRef<HTMLDialogElement>(null);
  const url = usePreview(sprite);
  useEffect(() => {
    dlg.current?.showModal();
  }, []);
  async function upload(file: File) {
    try {
      if (file.size > 2_000_000) throw Error("PNG 不得超过 2 MB");
      const data = await readPng(file);
      const header = new DataView(await file.slice(0, 24).arrayBuffer());
      const size = header.getUint32(16) === 96 ? 32 : 64;
      const { image, kind } = await decodePng(data, size);
      const ctx = canvas(size * 3, size * 5);
      ctx.drawImage(image, 0, 0);
      if (kind === "walk") {
        ctx.save();
        ctx.translate(size * 2, size * 4);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(image, size, 0, size, size, 0, 0, size, size);
        ctx.restore();
      }
      set(ctx.canvas.toDataURL());
      error("");
    } catch (e) {
      error((e as Error).message);
    }
  }
  return (
    <dialog ref={dlg} className="tm-fitting tm-design" aria-label={title} onClose={close}>
      <div className="tm-row">
        <h2>
          {title} · {card?.name}
        </h2>
        <button title="关闭" onClick={close}>
          <X />
        </button>
      </div>
      <div className="tm-design-row">
        <b
          style={{ backgroundImage: `url(${url ?? (sprite.startsWith("data:") ? sprite : "")})` }}
        />
        <span>
          移动 {card?.movement ?? view.settings.move} 格 · 视野{" "}
          {card?.vision ?? view.settings.vision} 格
        </span>
        <label className="tm-upload">
          <Upload />
          上传序列帧
          <input
            type="file"
            accept="image/png"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
              e.target.value = "";
            }}
          />
        </label>
        <button
          className="tm-primary"
          onClick={async () => {
            if (await send({ op: "design", id: cardId, sprite })) close();
            else error("保存失败，请检查状态后重试");
          }}
        >
          {sprite ? "保存所选形象" : "使用默认棋子"}
        </button>
      </div>
      <small>
        PNG 每帧 32 或 64 像素，三列四向。第五行可选，倒地放中间。选择下方「应用到棋子」后再保存。
      </small>
      {err && <p role="alert">{err}</p>}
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
              if (!(await send({ op: "design", id: cardId, lamp }))) error("申请失败，请检查数值");
            }}
          >
            提交审核
          </button>
        </div>
      </details>
      <Workshop
        current={sprite}
        apply={(v) => {
          set(v);
          error("");
          dlg.current?.scrollTo(0, 0);
        }}
      />
      <button onClick={() => set("")}>
        <UserRoundPen />
        恢复默认棋子
      </button>
    </dialog>
  );
}
