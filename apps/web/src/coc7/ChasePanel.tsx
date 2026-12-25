import { useEffect, useRef, useState } from "react";
import { Route } from "lucide-react";
import { CocModal } from "./shared";
import { levelLabel, type Scenario } from "./types";
import type { ChaseAction, ChasePending, ChasePerson, ChaseUnit, ChaseView } from "./chase";
import { chaseControls, stations, useChase } from "./chaseSession";
import { ChaseSetup } from "./ChaseSetup";
import { ChaseKeeper } from "./ChaseKeeper";
import "./chase.css";

type Props = {
  scenario: Scenario;
  me: string;
  changed: () => void;
  deploy: (chase: ChaseView) => void;
};
type Board = {
  chase: ChaseView;
  keeper: boolean;
  send: (body: ChaseAction) => void;
};
const skills = { con: "体质", drive: "汽车驾驶", ride: "骑乘", pilot: "驾驶" };
const kinds = { foot: "徒步", vehicle: "载具", mount: "骑乘" };
const tactics = { shoot: "移动射击", navigate: "领航", ram: "冲撞", intercept: "截停" };
const hints = {
  shoot: "颠簸时可加惩罚骰。弹药与伤害由 KP 另记。",
  navigate: "可为下一次驾驶或骑乘检定争取奖励骰。",
  ram: "可比较体格、护甲或驾驶检定，再决定失控与乘员伤害。",
  intercept: "在同一节点可尝试截停或近战，不必先发起对抗。",
};

function Track({ chase }: { chase: ChaseView }) {
  return (
    <ol className="coc-chase-track" aria-label="追逐路线">
      {stations(chase).map(({ position, node, units, contact }) => (
        <li key={position}>
          <strong>
            {position} {position === 0 ? "起点" : position === chase.finish ? "终点" : ""}
          </strong>
          {node && (
            <b>
              {node.kind === "hazard" ? "险情" : "障碍"} · {node.label}
            </b>
          )}
          {units.map((u) => (
            <span key={u.id} className={`coc-chase-${u.side}`}>
              {u.side === "escape" ? "逃" : "追"} · {u.label}
            </span>
          ))}
          {contact && <b>双方相遇，可截停或近战</b>}
          {position === chase.finish && units.length > 0 && <b>已抵达，由 KP 裁定</b>}
        </li>
      ))}
    </ol>
  );
}

type UnitProps = Board & { unit: ChaseUnit };
function Proposal({ chase, unit, actors, send }: UnitProps & { actors: ChasePerson[] }) {
  const [kind, select] = useState<ChasePending["kind"]>("shoot");
  return (
    <form
      className="coc-chase-proposal"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const actor = String(form.get("actor"));
        const target = String(form.get("target") ?? "");
        const note = String(form.get("note") ?? "").trim();
        send({
          action: "propose",
          unitId: unit.id,
          actor,
          kind,
          ...(target && { target }),
          ...(note && { note }),
        });
      }}
    >
      <div className="coc-chase-grid">
        <label>
          行动角色
          <select name="actor">
            {actors.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name} · {p === unit.driver ? "主控" : "乘客"}
              </option>
            ))}
          </select>
        </label>
        <label>
          战术动作
          <select
            value={kind}
            onChange={(event) => select(event.target.value as ChasePending["kind"])}
          >
            {Object.entries(tactics).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          目标单元
          <select name="target">
            <option value="">不指定</option>
            {chase.units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.label} · 节点 {u.position}
              </option>
            ))}
          </select>
        </label>
      </div>
      <small>{hints[kind]}</small>
      <label>
        公开说明（可选）
        <input name="note" maxLength={160} />
      </label>
      <div className="coc-chase-row">
        <button type="submit">提出建议</button>
        <small>
          {chase.mode === "guided"
            ? "主控消耗 1 行动点，乘客消耗本轮 1 次动作。"
            : "口述模式不限制次数。"}
        </small>
      </div>
    </form>
  );
}

