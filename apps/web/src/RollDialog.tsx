import { useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import { Dices } from "lucide-react";
import { Loading, Modal, Notice } from "./ui";
import { post } from "./api";
import { useResource } from "./useResource";
import { purposeNames, qualityNames } from "./RollResult";
import { useTerminology } from "./Terminology";

type Ability = { id: string; name: string; quality: string; trigger?: string };
type Props = { roomId: string; gm: boolean; onClose: () => void; onRolled: (message: any) => void };
type Card = { abilities: Ability[] };

export function RollDialog(props: Props) {
  return props.gm ? <RollForm {...props} /> : <PlayerRollDialog {...props} />;
}
function PlayerRollDialog(props: Props) {
  const card = useResource<Card>("/characters/me");
  return (
    <RollForm
      {...props}
      card={card.data}
      loading={card.loading}
      loadError={card.error}
      reload={card.reload}
    />
  );
}
function RollForm({
  roomId,
  gm,
  onClose,
  onRolled,
  card,
  loading = false,
  loadError = "",
  reload,
}: Props & {
  card?: Card | null;
  loading?: boolean;
  loadError?: string;
  reload?: () => Promise<void>;
}) {
  const { label: termLabel } = useTerminology();
  const [purpose, setPurpose] = useState(gm ? "ask_the_agency" : "ability");
  const [abilityId, setAbilityId] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const abilities = card?.abilities ?? [];
  const selected = abilities.find((a) => a.id === abilityId);
  const ready = !!selected?.name?.trim() && !!qualityNames[selected?.quality ?? ""];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const fields = new FormData(event.currentTarget);
    const label = String(fields.get("label") ?? "").trim();
    if (purpose === "ability" && (!ready || !label)) {
      setError("请选择自己的异常能力，并填写要用它达成什么。");
      return;
    }
    setBusy(true);
    try {
      const message = await post(`/rooms/${roomId}/rolls`, {
        purpose,
        ...(purpose === "ability"
          ? { abilityId, quality: selected!.quality }
          : purpose === "ask_the_agency"
            ? { quality: fields.get("quality") }
            : {}),
        label,
        additionalBurnout: Number(fields.get("additionalBurnout") ?? 0),
      });
      onRolled(message);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="发起一次掷骰"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit} className="form-grid">
        <label>
          掷骰用途
          <select
            name="purpose"
            value={purpose}
            disabled={busy}
            onChange={(e) => {
              setPurpose(e.target.value);
              setError("");
            }}
          >
            {Object.entries(purposeNames)
              .filter(([id]) => !gm || id !== "ability")
              .map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        {purpose === "ability" ? (
          <>
            <label>
              异常能力
              <select
                name="abilityId"
                value={abilityId}
                disabled={busy || loading}
                required
                onChange={(e) => {
                  setAbilityId(e.target.value);
                  setError("");
                }}
              >
                <option value="">选择角色卡中的异常能力</option>
                {abilities.map((ability, index) => (
                  <option
                    key={`${ability.id}-${index}`}
                    value={ability.id}
                    disabled={!ability.name?.trim() || !qualityNames[ability.quality]}
                  >
                    {ability.name ? termLabel(ability.name, "ability.") : "未命名能力"} ·{" "}
                    {qualityNames[ability.quality] ?? "待填写素质"}
                  </option>
                ))}
              </select>
            </label>
            {loading && (
              <div className="span-2">
                <Loading label="正在读取您的异常能力…" />
              </div>
            )}
            {loadError && (
              <div className="span-2">
                <Notice>{loadError}</Notice>
              </div>
            )}
            {!loading && !loadError && !abilities.length && (
              <div className="span-2">
                <Notice>
                  您的角色卡尚无异常能力。
                  <Link className="inline-action" to="/app/character">
                    前往角色卡选择异常共鸣
                  </Link>
                </Notice>
              </div>
            )}
            <div className="ability-roll-context span-2">
              {selected?.name && <h3>{termLabel(selected.name, "ability.")}</h3>}
              <div>
                <span>使用素质</span>
                <b>{ready ? qualityNames[selected!.quality] : "选择能力后自动显示"}</b>
                {reload && (
                  <button
                    type="button"
                    className="inline-action"
                    disabled={loading || busy}
                    onClick={() => {
                      setError("");
                      void reload();
                    }}
                  >
                    刷新能力列表
                  </button>
                )}
              </div>
              {selected?.trigger && (
                <p>
                  <strong>触发 / 代价：</strong>
                  {selected.trigger}
                </p>
              )}
            </div>
          </>
        ) : purpose === "ask_the_agency" ? (
          <label>
            相关素质
            <select name="quality" disabled={busy}>
              {Object.entries(qualityNames).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="span-2">
          {purpose === "ability" ? "能力用途" : "行动说明"}
          <textarea
            name="label"
            rows={3}
            maxLength={200}
            required={purpose === "ability"}
            disabled={busy}
            placeholder={
              purpose === "ability"
                ? "您打算如何使用这个异常能力，达成什么事情？"
                : "您希望实现什么？"
            }
          />
        </label>
        <label className="span-2">
          场景额外力竭
          <input
            type="number"
            name="additionalBurnout"
            min={0}
            max={100}
            defaultValue={0}
            disabled={busy || purpose === "direct_conflict"}
          />
          <small>角色卡已有的额外力竭和空 QA 力竭会由系统计入，无需重复填写。</small>
        </label>
        <p className="muted span-2">
          掷骰由服务器生成并立即记录。异常能力按角色卡中的素质掷骰；QA 调整与特殊效果由总经理核定。
        </p>
        {error && (
          <div className="span-2">
            <Notice>{error}</Notice>
          </div>
        )}
        <button
          className="button primary span-2"
          disabled={busy || (purpose === "ability" && (loading || !ready))}
        >
          <Dices size={19} />
          {busy ? "正在掷骰…" : "掷出 6d4"}
        </button>
      </form>
    </Modal>
  );
}
