import { useState, type ReactNode } from "react";
import type { ChaseInput, ChaseNode, ChaseOption, ChaseStart } from "./chase";
import { blankUnit, changeKind, prepareUnits, readRoute, type UnitDraft } from "./chaseSetupModel";
import "./chaseKeeper.css";

export function KeeperForm({
  name,
  submit,
  children,
}: {
  name: string;
  submit: (data: FormData) => void;
  children: ReactNode;
}) {
  const [error, setError] = useState("");
  return (
    <form
      className={`coc-chase-kp-${name}`}
      autoComplete="off"
      onChange={() => setError("")}
      onSubmit={(event) => {
        event.preventDefault();
        try {
          setError("");
          submit(new FormData(event.currentTarget));
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      {children}
      {error && <strong role="alert">{error}</strong>}
    </form>
  );
}

export function RouteEditor({ finish = 10, nodes = [] }: { finish?: number; nodes?: ChaseNode[] }) {
  const [rows, setRows] = useState(() =>
    nodes.map((node) => ({ ...node, id: crypto.randomUUID() })),
  );
  return (
    <div className="coc-chase-kp-box">
      <label>
        路线终点（起点为 0）
        <input required type="number" name="finish" min={1} max={50} defaultValue={finish} />
      </label>
      <small>节点填进入的格数。例如 3 → 4 有急弯，填 4。</small>
      {rows.map((row, index) => (
        <div key={row.id} className="coc-chase-kp-grid coc-chase-kp-node">
          <label>
            进入第几格
            <input required type="number" name="at" min={1} max={50} defaultValue={row.at || ""} />
          </label>
          <label>
            节点类型
            <select name="nodeKind" defaultValue={row.kind}>
              <option value="barrier">障碍</option>
              <option value="hazard">险情</option>
            </select>
          </label>
          <label>
            节点名称
            <input
              required
              name="nodeLabel"
              maxLength={60}
              defaultValue={row.label}
              placeholder="如湿滑急弯"
            />
          </label>
          <button type="button" onClick={() => setRows(rows.filter((_, i) => i !== index))}>
            删除节点 {index + 1}
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={rows.length >= 50}
        onClick={() =>
          setRows([...rows, { id: crypto.randomUUID(), at: 0, kind: "barrier", label: "" }])
        }
      >
        添加节点
      </button>
    </div>
  );
}

const skills = { con: "体质", drive: "汽车驾驶", ride: "骑乘", pilot: "驾驶" };
const numbers = [
  ["position", "起始位置", 0, 50],
  ["mov", "基础 MOV", 1, 99],
  ["dex", "排序 DEX", 0, 999],
  ["speed", "指定速度", 1, 100, "默认用 MOV"],
  ["actions", "本轮剩余行动点", 0, 100, "自动计算"],
] as const;

export function UnitEditor({
  unit,
  options,
  update,
  title,
  remove,
}: {
  unit: UnitDraft;
  options: ChaseOption[];
  update: (unit: UnitDraft) => void;
  title: string;
  remove?: () => void;
}) {
  const driver = options.find((o) => o.key === unit.driver);
  const people = options.filter((o) => o.key !== unit.driver);
  return (
    <fieldset className="coc-chase-kp-unit coc-chase-kp-box">
      <legend>{title}</legend>
      <div className="coc-chase-kp-grid">
        <label>
          阵营
          <select
            name="side"
            value={unit.side}
            onChange={(e) => update({ ...unit, side: e.target.value as ChaseInput["side"] })}
          >
            <option value="escape">逃逸方</option>
            <option value="pursue">追击方</option>
          </select>
        </label>
        <label>
          移动方式
          <select
            name="kind"
            value={unit.kind}
            onChange={(e) => update(changeKind(unit, e.target.value as ChaseInput["kind"], driver))}
          >
            <option value="foot">徒步</option>
            <option value="vehicle">载具</option>
            <option value="mount">骑乘</option>
          </select>
        </label>
        <label>
          {unit.kind === "foot" ? "徒步者" : unit.kind === "vehicle" ? "驾驶员" : "骑手"}
          <select
            required
            name="driver"
            value={unit.driver}
            onChange={(e) => {
              const person = options.find((o) => o.key === e.target.value);
              update({
                ...unit,
                driver: e.target.value,
                dex: String(person?.dex ?? 50),
                mov: unit.kind === "foot" ? String(person?.mov ?? 8) : unit.mov,
              });
            }}
          >
            <option value="">选择角色</option>
            {options.map((o) => (
              <option key={o.key} value={o.key} disabled={unit.passengers.includes(o.key)}>
                {o.name}
                {o.key.startsWith("npc:") ? " · NPC" : ""}
              </option>
            ))}
          </select>
        </label>
        <label>
          公开名称
          <input
            name="label"
            maxLength={60}
            value={unit.label}
            placeholder={driver?.name || "默认用角色名"}
            onChange={(e) => update({ ...unit, label: e.target.value })}
          />
        </label>
        <label>
          速度检定
          <select
            name="skill"
            value={unit.skill}
            onChange={(e) => update({ ...unit, skill: e.target.value as ChaseInput["skill"] })}
          >
            {Object.entries(skills).map(([key, label]) => (
              <option key={key} value={key}>
                {label} · {driver?.[key as keyof typeof skills] ?? "未登记"}
              </option>
            ))}
          </select>
        </label>
        {numbers.map(([key, label, min, max, placeholder]) => (
          <label key={key}>
            {label}
            <input
              type="number"
              required={!placeholder}
              name={key}
              min={min}
              max={max}
              placeholder={placeholder}
              value={unit[key]}
              onChange={(e) => update({ ...unit, [key]: e.target.value })}
            />
          </label>
        ))}
      </div>
      {unit.kind !== "foot" && (
        <>
          <strong>同行乘客 · {unit.passengers.length}/12</strong>
          <div className="coc-chase-kp-grid">
            {people.map(({ key, name }) => {
              const checked = unit.passengers.includes(key);
              return (
                <label key={key}>
                  <input
                    type="checkbox"
                    name="passengers"
                    value={key}
                    checked={checked}
                    disabled={!checked && unit.passengers.length >= 12}
                    onChange={() =>
                      update({
                        ...unit,
                        passengers: checked
                          ? unit.passengers.filter((k) => k !== key)
                          : [...unit.passengers, key],
                      })
                    }
                  />
                  {name}
                  {key.startsWith("npc:") && " · NPC"}
                </label>
              );
            })}
          </div>
          <small>按载具或坐骑填写 MOV。乘客随行，不另算移动单元。</small>
        </>
      )}
      {remove && (
        <button type="button" onClick={remove}>
          删除单元
        </button>
      )}
    </fieldset>
  );
}

export function ChaseSetup({
  options,
  busy,
  start,
}: {
  options: ChaseOption[];
  busy: boolean;
  start: (body: Omit<ChaseStart, "operationId">) => void;
}) {
  const [units, setUnits] = useState(() => [blankUnit("escape")]);
  const used = units.flatMap((u) => [u.driver, ...u.passengers]).filter(Boolean);
  return (
    <fieldset disabled={busy} className="coc-chase-kp">
      <KeeperForm
        name="setup"
        submit={(data) => {
          const route = readRoute(data);
          start({
            ...route,
            mode: data.get("mode") === "narrative" ? "narrative" : "guided",
            units: prepareUnits(units, options, route.finish),
          });
        }}
      >
        <strong>追逐对整桌可见，所选角色和 NPC 的姓名、单元与路线信息都会公开。</strong>
        <label>
          追逐模式
          <select name="mode">
            <option value="guided">规则辅助 · 按行动点和顺序推进</option>
            <option value="narrative">纯口述 · 不限顺序、行动点与障碍</option>
          </select>
        </label>
        <RouteEditor />
        <small>
          默认按 DEX 从高到低行动。每轮行动点为 1 加上与最慢单元的速度差；速度和本轮行动点均可手填。
        </small>
        {!options.length && <span>暂时没有可选角色。请先安排调查员入桌或创建 NPC。</span>}
        {units.map((unit, index) => (
          <UnitEditor
            key={unit.id}
            unit={unit}
            title={`移动单元 ${index + 1}`}
            options={options.filter(
              (o) =>
                o.key === unit.driver || unit.passengers.includes(o.key) || !used.includes(o.key),
            )}
            update={(value) => setUnits(units.map((u) => (u === unit ? value : u)))}
            remove={units.length > 1 ? () => setUnits(units.filter((u) => u !== unit)) : undefined}
          />
        ))}
        <div className="coc-chase-kp-actions">
          <button
            type="button"
            disabled={units.length >= Math.min(24, options.length) || used.length >= options.length}
            onClick={() => setUnits([...units, blankUnit("pursue")])}
          >
            添加单元
          </button>
          <button className="abyss-primary" disabled={!options.length}>
            开始追逐
          </button>
        </div>
      </KeeperForm>
    </fieldset>
  );
}
