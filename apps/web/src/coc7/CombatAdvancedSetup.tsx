import type { Weapon } from "./CombatPanel";
import type { Ammo } from "./combatAdvanced";

export function AmmoFields({
  weapon,
  ammo,
  advanced,
  initial,
  update,
}: {
  weapon: Weapon;
  ammo: Ammo;
  advanced: boolean;
  initial: boolean;
  update: (ammo: Ammo) => void;
}) {
  const sizes =
    advanced && weapon.capacities && weapon.capacities.length > 1 ? weapon.capacities : undefined;
  return (
    <div>
      {sizes && (
        <label>
          {weapon.name} 弹匣规格
          <select
            required={initial}
            value={ammo.capacity ?? ""}
            onChange={(e) =>
              update({
                ...ammo,
                capacity: e.target.value ? Number(e.target.value) : undefined,
                rounds: "",
              })
            }
          >
            <option value="" disabled={initial}>
              {initial ? "选择本场规格，再填写余弹" : "本场不启用 · 交 KP 手裁"}
            </option>
            {sizes.map((size) => (
              <option key={size} value={size}>
                {size} 发
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="abyss-grid two">
        <label>
          {weapon.name} 当前弹数
          <input
            required
            type="number"
            min={0}
            disabled={!!sizes && !ammo.capacity}
            max={sizes ? ammo.capacity : weapon.capacity}
            value={ammo.rounds}
            onChange={(e) =>
              update({ ...ammo, rounds: e.target.value === "" ? "" : Number(e.target.value) })
            }
          />
        </label>
        <label>
          备用弹数
          <input
            type="number"
            min={0}
            max={99999}
            disabled={!!sizes && !ammo.capacity}
            value={ammo.reserve}
            onChange={(e) => update({ ...ammo, reserve: Number(e.target.value) })}
          />
        </label>
      </div>
    </div>
  );
}
