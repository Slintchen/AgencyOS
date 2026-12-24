import { useState } from "react";
import { ChannelNote } from "../platform/scene-chat/ChannelPicker";
import type { Channels } from "../platform/scene-chat/useChannels";
import type { FormEvent } from "react";
import { Dices, FileText, ImagePlus, Plus, Trash2, UserRound } from "lucide-react";
import { api, patch, post } from "../api";
import {
  clearDraft,
  fillDraftEdits,
  useDraftBusy,
  useDraftEdits,
  useDraftRef,
  useDraftScope,
  useDraftState,
} from "../drafts";
import { CocDraftNotice, CocError, CocModal, useCoc } from "./shared";
import { usePlatform } from "../platform/PlatformProvider";
import type { NpcCombatLines } from "../platform/types";
import type { Message } from "./types";

const names: Record<string, string> = {
  STR: "力量",
  CON: "体质",
  SIZ: "体型",
  DEX: "敏捷",
  APP: "外貌",
  INT: "智力",
  POW: "意志",
  EDU: "教育",
};
type Npc = {
  id?: string;
  version?: number;
  name: string;
  description: string;
  notes: string;
  stats: Record<string, number>;
  hp?: number;
  hpMax?: number;
  san?: number;
  mp?: number;
  armor: string;
  move: string;
  build: string;
  damageBonus: string;
  skills: { id: string; name: string; value: number }[];
  weapons: {
    id: string;
    name: string;
    skill: string;
    value?: number;
    damage: string;
    ammo?: string;
    malfunction?: string;
    impale?: boolean;
    notes: string;
  }[];
  sourceText: string;
  combatLines?: Partial<NpcCombatLines>;
};
const blank = (): Npc => ({
  name: "",
  description: "",
  notes: "",
  stats: {},
  armor: "",
  move: "",
  build: "",
  damageBonus: "",
  skills: [],
  weapons: [],
  sourceText: "",
});
const npcDraft = (path: string, id = "new") => `coc-npc:${path}:${id}`;
const npcLineLabels: Record<keyof NpcCombatLines, string> = {
  opening: "开场",
  halfHp: "半血",
  down: "倒地",
  heal: "治疗",
  attack: "攻击",
};
const cues = Object.keys(npcLineLabels) as (keyof NpcCombatLines)[];
const npcLabels: Record<string, string> = {
  combatLines: "自律台词",
  name: "姓名",
  description: "描述",
  notes: "笔记",
  hp: "HP",
  hpMax: "生命上限",
  san: "SAN",
  mp: "MP",
  armor: "护甲",
  move: "移动力",
  build: "体格",
  damageBonus: "伤害加值",
  skills: "技能",
  weapons: "武器",
};
/** One draft field per attribute, so editing STR does not carry the other attributes along. */
const flatten = ({ stats, ...rest }: Npc) => ({
  ...rest,
  ...Object.fromEntries(Object.entries(stats).map(([k, v]) => ["stats." + k, v])),
});
function unflatten(flat: Record<string, unknown>) {
  const npc: Record<string, unknown> = {},
    stats: Record<string, number> = {};
  for (const [k, v] of Object.entries(flat))
    if (!k.startsWith("stats.")) npc[k] = v;
    else if (v !== undefined) stats[k.slice(6)] = v as number;
  return { ...npc, stats } as Npc;
}
export function NpcPanel({
  scenarioId,
  active,
  compact = false,
  channels,
  onRolled,
}: {
  scenarioId: string;
  active: boolean;
  compact?: boolean;
  /** In the room: the scene channels a roll may go to. */
  channels?: Channels;
  onRolled?: (m: Message) => void;
}) {
  const path = "/scenarios/" + scenarioId + "/npcs";
  const { data: npcs, error, refresh } = useCoc<Npc[]>(path);
  const [screen, setScreen] = useState<"list" | "edit" | "import" | "roll" | null>(null),
    [selected, setSelected] = useState<Npc | null>(null),
    [warnings, setWarnings] = useState<string[]>([]),
    [notice, setNotice] = useState(""),
    [parsed, setParsed] = useState(false);
  const [busy, setBusy] = useDraftBusy(useDraftScope(npcDraft(path) + ":sending"));
  const newScope = useDraftScope(npcDraft(path)),
    importScope = useDraftScope(npcDraft(path) + ":import");
  const edit = (n: Npc) => {
    setParsed(false);
    setSelected(n);
    setWarnings([]);
    setScreen("edit");
  };
  function listing() {
    return (
      <div className="abyss-npc-list">
        {npcs?.map((n) => (
          <article key={n.id}>
            <header>
              <UserRound size={20} />
              <div>
                <b>{n.name}</b>
                <small>
                  {n.hp === undefined
                    ? "HP 未填写"
                    : `HP ${n.hp}${n.hpMax === undefined ? "" : "/" + n.hpMax}`}{" "}
                  · {n.san === undefined ? "SAN 未填写" : `SAN ${n.san}`}
                </small>
              </div>
            </header>
            <p>
              {Object.entries(n.stats)
                .map(([k, v]) => `${k} ${v}`)
                .join(" · ") || "仅记录已知资料"}
            </p>
            <div className="abyss-actions">
              <button type="button" onClick={() => edit(n)}>
                查看／编辑
              </button>
              {active && (
                <button
                  type="button"
                  onClick={() => {
                    setSelected(n);
                    setScreen("roll");
                  }}
                >
                  <Dices size={15} />
                  NPC 检定
                </button>
              )}
            </div>
          </article>
        ))}
        {npcs?.length === 0 && (
          <p className="abyss-muted">
            尚无 NPC。只需姓名即可建档，已知属性、技能和武器可稍后补全。
          </p>
        )}
      </div>
    );
  }
  return (
    <>
      {compact ? (
        <button className="abyss-rules-button" onClick={() => setScreen("list")}>
          <UserRound size={18} />
          NPC 档案 · {npcs?.length ?? 0}
        </button>
      ) : (
        <section className="abyss-panel keeper">
          <div className="abyss-section-title">
            <div>
              <small>KEEPER'S CAST</small>
              <h2>剧本 NPC</h2>
            </div>
            <button onClick={() => edit(blank())}>
              <Plus size={16} />
              添加 NPC
            </button>
          </div>
          <p className="abyss-muted">
            NPC 档案仅供有权查看剧本秘密的人阅读。只有本剧本守密人可以编辑。
          </p>
          <div className="abyss-actions">
            <button
              onClick={() => {
                setWarnings([]);
                setScreen("import");
              }}
            >
              <FileText size={16} />
              文本／图片导入
            </button>
          </div>
          <CocError error={error} />
          {listing()}
        </section>
      )}
      {screen && (
        <CocModal
          wide
          title={
            screen === "list"
              ? "本剧本 NPC 档案"
              : screen === "import"
                ? "导入 NPC 资料"
                : screen === "roll"
                  ? "NPC 检定"
                  : selected?.id
                    ? "编辑 NPC"
                    : "建立 NPC 简卡"
          }
          close={() => {
            if (!busy) setScreen(null);
          }}
        >
          {screen === "list" && (
            <>
              <div className="abyss-actions">
                <button onClick={() => edit(blank())}>
                  <Plus size={16} />
                  添加 NPC
                </button>
                <button onClick={() => setScreen("import")}>
                  <FileText size={16} />
                  文本／图片导入
                </button>
              </div>
              {notice && (
                <p className="abyss-success" role="status">
                  {notice}
                </p>
              )}
              <CocError error={error} />
              {listing()}
            </>
          )}
          {screen === "edit" && selected && (
            <NpcEditor
              busy={busy}
              setBusy={setBusy}
              key={selected.id ?? "new"}
              npc={selected}
              warnings={warnings}
              parsed={parsed}
              path={path}
              saved={() => {
                void refresh();
                setNotice("NPC 已保存。");
                setScreen("list");
              }}
              failed={() => void refresh()}
            />
          )}
          {screen === "import" && (
            <NpcImport
              busy={busy}
              setBusy={setBusy}
              path={path}
              parsed={(draft, issues) => {
                // The parsed card becomes the new NPC's draft, in place of any earlier one.
                clearDraft(importScope);
                fillDraftEdits<Record<string, unknown>>(
                  newScope,
                  flatten(blank()),
                  flatten({ ...blank(), ...draft }),
                );
                setSelected(blank());
                setParsed(true);
                setWarnings(issues);
                setScreen("edit");
              }}
            />
          )}
          {screen === "roll" && selected && (
            <NpcRoll
              busy={busy}
              setBusy={setBusy}
              npc={selected}
              path={path}
              channels={channels}
              rolled={(m) => {
                onRolled?.(m);
                setNotice(
                  m.visibility === "keeper" ? "暗骰已记录，仅你可见。" : "检定已公开到调查记录。",
                );
                setScreen("list");
              }}
            />
          )}
        </CocModal>
      )}
    </>
  );
}
type Busy = { busy: boolean; setBusy: (busy: boolean) => void };
function NpcImport({
  path,
  parsed,
  busy,
  setBusy,
}: Busy & { path: string; parsed: (n: Npc, w: string[]) => void }) {
  const scope = useDraftScope(npcDraft(path) + ":import");
  const [raw, setRaw] = useDraftState(scope, "raw", ""),
    [error, setError] = useState("");
  async function parse(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await post<any>("/coc7" + path + "/import-text", { text: raw });
      parsed(r.draft, r.warnings);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function image(file: File) {
    setBusy(true);
    setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      const r = await api<any>("/coc7" + path + "/import-image", {
        method: "POST",
        body,
      });
      parsed(r.draft, ["图片使用本机离线 OCR，可能错认文字或数字，请逐项核对。", ...r.warnings]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p className="abyss-muted">
        复制剧本中的单个人物属性块，或上传清晰裁剪的 PNG/JPEG。识别后先核对，确认保存才会创建 NPC。
      </p>
      <form onSubmit={parse}>
        <CocDraftNotice scope={scope} locked={busy} />
        <label>
          NPC 原文
          <textarea
            rows={9}
            required
            maxLength={24000}
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            placeholder={
              "姓名：旧宅管家\nSTR 50 CON 60 SIZ 55 DEX 45 INT 65 POW 50\nHP 11 SAN 45\n技能：侦查60%，聆听45%\n格斗（斗殴）40%，伤害1D3+DB\n伤害加值：0"
            }
          />
        </label>
        <div className="abyss-actions">
          <button className="abyss-primary" disabled={busy || !raw.trim()}>
            <FileText size={16} />
            {busy ? "正在解析…" : "解析文本并预览"}
          </button>
          <label className="abyss-npc-image">
            <ImagePlus size={16} />
            图片 OCR
            <input
              aria-label="NPC 图片 OCR"
              type="file"
              accept="image/png,image/jpeg"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void image(f);
                e.target.value = "";
              }}
            />
          </label>
        </div>
        <CocError error={error} />
        <p className="abyss-muted">
          图片上限 4 MB，最长边建议不超过 2600 像素。不上传到外部识别服务。
        </p>
      </form>
    </>
  );
}
function NpcEditor({
  npc,
  path,
  warnings,
  parsed,
  saved,
  failed,
  busy,
  setBusy,
}: Busy & {
  npc: Npc;
  path: string;
  warnings: string[];
  /** Just filled from an import, so not a draft left from before. */
  parsed: boolean;
  saved: () => void;
  failed: () => void;
}) {
  const scope = useDraftScope(npcDraft(path, npc.id));
  const draft = useDraftEdits<Record<string, unknown>>(scope, flatten(npc));
  const n = unflatten(draft.value);
  const [error, setError] = useState("");
  const change = draft.edit;
  function stat(k: string, value: string) {
    change("stats." + k, value === "" ? undefined : Number(value));
  }
  const { moduleList, moduleById } = usePlatform();
  const module = moduleById("coc7");
  const presets = moduleList?.npcLinePresets ?? [];
  const enabled =
    module?.state === "running" &&
    module.tables.features?.autoCombat &&
    module.capabilities.includes("coc7.npc-combat-lines-v1");
  const shownLines = { ...presets[0]?.lines, ...n.combatLines };
  const selectedPreset = presets.find((p) => cues.every((cue) => p.lines[cue] === shownLines[cue]));
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (n.id) await patch("/coc7" + path + "/" + n.id, { ...n, version: n.version });
      else await post("/coc7" + path, n);
      clearDraft(scope);
      saved();
    } catch (e) {
      setError((e as Error).message);
      failed();
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      {!parsed && (
        <CocDraftNotice
          scope={scope}
          locked={busy}
          outdated={draft.outdated.map((k) => npcLabels[k] ?? k.replace("stats.", ""))}
        />
      )}
      {warnings.map((w) => (
        <p className="abyss-muted" key={w}>
          {w}
        </p>
      ))}
      <label>
        NPC 姓名
        <input
          required
          maxLength={80}
          value={n.name}
          onChange={(e) => change("name", e.target.value)}
        />
      </label>
      <label>
        身份／描述
        <input
          maxLength={6000}
          value={n.description}
          onChange={(e) => change("description", e.target.value)}
        />
      </label>
      {enabled && presets.length > 0 && (
        <details className="abyss-combat-lines">
          <summary>
            NPC 自律台词 <small>{selectedPreset?.name ?? "自定义"}</small>
          </summary>
          <p className="abyss-muted">
            自律模式下，触发时以该 NPC 的身份向全桌发言。每句最多 200
            字，清空该句即静音。修改从下一场战斗生效。
          </p>
          <label>
            台词预设
            <select
              value={selectedPreset?.name ?? ""}
              onChange={(e) => {
                const preset = presets.find((p) => p.name === e.target.value);
                if (preset) change("combatLines", { ...preset.lines });
              }}
            >
              <option value="" disabled>
                自定义
              </option>
              {presets.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="npc-lines-grid">
            {cues.map((cue) => (
              <label key={cue}>
                {npcLineLabels[cue]}
                <input
                  maxLength={200}
                  value={shownLines[cue] ?? ""}
                  onChange={(e) =>
                    change("combatLines", { ...n.combatLines, [cue]: e.target.value })
                  }
                  placeholder="不发言"
                />
              </label>
            ))}
          </div>
          <p className="abyss-muted">
            开场、首次降到半血和首次倒地各说一次；直接倒地只说倒地台词。治疗和攻击在采取行动时触发。
          </p>
        </details>
      )}
      <h3>属性 · 未知项留空</h3>
      <div className="abyss-stat-grid">
        {Object.entries(names).map(([k, label]) => (
          <label key={k}>
            {label} {k}
            <input
              type="number"
              min={0}
              max={999}
              value={n.stats[k] ?? ""}
              onChange={(e) => stat(k, e.target.value)}
            />
          </label>
        ))}
      </div>
      <div className="abyss-form-grid">
        {(["hp", "hpMax", "san", "mp"] as const).map((k) => (
          <label key={k}>
            {
              {
                hp: "当前生命 HP",
                hpMax: "生命上限",
                san: "理智 SAN",
                mp: "魔法 MP",
              }[k]
            }
            <input
              type="number"
              min={0}
              max={k === "san" ? 99 : 9999}
              value={n[k] ?? ""}
              onChange={(e) =>
                change(k, e.target.value === "" ? undefined : Number(e.target.value))
              }
            />
          </label>
        ))}
        {(["damageBonus", "armor", "move", "build"] as const).map((k) => (
          <label key={k}>
            {
              {
                damageBonus: "伤害加值 DB",
                armor: "护甲",
                move: "移动力",
                build: "体格",
              }[k]
            }
            <input
              maxLength={k === "armor" ? 150 : 80}
              value={n[k]}
              onChange={(e) => change(k, e.target.value)}
            />
          </label>
        ))}
      </div>
      <div className="abyss-section-title">
        <h3>技能</h3>
        <button
          type="button"
          onClick={() =>
            change("skills", [...n.skills, { id: crypto.randomUUID(), name: "", value: 0 }])
          }
        >
          <Plus size={15} />
          添加技能
        </button>
      </div>
      {n.skills.map((s, i) => (
        <div className="abyss-npc-row" key={s.id}>
          <input
            aria-label={"NPC 技能名称 " + (i + 1)}
            placeholder="如侦查"
            required
            maxLength={80}
            value={s.name}
            onChange={(e) =>
              change(
                "skills",
                n.skills.map((s, j) => (j === i ? { ...s, name: e.target.value } : s)),
              )
            }
          />
          <input
            aria-label={"NPC 技能数值 " + (i + 1)}
            type="number"
            min={0}
            max={999}
            required
            value={s.value}
            onChange={(e) =>
              change(
                "skills",
                n.skills.map((s, j) => (j === i ? { ...s, value: Number(e.target.value) } : s)),
              )
            }
          />
          <button
            type="button"
            aria-label={"移除技能 " + (i + 1)}
            onClick={() =>
              change(
                "skills",
                n.skills.filter((_, j) => j !== i),
              )
            }
          >
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      <div className="abyss-section-title">
        <h3>武器与攻击</h3>
        <button
          type="button"
          onClick={() =>
            change("weapons", [
              ...n.weapons,
              {
                id: crypto.randomUUID(),
                name: "",
                skill: "",
                damage: "",
                notes: "",
              },
            ])
          }
        >
          <Plus size={15} />
          添加武器
        </button>
      </div>
      {n.weapons.map((w, i) => (
        <fieldset className="abyss-npc-weapon" key={w.id}>
          <div className="abyss-form-grid">
            <label>
              武器／攻击名称
              <input
                required
                maxLength={100}
                value={w.name}
                onChange={(e) =>
                  change(
                    "weapons",
                    n.weapons.map((w, j) => (i === j ? { ...w, name: e.target.value } : w)),
                  )
                }
              />
            </label>
            <label>
              命中值（可留空）
              <input
                type="number"
                min={0}
                max={999}
                value={w.value ?? ""}
                onChange={(e) =>
                  change(
                    "weapons",
                    n.weapons.map((w, j) =>
                      i === j
                        ? {
                            ...w,
                            value: e.target.value === "" ? undefined : Number(e.target.value),
                          }
                        : w,
                    ),
                  )
                }
              />
            </label>
            <label>
              使用技能名（可留空）
              <input
                maxLength={80}
                value={w.skill}
                onChange={(e) =>
                  change(
                    "weapons",
                    n.weapons.map((w, j) => (i === j ? { ...w, skill: e.target.value } : w)),
                  )
                }
              />
            </label>
            <label>
              伤害表达式
              <input
                maxLength={100}
                placeholder="如 1D6+DB"
                value={w.damage}
                onChange={(e) =>
                  change(
                    "weapons",
                    n.weapons.map((w, j) => (i === j ? { ...w, damage: e.target.value } : w)),
                  )
                }
              />
            </label>
          </div>
          <div className="abyss-grid two">
            <label>
              弹容量（火器填写整数）
              <input
                maxLength={80}
                value={w.ammo ?? "—"}
                onChange={(e) =>
                  change(
                    "weapons",
                    n.weapons.map((x, j) => (i === j ? { ...x, ammo: e.target.value } : x)),
                  )
                }
              />
            </label>
            <label>
              故障值
              <input
                maxLength={80}
                value={w.malfunction ?? "100"}
                onChange={(e) =>
                  change(
                    "weapons",
                    n.weapons.map((x, j) => (i === j ? { ...x, malfunction: e.target.value } : x)),
                  )
                }
              />
            </label>
          </div>
          <label>
            <input
              type="checkbox"
              checked={w.impale ?? false}
              onChange={(e) =>
                change(
                  "weapons",
                  n.weapons.map((x, j) => (i === j ? { ...x, impale: e.target.checked } : x)),
                )
              }
            />
            可穿刺（子弹／刀刃；霰弹枪通常不穿刺）
          </label>
          <label>
            射程、次数或其他说明
            <input
              maxLength={500}
              value={w.notes}
              onChange={(e) =>
                change(
                  "weapons",
                  n.weapons.map((w, j) => (i === j ? { ...w, notes: e.target.value } : w)),
                )
              }
            />
          </label>
          <button
            type="button"
            onClick={() =>
              change(
                "weapons",
                n.weapons.filter((_, j) => j !== i),
              )
            }
          >
            <Trash2 size={16} />
            移除武器
          </button>
        </fieldset>
      ))}
      <label>
        守密人笔记
        <textarea
          rows={3}
          maxLength={12000}
          value={n.notes}
          onChange={(e) => change("notes", e.target.value)}
        />
      </label>
      {n.sourceText && (
        <details>
          <summary>查看导入原文</summary>
          <pre className="abyss-npc-source">{n.sourceText}</pre>
        </details>
      )}
      <CocError error={error} />
      <p className="abyss-muted">
        无需职业、年龄、购点或完整属性。缺失值保持空白，检定时不会自动猜测。
      </p>
      <button className="abyss-primary" disabled={busy}>
        {busy ? "正在保存…" : "保存 NPC 简卡"}
      </button>
    </form>
  );
}
function NpcRoll({
  npc: n,
  path,
  channels,
  rolled,
  busy,
  setBusy,
}: Busy & {
  npc: Npc;
  path: string;
  channels?: Channels;
  rolled: (m: Message) => void;
}) {
  const scope = useDraftScope(npcDraft(path, n.id) + ":roll");
  const attempt = useDraftRef<{ signature: string; operationId: string } | null>(
    scope,
    "attempt",
    null,
  );
  const [kind, setKind] = useDraftState(scope, "kind", "attribute"),
    [key, setKey] = useDraftState(scope, "key", Object.keys(n.stats)[0] ?? ""),
    [purpose, setPurpose] = useDraftState(scope, "purpose", ""),
    [audience, setAudience] = useDraftState(scope, "audience", "keeper"),
    [bonus, setBonus] = useDraftState(scope, "bonus", 0),
    [difficulty, setDifficulty] = useDraftState(scope, "difficulty", "regular"),
    [error, setError] = useState("");
  const options =
    kind === "attribute"
      ? Object.entries(n.stats).map(([id, value]) => ({
          id,
          name: names[id] ?? id,
          value,
        }))
      : kind === "skill"
        ? n.skills
        : kind === "sanity"
          ? [{ id: "sanity", name: "理智", value: n.san }]
          : n.weapons;
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const to = channels?.speakIn();
      const fields = {
        ...to,
        kind,
        key,
        purpose,
        audience,
        bonus: kind === "sanity" ? 0 : bonus,
        difficulty: kind === "sanity" ? "regular" : difficulty,
      };
      const signature = JSON.stringify(fields);
      if (attempt.current?.signature !== signature)
        attempt.current = { signature, operationId: crypto.randomUUID() };
      const message = await post<Message>("/coc7" + path + "/" + n.id + "/rolls", {
        ...fields,
        operationId: attempt.current.operationId,
      });
      clearDraft(scope);
      rolled(message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <CocDraftNotice scope={scope} locked={busy} />
      <h3>{n.name}</h3>
      <label>
        NPC 检定类型
        <select
          value={kind}
          onChange={(e) => {
            const k = e.target.value;
            setKind(k);
            setKey(
              k === "attribute"
                ? (Object.keys(n.stats)[0] ?? "")
                : k === "skill"
                  ? (n.skills[0]?.id ?? "")
                  : k === "sanity"
                    ? "sanity"
                    : (n.weapons[0]?.id ?? ""),
            );
          }}
        >
          <option value="attribute">属性</option>
          <option value="skill">技能</option>
          <option value="weapon">武器命中</option>
          <option value="damage">武器伤害</option>
          <option value="sanity">理智</option>
        </select>
      </label>
      <label>
        NPC 使用项目
        <select value={key} onChange={(e) => setKey(e.target.value)}>
          {!options.length && <option value="">尚无已填写项目</option>}
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
              {"value" in o && o.value !== undefined ? ` · ${o.value}` : ""}
            </option>
          ))}
        </select>
      </label>
      {kind !== "damage" && kind !== "sanity" && (
        <div className="abyss-form-grid">
          <label>
            NPC 要求难度
            <select value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
              <option value="regular">通常</option>
              <option value="hard">困难</option>
              <option value="extreme">极难</option>
            </select>
          </label>
          <label>
            NPC 奖励／惩罚
            <select value={bonus} onChange={(e) => setBonus(Number(e.target.value))}>
              {[-2, -1, 0, 1, 2].map((n) => (
                <option key={n} value={n}>
                  {n < 0 ? "惩罚 " + -n : n > 0 ? "奖励 " + n : "无"}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <label>
        检定可见范围
        <select value={audience} onChange={(e) => setAudience(e.target.value)}>
          <option value="keeper">暗骰 · 仅本剧本守密人可见</option>
          <option value="table">公开 · 全桌可见</option>
        </select>
      </label>
      <label>
        NPC 行动目的
        <input
          required
          maxLength={500}
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
        />
      </label>
      {channels && <ChannelNote channels={channels} />}
      <CocError error={error} />
      <button className="abyss-primary" disabled={busy || !key}>
        <Dices size={17} />
        {busy ? "正在掷骰…" : "执行 NPC 掷骰"}
      </button>
    </form>
  );
}
