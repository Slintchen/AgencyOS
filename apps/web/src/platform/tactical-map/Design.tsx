import { useEffect, useRef, useState } from "react";
import { X, UserRoundPen, Upload, Flashlight } from "lucide-react";
import { useAuth } from "../../Auth";
import { Workshop, usePreview } from "./Workshop";
import { uploadTokenPng } from "./artist/files";
import { MyTokens } from "../tokens/MyTokens";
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
  const { user } = useAuth();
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
      set(await uploadTokenPng(file));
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
          上传精灵图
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
        PNG 每帧 32、48 或 64
        像素，三列四行，依次为正面、向左、向右、背面。可选第五行，中间放倒地帧，左右留空。
        上传或从「我的棋子」选好后直接点「保存所选形象」。使用下方生成器时，先点「应用到棋子」。
      </small>
      {err && <p role="alert">{err}</p>}
      <MyTokens
        choose={(v) => {
          set(v);
          error("");
        }}
        fail={error}
      />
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
        key={user?.id}
        owner={user?.id}
        characterName={card?.name}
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