function Unit(props: UnitProps) {
  const { chase, unit: u, keeper, send } = props;
  const { speed, move, next, actors } = chaseControls(chase, u, keeper);
  const current = chase.current === u.id;
  const barrier = chase.nodes.find((n) => n.at === u.position + 1);
  return (
    <article
      className="coc-chase-unit"
      data-unit-id={u.id}
      aria-current={current ? "step" : undefined}
    >
      <div className="coc-chase-row">
        <h3>{u.label}</h3>
        {current && <strong>当前行动</strong>}
        <span>
          {u.side === "escape" ? "逃逸" : "追击"} · {kinds[u.kind]} · 节点 {u.position} · DEX{" "}
          {u.dex}
        </span>
      </div>
      <div>
        {u.kind === "foot" ? "徒步者" : u.kind === "mount" ? "骑手" : "驾驶员"}：{u.driver.name}
        {u.driver.mine && "（我）"}
      </div>
      {u.passengers.map((p) => (
        <div key={p.key}>
          乘客：{p.name}
          {p.mine && "（我）"} · {p.used ? "已行动" : "未行动"}
        </div>
      ))}
      <div className="coc-chase-row">
        <strong>
          MOV {u.mov} → {u.speed} · 每轮 {u.max} 行动点 · 剩余 {u.actions}
        </strong>
        {u.roll !== undefined && (
          <span>
            {skills[u.skill]} {u.roll} · {levelLabel[u.level ?? ""] ?? u.level}
          </span>
        )}
        {speed && (
          <button type="button" onClick={() => send({ action: "speed", unitId: u.id })}>
            速度检定 · {skills[u.skill]}
          </button>
        )}
      </div>
      {move && (
        <form
          className="coc-chase-row"
          onSubmit={(event) => {
            event.preventDefault();
            const steps = Number(new FormData(event.currentTarget).get("steps"));
            const bypass =
              (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "bypass";
            send({ action: "move", unitId: u.id, steps, ...(bypass && { bypass }) });
          }}
        >
          <label>
            移动格数
            <input type="number" name="steps" required min={1} max={50} defaultValue={1} />
          </label>
          <button type="submit" className="abyss-primary">
            移动
          </button>
          {chase.mode === "guided" && chase.nodes.some((n) => n.at > u.position) && (
            <button type="submit" value="bypass">
              跨越障碍或险情
            </button>
          )}
          {chase.mode === "guided" && barrier && (
            <small>前方：{barrier.label}。可先自由检定，或直接跨越。</small>
          )}
        </form>
      )}
      {actors.length > 0 && (
        <Proposal
          key={`${chase.round}:${actors.map((p) => p.key).join(",")}`}
          {...props}
          actors={actors}
        />
      )}
      {next && (
        <button type="button" onClick={() => send({ action: "next" })}>
          结束行动
        </button>
      )}
    </article>
  );
}

function Ruling({ chase, pending, keeper, send }: Board & { pending: ChasePending }) {
  const unit = chase.units.find((u) => u.id === pending.unitId);
  const actor = unit && [unit.driver, ...unit.passengers].find((p) => p.key === pending.actor);
  const target = chase.units.find((u) => u.id === pending.target);
  const [text, setText] = useState("");
  function resolve(accept: boolean) {
    const note = text.trim();
    send({ action: "resolve", pendingId: pending.id, accept, ...(note && { note }) });
  }
  return (
    <article className="coc-chase-ruling">
      <strong>
        {unit?.label} · {actor?.name ?? "已离场"} · {tactics[pending.kind]}
        {pending.target && ` → ${target?.label ?? "已离场"}`}
      </strong>
      {pending.note && <div>{pending.note}</div>}
      <small>{hints[pending.kind]}</small>
      {keeper && (
        <>
          <label>
            裁定说明（整桌可见，可选）
            <input maxLength={160} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <div className="coc-chase-row">
            <button type="button" onClick={() => resolve(true)}>
              采纳建议
            </button>
            <button type="button" onClick={() => resolve(false)}>
              驳回建议
            </button>
          </div>
        </>
      )}
    </article>
  );
}

function Handoff({
  chase,
  send,
  deploy,
  locked,
}: Board & Pick<Props, "deploy"> & { locked: boolean }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <section className="coc-chase-handoff">
      <div className="coc-chase-row">
        <button type="button" className="abyss-primary" onClick={() => deploy(chase)}>
          转入战斗
        </button>
        <button type="button" disabled={locked} onClick={() => send({ action: "round" })}>
          直接换轮
        </button>
        <button type="button" disabled={locked} onClick={() => setConfirm(true)}>
          结束追逐
        </button>
      </div>
      <small>
        随时可部署战斗，自选参战者并核对最新 HP 与弹药。确认开战才会收束追逐，未决建议不扣账。
      </small>
      {confirm && (
        <div className="coc-chase-row">
          <strong>清空未决建议并结束追逐？已扣 HP 与弹药不会退回。</strong>
          <button
            type="button"
            disabled={locked}
            className="abyss-danger"
            onClick={() => send({ action: "end" })}
          >
            确认结束
          </button>
          <button type="button" onClick={() => setConfirm(false)}>
            取消
          </button>
        </div>
      )}
    </section>
  );
}

