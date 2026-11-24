import { useEffect, useState } from "react";
import { Backpack, Plus, Swords, X } from "lucide-react";
import { post } from "../api";
import { clearDraft, useDraftScope, useDraftState } from "../drafts";
import { CocDraftNotice, CocError, CocModal } from "./shared";
import type {
  Profile,
  Card,
  Catalog,
  Stats,
  Assets,
  EquippedWeapon,
  CustomWeaponStats,
  Skill,
  WeaponType,
} from "./types";

const rows = [
  ["description", "个人描述"],
  ["belief", "思想／信念"],
  ["person", "重要之人"],
  ["place", "意义非凡之地"],
  ["treasure", "宝贵之物"],
  ["traits", "特点"],
  ["scars", "伤口／疤痕"],
  ["phobias", "恐惧症／狂躁症"],
];
export function emptySheet(): Pick<Profile, "backpack" | "background" | "wealth"> {
  return {
    backpack: {
      items: Array(10).fill(null),
      weapons: [{ typeId: "unarmed", name: "肉搏" }, ...Array(5).fill(null)],
    },
    background: {
      rows: rows.map(([key]) => ({ key, value: "", marked: false })),
      story: "",
    },
    wealth: {
      era: "auto",
      currency: "",
      description: "",
      customTiers: Array.from({ length: 6 }, () => ({
        cash: "",
        assets: "",
        spending: "",
      })),
    },
  };
}
type Preview = { assets: Assets; weapons: (EquippedWeapon | null)[] };
export function SheetSections({
  profile: p,
  change,
  catalog,
  stats,
  card,
  readonly = false,
}: {
  profile: Profile;
  change: (k: keyof Profile, v: any) => void;
  catalog: Catalog;
  stats?: Stats;
  card?: Card | null;
  readonly?: boolean;
}) {
  const [preview, setPreview] = useState<Preview | null>(
      card ? { assets: card.assets, weapons: card.weapons } : null,
    ),
    [error, setError] = useState(""),
    [item, setItem] = useState<number | null>(null),
    [weapon, setWeapon] = useState<number | null>(null);
  const request = JSON.stringify({
    profile: { ...p, name: p.name || "预览调查员" },
    stats,
    cardId: card?.id,
  });
  useEffect(() => {
    if (readonly || !stats) return;
    let live = true;
    const timer = setTimeout(() => {
      post<Preview>("/coc7/sheet-preview", JSON.parse(request))
        .then((d) => {
          if (live) {
            setPreview(d);
            setError("");
          }
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [request, readonly, !!stats]);
  const money = (v: Assets["cash"]) =>
    v === null
      ? "待配置"
      : typeof v === "number"
        ? (preview?.assets.currency ?? "") + v.toLocaleString("zh-CN", { maximumFractionDigits: 2 })
        : v;
  return (
    <>
      <section className="abyss-panel">
        <div className="abyss-section-title">
          <div>
            <small>FINANCES / CREDIT RATING</small>
            <h2>资产与生活</h2>
          </div>
          <span className="abyss-tag">信用评级 {preview?.assets.credit ?? "—"}</span>
        </div>
        <div className="abyss-form-grid">
          <label>
            资产时代
            <select
              disabled={readonly}
              value={p.wealth.era}
              onChange={(e) => change("wealth", { ...p.wealth, era: e.target.value })}
            >
              <option value="auto">根据人物年代自动识别</option>
              <option value="1920s">1920 年代美元</option>
              <option value="modern">现代美元</option>
              <option value="custom">自定义货币与资产表</option>
            </select>
          </label>
          {(preview?.assets.custom || p.wealth.era === "custom") && (
            <label>
              货币单位
              <input
                disabled={readonly}
                maxLength={30}
                value={p.wealth.currency}
                onChange={(e) => change("wealth", { ...p.wealth, currency: e.target.value })}
                placeholder="例如：里弗、英镑"
              />
            </label>
          )}
        </div>
        {preview && (
          <>
            <div className="abyss-finances">
              <div>
                <small>生活水平</small>
                <strong>{preview.assets.label}</strong>
              </div>
              <div>
                <small>现金</small>
                <strong>{money(preview.assets.cash)}</strong>
              </div>
              <div>
                <small>其他资产</small>
                <strong>{money(preview.assets.assets)}</strong>
              </div>
              <div>
                <small>消费水平</small>
                <strong>{money(preview.assets.spending)}</strong>
              </div>
            </div>
            <p>{preview.assets.description}</p>
            <dl className="abyss-asset-details">
              <dt>住所</dt>
              <dd>{preview.assets.residence}</dd>
              <dt>旅行</dt>
              <dd>{preview.assets.travel}</dd>
            </dl>
          </>
        )}
        {(preview?.assets.custom || p.wealth.era === "custom") && (
          <details open>
            <summary>自定义资产参照表（按信用评级分档）</summary>
            <p className="abyss-muted">
              该年代没有内置货币表，请与 KP 核定金额；不会套用现代美元。
            </p>
            <div className="abyss-sheet-scroll">
              <table>
                <thead>
                  <tr>
                    <th>生活水平</th>
                    <th>现金</th>
                    <th>其他资产</th>
                    <th>消费水平</th>
                  </tr>
                </thead>
                <tbody>
                  {catalog.lifestyles.map((t, i) => (
                    <tr key={i}>
                      <td>{t.label}</td>
                      {(["cash", "assets", "spending"] as const).map((k) => (
                        <td key={k}>
                          <input
                            aria-label={
                              t.label +
                              {
                                cash: "现金",
                                assets: "其他资产",
                                spending: "消费水平",
                              }[k]
                            }
                            disabled={readonly}
                            maxLength={80}
                            value={p.wealth.customTiers[i][k]}
                            onChange={(e) =>
                              change("wealth", {
                                ...p.wealth,
                                customTiers: p.wealth.customTiers.map((r, j) =>
                                  j === i ? { ...r, [k]: e.target.value } : r,
                                ),
                              })
                            }
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
        <label>
          资产描述
          <textarea
            disabled={readonly}
            rows={3}
            maxLength={4000}
            value={p.wealth.description}
            onChange={(e) => change("wealth", { ...p.wealth, description: e.target.value })}
            placeholder="具体财产、住所、存款或负债的说明"
          />
        </label>
        <CocError error={error} />
      </section>
      <section className="abyss-panel">
        <div className="abyss-section-title">
          <div>
            <small>BACKPACK / EQUIPMENT</small>
            <h2>
              <Backpack size={23} />
              背包
            </h2>
          </div>
          <span className="abyss-tag">物品 {p.backpack.items.filter(Boolean).length} / 10</span>
        </div>
        <div className="abyss-item-grid">
          {p.backpack.items.map((v, i) => (
            <button
              type="button"
              className={"abyss-item-slot " + (readonly ? "readonly" : "")}
              key={i}
              onClick={() => !readonly && setItem(i)}
              aria-label={"物品槽 " + (i + 1) + (v ? " " + v.name + " 数量 " + v.quantity : " 空")}
            >
              <small>{String(i + 1).padStart(2, "0")}</small>
              <span className="item-icon">{v?.icon || <Plus size={25} />}</span>
              <b>{v?.name || "空物品槽"}</b>
              {v && <span className="item-quantity">×{v.quantity}</span>}
            </button>
          ))}
        </div>
        <div className="abyss-section-title">
          <h3>武器装备 · 6 个槽位</h3>
          <small>肉搏固定占用第 1 槽</small>
        </div>
        <div className="abyss-weapon-grid">
          {p.backpack.weapons.map((slot, i) => {
            const w = preview?.weapons[i];
            return (
              <article className="abyss-weapon-slot" key={i}>
                <header>
                  <span>SLOT {String(i + 1).padStart(2, "0")}</span>
                  {!readonly && (
                    <button type="button" onClick={() => setWeapon(i)}>
                      {slot ? "编辑装备" : "添加武器"}
                    </button>
                  )}
                </header>
                {slot ? (
                  <>
                    <h3>
                      <Swords size={19} />
                      {slot.name || w?.type}
                    </h3>
                    <p className="abyss-muted">
                      {w?.type ?? "正在读取类型…"} · {w?.skill ?? "—"}
                      {(slot.custom || w?.customized) && (
                        <span className="abyss-tag">自定义属性</span>
                      )}
                    </p>
                    <div className="abyss-weapon-facts">
                      <span>
                        成功率
                        <b>
                          {w?.success === null ? "待匹配技能" : (w?.success ?? "—")}
                          {w?.success !== null ? "%" : ""}
                        </b>
                        <small>
                          困难 {w?.hard ?? "—"} / 极难 {w?.extreme ?? "—"}
                        </small>
                      </span>
                      <span>
                        射程<b>{w?.range ?? "—"}</b>
                      </span>
                      <span>
                        伤害公式<b>{w?.damage ?? "—"}</b>
                        <small>代入 DB：{w?.damageFormula ?? "—"}</small>
                      </span>
                      <span>
                        每轮攻击次数<b>{w?.attacks ?? "—"}</b>
                      </span>
                      <span>
                        装弹量<b>{w?.ammo ?? "—"}</b>
                      </span>
                      <span>
                        故障值／穿刺
                        <b>
                          {w?.malfunction ?? "—"} / {w?.impale ? "可穿刺" : "—"}
                        </b>
                      </span>
                    </div>
                    {w?.skillChoices && w.skillChoices.length > 1 && (
                      <label>
                        对应技能
                        <select
                          disabled={readonly}
                          value={slot.skillId ?? ""}
                          onChange={(e) =>
                            change("backpack", {
                              ...p.backpack,
                              weapons: p.backpack.weapons.map((s, j) =>
                                j === i
                                  ? {
                                      ...s,
                                      skillId: e.target.value || undefined,
                                    }
                                  : s,
                              ),
                            })
                          }
                        >
                          <option value="">自动匹配</option>
                          {w.skillChoices.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.label} · {s.value}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <small className="abyss-muted">常见时代：{w?.eras ?? "—"}</small>
                  </>
                ) : (
                  <p className="abyss-empty-slot">未装备</p>
                )}
              </article>
            );
          })}
        </div>
        {p.possessions && (
          <details>
            <summary>旧版／导入的物品原文</summary>
            <pre className="abyss-npc-source">{p.possessions}</pre>
          </details>
        )}
      </section>
      <section className="abyss-panel">
        <div className="abyss-section-title">
          <div>
            <small>BACKSTORY / WHAT YOU CHERISH</small>
            <h2>你所珍视的一切</h2>
          </div>
        </div>
        <div className="abyss-sheet-scroll">
          <table className="abyss-background-table">
            <thead>
              <tr>
                <th>个人特质</th>
                <th>具体描述</th>
                <th>标记</th>
                <th>故事详述</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([key, label], i) => (
                <tr key={key}>
                  <th>{label}</th>
                  <td>
                    <textarea
                      aria-label={label + "具体描述"}
                      disabled={readonly}
                      rows={i >= 6 ? 2 : 1}
                      maxLength={2000}
                      value={p.background.rows[i].value}
                      onChange={(e) =>
                        change("background", {
                          ...p.background,
                          rows: p.background.rows.map((r, j) =>
                            j === i ? { ...r, value: e.target.value } : r,
                          ),
                        })
                      }
                    />
                  </td>
                  <td>
                    {i < 6 && (
                      <input
                        aria-label={"标记" + label}
                        type="checkbox"
                        disabled={readonly}
                        checked={p.background.rows[i].marked}
                        onChange={(e) =>
                          change("background", {
                            ...p.background,
                            rows: p.background.rows.map((r, j) =>
                              j === i ? { ...r, marked: e.target.checked } : r,
                            ),
                          })
                        }
                      />
                    )}
                  </td>
                  {i === 0 && (
                    <td rowSpan={8} className="abyss-story-cell">
                      <textarea
                        aria-label="背景故事详述"
                        disabled={readonly}
                        rows={19}
                        maxLength={12000}
                        value={p.background.story}
                        onChange={(e) =>
                          change("background", {
                            ...p.background,
                            story: e.target.value,
                          })
                        }
                      />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {item !== null && (
        <ItemEditor
          key={item}
          draft={`coc-item:${card?.id ?? "new"}:${item}`}
          index={item}
          current={p.backpack.items[item]}
          close={() => setItem(null)}
          save={(value) => {
            change("backpack", {
              ...p.backpack,
              items: p.backpack.items.map((s, i) => (i === item ? value : s)),
            });
            setItem(null);
          }}
        />
      )}
      {weapon !== null && (
        <WeaponEditor
          key={weapon}
          draft={`coc-weapon:${card?.id ?? "new"}:${weapon}`}
          index={weapon}
          current={p.backpack.weapons[weapon]}
          catalog={catalog}
          skills={p.skills}
          close={() => setWeapon(null)}
          save={(value) => {
            change("backpack", {
              ...p.backpack,
              weapons: p.backpack.weapons.map((s, i) => (i === weapon ? value : s)),
            });
            setWeapon(null);
          }}
        />
      )}
    </>
  );
}
function ItemEditor({
  draft,
  index,
  current,
  close,
  save,
}: {
  draft: string;
  index: number;
  current: Profile["backpack"]["items"][number];
  close: () => void;
  save: (v: Profile["backpack"]["items"][number]) => void;
}) {
  // A draft made over another item does not apply to the one now in this slot.
  const scope = useDraftScope(draft + ":" + JSON.stringify(current));
  const [name, setName] = useDraftState(scope, "name", current?.name ?? ""),
    [quantity, setQuantity] = useDraftState(scope, "quantity", current?.quantity ?? 1),
    [icon, setIcon] = useDraftState(scope, "icon", current?.icon ?? "📦");
  const finish = (value: Profile["backpack"]["items"][number]) => {
    clearDraft(scope);
    save(value);
  };
  return (
    <CocModal title={"物品槽 " + (index + 1)} close={close}>
      <CocDraftNotice scope={scope} locked={false} />
      <label>
        物品名称
        <input
          autoFocus
          required
          maxLength={100}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label>
        物品数量
        <input
          type="number"
          required
          min={1}
          max={99999}
          value={quantity}
          onChange={(e) => setQuantity(Number(e.target.value))}
        />
      </label>
      <label>
        显示外观（Emoji）
        <input maxLength={16} value={icon} onChange={(e) => setIcon(e.target.value)} />
      </label>
      <div className="abyss-emoji-picker">
        {["📦", "🔑", "📖", "🕯️", "🔦", "🧪", "🩹", "🧰", "✉️", "💰", "🧭", "🗡️"].map((e) => (
          <button type="button" key={e} aria-label={"使用图标 " + e} onClick={() => setIcon(e)}>
            {e}
          </button>
        ))}
      </div>
      <div className="abyss-actions">
        <button
          type="button"
          className="abyss-primary"
          disabled={!name.trim() || quantity < 1 || !Number.isInteger(quantity)}
          onClick={() => finish({ name: name.trim(), quantity, icon: icon || "📦" })}
        >
          放入背包
        </button>
        {current && (
          <button type="button" onClick={() => finish(null)}>
            清空此槽
          </button>
        )}
      </div>
    </CocModal>
  );
}
function WeaponEditor({
  draft,
  index,
  current,
  catalog,
  skills,
  close,
  save,
}: {
  draft: string;
  index: number;
  current: Profile["backpack"]["weapons"][number];
  catalog: Catalog;
  skills: Skill[];
  close: () => void;
  save: (v: Profile["backpack"]["weapons"][number]) => void;
}) {
  const scope = useDraftScope(draft + ":" + JSON.stringify(current));
  const [typeId, setType] = useDraftState(scope, "typeId", current?.typeId ?? ""),
    [name, setName] = useDraftState(scope, "name", current?.name ?? ""),
    [customized, setCustomized] = useDraftState(scope, "customized", !!current?.custom),
    [custom, setCustom] = useDraftState<CustomWeaponStats>(
      scope,
      "custom",
      current?.custom ?? weaponDefaults(catalog.weaponTypes.find((t) => t.id === current?.typeId)),
    ),
    [skillId, setSkillId] = useDraftState(scope, "skillId", current?.skillId);
  const finish = (value: Profile["backpack"]["weapons"][number]) => {
    clearDraft(scope);
    save(value);
  };
  const type = catalog.weaponTypes.find((t) => t.id === typeId);
  const isCustom = typeId === "custom" || customized;
  const skillSuggestions = Array.from(
    new Set(
      [
        ...catalog.skills.flatMap((s) => [s.name, ...(s.options ?? []).map((o) => o.name)]),
        ...skills.map((s) => s.specialty),
      ].filter(Boolean),
    ),
  );
  const customValid = [
    custom.skill,
    custom.damage,
    custom.range,
    custom.attacks,
    custom.ammo,
    custom.malfunction,
  ].every((value) => !!value.trim());
  const canSave =
    !!(type || typeId === "custom") &&
    (!isCustom || customValid) &&
    (typeId !== "custom" || !!name.trim());
  const changeCustom = (key: keyof CustomWeaponStats, value: string | boolean) => {
    setCustom((previous) => ({ ...previous, [key]: value }));
    if (key === "skill") setSkillId(undefined);
  };
  return (
    <CocModal title={"武器装备槽 " + (index + 1)} close={close}>
      <CocDraftNotice scope={scope} locked={false} />
      <label>
        武器类型
        <select
          required
          disabled={index === 0}
          value={typeId}
          onChange={(e) => {
            const id = e.target.value;
            setType(id);
            setCustomized(id === "custom");
            setCustom(weaponDefaults(catalog.weaponTypes.find((t) => t.id === id)));
            setSkillId(undefined);
          }}
        >
          <option value="">请选择类型</option>
          {catalog.weaponTypes
            .filter((t) => (index === 0 ? t.id === "unarmed" : t.id !== "unarmed"))
            .map((t) => (
              <option value={t.id} key={t.id}>
                {t.type}
              </option>
            ))}
          {index > 0 && <option value="custom">自定义武器</option>}
        </select>
      </label>
      <label>
        武器名称
        <input
          maxLength={100}
          required={typeId === "custom"}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={type?.type ?? "自行命名"}
        />
      </label>
      {type && (
        <p className="abyss-muted">
          模板：使用 {type.skill}；伤害 {type.damage}；射程 {type.range}；每轮 {type.attacks}{" "}
          次；装弹量 {type.ammo}。成功率由人物技能自动计算。
        </p>
      )}
      {type && (
        <label className="abyss-check">
          <input
            type="checkbox"
            checked={customized}
            onChange={(e) => {
              setCustomized(e.target.checked);
              setCustom(weaponDefaults(type));
              setSkillId(undefined);
            }}
          />
          自定义属性（从所选武器复制，可按团本调整）
        </label>
      )}
      {isCustom && (
        <div className="abyss-custom-weapon">
          <div className="abyss-form-grid">
            <label>
              对应技能／专长
              <input
                required
                maxLength={80}
                list="coc-weapon-skill-suggestions"
                value={custom.skill}
                onChange={(e) => changeCustom("skill", e.target.value)}
                placeholder="例如：手枪、斗殴"
              />
              <datalist id="coc-weapon-skill-suggestions">
                {skillSuggestions.map((skill) => (
                  <option key={skill} value={skill} />
                ))}
              </datalist>
            </label>
            <label>
              伤害公式
              <input
                required
                maxLength={100}
                value={custom.damage}
                onChange={(e) => changeCustom("damage", e.target.value)}
                placeholder="例如：2D3+DB"
              />
            </label>
            {(
              [
                ["range", "射程", "例如：15码、接触"],
                ["attacks", "每轮攻击次数", "例如：1、1（3）"],
                ["ammo", "装弹量", "例如：6；不适用填 —"],
                ["malfunction", "故障值", "例如：100；不适用填 —"],
              ] as const
            ).map(([key, label, placeholder]) => (
              <label key={key}>
                {label}
                <input
                  required
                  maxLength={80}
                  value={custom[key]}
                  onChange={(e) => changeCustom(key, e.target.value)}
                  placeholder={placeholder}
                />
              </label>
            ))}
          </div>
          <label className="abyss-check">
            <input
              type="checkbox"
              checked={custom.impale}
              onChange={(e) => changeCustom("impale", e.target.checked)}
            />
            可穿刺
          </label>
          <p className="abyss-muted">
            DB
            为调查员的伤害加值，支持大小写。成功率由对应人物技能计算；自定义参数仅作用于当前装备。
          </p>
        </div>
      )}
      <div className="abyss-actions">
        <button
          type="button"
          className="abyss-primary"
          disabled={!canSave}
          onClick={() =>
            canSave &&
            finish({
              typeId,
              name: name.trim() || type?.type || "自定义武器",
              ...(skillId ? { skillId } : {}),
              ...(isCustom
                ? {
                    custom: {
                      ...custom,
                      skill: custom.skill.trim(),
                      damage: custom.damage.trim(),
                      range: custom.range.trim(),
                      attacks: custom.attacks.trim(),
                      ammo: custom.ammo.trim(),
                      malfunction: custom.malfunction.trim(),
                    },
                  }
                : {}),
            })
          }
        >
          装备此武器
        </button>
        {index > 0 && current && (
          <button type="button" onClick={() => finish(null)}>
            <X size={15} />
            卸下武器
          </button>
        )}
      </div>
    </CocModal>
  );
}

function weaponDefaults(type?: WeaponType): CustomWeaponStats {
  return {
    skill: type?.skill ?? "",
    damage: type?.damage ?? "",
    range: type?.range ?? "接触",
    attacks: type?.attacks ?? "1",
    ammo: type?.ammo ?? "—",
    malfunction: type?.malfunction ?? "—",
    impale: type?.impale ?? false,
  };
}
