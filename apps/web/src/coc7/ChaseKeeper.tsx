import { useState } from "react";
import type { ChaseAction, ChaseOption, ChaseView } from "./chase";
import { KeeperForm, RouteEditor, UnitEditor } from "./ChaseSetup";
import { adjustment, blankUnit, prepareUnits, readRoute, reviewEffect } from "./chaseSetupModel";
import "./chaseKeeper.css";

type Controls = { chase: ChaseView; send: (body: ChaseAction) => void };

function UnitControls({ chase, send }: Controls) {
  const [selection, setSelection] = useState(chase.current);
  const unit = chase.units.find((u) => u.id === selection) ?? chase.units[0];
  if (!unit) return <span>场上没有移动单元。可补充单元或继续口述。</span>;
  return (
    <KeeperForm name="adjust" submit={(data) => send(adjustment(unit.id, data, chase.finish))}>
      <label>
        手调单元
        <select name="unitId" value={unit.id} onChange={(e) => setSelection(e.target.value)}>
          {chase.units.map((u) => (
            <option value={u.id} key={u.id}>
              {u.label} · {u.driver.name} · 第 {u.position} 格
            </option>
          ))}
        </select>
      </label>
      <div
        className="coc-chase-kp-grid"
        key={[unit.id, unit.position, unit.speed, unit.actions, unit.dex].join(":")}
      >
        <label>
          位置
          <input
            type="number"
            name="position"
            min={0}
            max={chase.finish}
            placeholder={String(unit.position)}
          />
        </label>
        <label>
          速度
          <input type="number" name="speed" min={1} max={100} placeholder={String(unit.speed)} />
        </label>
        <label>
          剩余行动点
          <input
            type="number"
            name="actions"
            min={0}
            max={100}
            placeholder={String(unit.actions)}
          />
        </label>
        <label>
          排序 DEX
          <input type="number" name="dex" min={0} max={999} placeholder={String(unit.dex)} />
        </label>
      </div>
      <small>
        留空不指定。改速度会重算行动点；如需保留剩余点数，请一起填写。调高 DEX 可让该单元排在前面。
      </small>
      <div className="coc-chase-kp-actions">
        <button>应用手调</button>
        <button
          type="button"
          className="abyss-danger"
          onClick={() => {
            if (window.confirm(`从追逐移除「${unit.label}」和全部乘员？已确认的后果不会撤销。`))
              send({ action: "remove", unitId: unit.id });
          }}
        >
          移除单元
        </button>
      </div>
    </KeeperForm>
  );
}

function AddUnit({ chase, options, send }: Controls & { options: ChaseOption[] }) {
  const [unit, setUnit] = useState(() => blankUnit("pursue"));
  if (chase.units.length >= 24) return <span>已达 24 个移动单元。</span>;
  if (!options.length) return <span>暂时没有未入场角色。</span>;
  return (
    <KeeperForm
      name="add"
      submit={() => send({ action: "add", unit: prepareUnits([unit], options, chase.finish)[0] })}
    >
      <UnitEditor title="新增移动单元" unit={unit} options={options} update={setUnit} />
      <small>所选角色和 NPC 的姓名、单元信息将对整桌公开。</small>
      <button>添加单元</button>
    </KeeperForm>
  );
}