function LiveBoard({
  chase,
  keeper,
  send,
  locked,
  deploy,
}: Board & Pick<Props, "deploy"> & { locked: boolean }) {
  const current = chase.units.find((u) => u.id === chase.current);
  const units = chase.order.map((id) => chase.units.find((u) => u.id === id));
  const active = chase.status === "active";
  return (
    <>
      <div className="coc-chase-status" data-version={chase.version} data-round={chase.round}>
        <strong>
          {active
            ? `第 ${chase.round} 轮 · ${current?.label ?? "暂无行动单元"}`
            : chase.status === "combat"
              ? "已转入战斗"
              : "追逐已结束"}
        </strong>
        <span>
          {chase.mode === "guided" ? "规则辅助" : "纯口述"} · 版本 {chase.version}
        </span>
      </div>
      {active && keeper && (
        <Handoff
          key={chase.version}
          chase={chase}
          keeper={keeper}
          send={send}
          deploy={deploy}
          locked={locked}
        />
      )}
      <Track chase={chase} />
      {chase.log.length > 0 && (
        <details className="coc-chase-log">
          <summary>最近动态 · {chase.log.at(-1)}</summary>
          <ol>
            {chase.log.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ol>
        </details>
      )}
      <fieldset disabled={locked || !active} className="coc-chase-actions">
        {chase.pending.length > 0 && (
          <section>
            <h3>待裁定建议 · {chase.pending.length}</h3>
            <small>采纳只记录裁定。伤害与弹药须由 KP 另行确认。</small>
            {chase.pending.map((pending) => (
              <Ruling
                key={pending.id}
                chase={chase}
                pending={pending}
                keeper={keeper && active}
                send={send}
              />
            ))}
          </section>
        )}
        {!units.length && <div>暂无移动单元，KP 可增补参与者或改为口述。</div>}
        {active && (
          <small>
            {chase.mode === "guided"
              ? "每点移动一格，遇节点停下。跨越只跳过首个障碍或险情。"
              : "口述不受顺序、行动点和障碍限制。"}
            速度检定可跳过，结果自动应用。若需燃运，请另用自由技能检定后由 KP 手调速度。
          </small>
        )}
        {units.map(
          (unit) =>
            unit && <Unit key={unit.id} chase={chase} keeper={keeper} unit={unit} send={send} />,
        )}
      </fieldset>
    </>
  );
}

export function ChasePanel({ scenario, me, changed, deploy }: Props) {
  const keeper = scenario.keeperId === me;
  const active = scenario.status === "active";
  const [open, setOpen] = useState(false);
  const session = useChase(scenario, keeper, open, changed);
  const {
    chase,
    options,
    busy,
    locked,
    pending,
    error,
    loadError,
    optionError,
    refresh,
    refreshOptions,
    send,
  } = session;
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) feedback.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  return (
    <>
      <button type="button" className="abyss-rules-button" onClick={() => setOpen(true)}>
        <Route size={16} />
        {!active ? "追逐记录" : keeper ? "开启追逐" : "查看追逐"}
        {pending && " · 待核对"}
      </button>
      {open && (
        <CocModal title="追逐" wide close={() => setOpen(false)}>
          <section className="coc-chase">
            <div className="coc-chase-body">
              <div className="coc-chase-row">
                <small>
                  {!active
                    ? "调查已封存 · 只读"
                    : "整桌可见 · 名称、路线、建议与裁定不分频道，不发送到聊天。"}
                </small>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    void refresh();
                    void refreshOptions();
                  }}
                >
                  刷新追逐
                </button>
              </div>
              {(loadError || optionError || error) && (
                <div className="coc-chase-alert" role="alert" ref={feedback}>
                  {loadError && <div>{loadError}</div>}
                  {optionError && <div>角色资料：{optionError}</div>}
                  {error && <div>{error}</div>}
                  {pending && (
                    <div className="coc-chase-row">
                      <strong>结果尚未确认，请勿重复记账。</strong>
                      <button type="button" disabled={busy} onClick={session.retry}>
                        按原操作号重试
                      </button>
                      <button type="button" disabled={busy} onClick={session.discard}>
                        放弃重试并核对
                      </button>
                    </div>
                  )}
                </div>
              )}
              {chase === undefined && !loadError && !optionError && (
                <span role="status">正在读取追逐…</span>
              )}
              {chase === null && <span>{active ? "本桌尚未开启追逐。" : "未留下追逐记录。"}</span>}
              {chase && (
                <LiveBoard
                  key={`board:${chase.id}`}
                  chase={chase}
                  keeper={keeper && active}
                  locked={locked || !active}
                  send={send}
                  deploy={(view) => {
                    setOpen(false);
                    deploy(view);
                  }}
                />
              )}
              {keeper &&
                active &&
                chase !== undefined &&
                options &&
                (chase?.status === "active" ? (
                  <ChaseKeeper
                    key={`keeper:${chase.id}`}
                    chase={chase}
                    options={options}
                    busy={locked}
                    send={send}
                    refresh={() => void refreshOptions()}
                  />
                ) : (
                  <ChaseSetup options={options} busy={locked} start={session.start} />
                ))}
            </div>
          </section>
        </CocModal>
      )}
    </>
  );
}