function EffectEditor({
  actor,
  send,
  choose,
}: Pick<Controls, "send"> & { actor?: ChaseOption; choose: React.ReactNode }) {
  const [slot, setSlot] = useState("");
  const [preview, setPreview] = useState<ReturnType<typeof reviewEffect>>();
  const weapon = actor?.weapons.find((w) => String(w.slot) === slot);
  return (
    <KeeperForm
      name="effect"
      submit={(data) => {
        if (actor && !preview) setPreview(reviewEffect(actor, data));
      }}
    >
      <strong>单人受损与耗弹</strong>
      <small>建议不会自动记账。这里直接扣减角色的 HP 或弹匣余弹，不改备用弹药。</small>
      <fieldset disabled={!!preview} className="coc-chase-kp-grid">
        {choose}
        {actor && (
          <>
            <label>
              伤害（HP {actor.hp ?? "未知"}）
              <input
                type="number"
                name="damage"
                min={0}
                max={999}
                placeholder="0"
                disabled={!actor.hp}
              />
            </label>
            <label>
              扣弹武器
              <select name="slot" value={slot} onChange={(e) => setSlot(e.target.value)}>
                <option value="">{actor.weapons.length ? "不扣弹" : "无可登记弹匣"}</option>
                {actor.weapons.map((w) => (
                  <option
                    key={w.slot}
                    value={w.slot}
                    disabled={w.jammed || !w.rounds || w.slot > 99}
                  >
                    槽 {w.slot + 1} · {w.name} · {w.rounds}/{w.capacity}
                    {w.jammed && " · 卡壳"}
                  </option>
                ))}
              </select>
            </label>
            {weapon && (
              <label>
                耗弹数（余 {weapon.rounds} 发）
                <input
                  key={weapon.slot}
                  required
                  type="number"
                  name="shots"
                  min={1}
                  max={Math.min(999, weapon.rounds)}
                  defaultValue={1}
                />
              </label>
            )}
          </>
        )}
      </fieldset>
      {preview ? (
        <div className="coc-chase-kp-actions">
          <strong role="status">{preview.summary}</strong>
          <button
            type="button"
            className="abyss-danger"
            onClick={() => {
              setPreview(undefined);
              send(preview.body);
            }}
          >
            确认后果
          </button>
          <button type="button" onClick={() => setPreview(undefined)}>
            取消
          </button>
        </div>
      ) : (
        <button disabled={!actor}>预览后果</button>
      )}
    </KeeperForm>
  );
}

export function ChaseKeeper({
  chase,
  options,
  busy,
  send,
  refresh,
}: Controls & {
  options: ChaseOption[];
  busy: boolean;
  refresh: () => void;
}) {
  const [actorKey, setActorKey] = useState("");
  if (chase.status !== "active") return null;
  const present = new Set(
    chase.units.flatMap((u) => [u.driver, ...u.passengers].map((p) => p.key)),
  );
  const actors = options.filter((o) => present.has(o.key));
  const actor = actors.find((o) => o.key === actorKey);
  const narrative = chase.mode === "narrative";
  return (
    <details className="coc-chase-kp coc-chase-kp-console">
      <summary>KP 控制台</summary>
      <fieldset disabled={busy}>
        <div className="coc-chase-kp-actions">
          <button
            type="button"
            onClick={() => send({ action: "mode", mode: narrative ? "guided" : "narrative" })}
          >
            {narrative ? "切回规则辅助" : "切换纯口述"}
          </button>
          <button type="button" onClick={refresh}>
            刷新角色与弹药
          </button>
        </div>
        <small>纯口述不限制行动顺序、行动点与障碍。玩家仍只能操作自己的角色。</small>
        <UnitControls chase={chase} send={send} />
        {present.size > 0 && (
          <EffectEditor
            key={`${chase.id}:${actor?.key}:${actor?.version}`}
            send={send}
            actor={actor}
            choose={
              <label>
                后果对象
                <select
                  required
                  name="actor"
                  value={actor?.key ?? ""}
                  onChange={(e) => setActorKey(e.target.value)}
                >
                  <option value="">选择一名在场角色</option>
                  {actors.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.name}
                      {o.key.startsWith("npc:") ? " · NPC" : ""}
                    </option>
                  ))}
                </select>
              </label>
            }
          />
        )}
        <details>
          <summary>中途加入</summary>
          <AddUnit
            key={chase.units.map((u) => u.id).join(":")}
            chase={chase}
            send={send}
            options={options.filter((o) => !present.has(o.key))}
          />
        </details>
        <details>
          <summary>调整终点与节点</summary>
          <KeeperForm
            name="route"
            submit={(data) =>
              send({
                action: "route",
                ...readRoute(data, Math.max(0, ...chase.units.map((u) => u.position))),
              })
            }
          >
            <RouteEditor
              key={JSON.stringify([chase.finish, chase.nodes])}
              finish={chase.finish}
              nodes={chase.nodes}
            />
            <button>保存路线</button>
          </KeeperForm>
        </details>
      </fieldset>
    </details>
  );
}
