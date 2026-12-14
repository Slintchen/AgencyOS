import { useState, type CSSProperties, type FormEvent } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import type { Scene } from "./model";
import { byColor, spawnGroups, type SpawnGroup } from "./spawnGroups";

type Spawns = NonNullable<Scene["spawns"]>;

/**
 * A scene's rally point groups as a row of choices, for the table room. Each one shows
 * the colour its points have on the map and how many points it has.
 */
export function SpawnChoice({
  label,
  spawns,
  colors,
  value,
  pick,
}: {
  label: string;
  spawns?: Spawns;
  colors: ReadonlyMap<string, string>;
  value: string;
  pick: (group: string) => void;
}) {
  return (
    <div className="tm-spawn-choice" role="group" aria-label={label}>
      {byColor(spawnGroups(spawns), colors).map((g) => (
        <button
          key={g.name}
          type="button"
          className="tm-spawn-pick"
          aria-pressed={g.name === value}
          style={{ "--spawn": colors.get(g.name) } as CSSProperties}
          onClick={() => pick(g.name)}
        >
          <i aria-hidden="true" />
          <span>{g.name}</span>
          <small>{g.count} 个</small>
        </button>
      ))}
    </div>
  );
}

/**
 * The rally point panel of the map editor. It lists the scene's groups with the colour
 * each one has on the map; the highlighted group is where left clicks put new points.
 */
export function SpawnPanel({
  spawns = [],
  colors,
  current,
  setCurrent,
  change,
  notify,
}: {
  spawns?: Spawns;
  colors: ReadonlyMap<string, string>;
  current: string;
  setCurrent: (group: string) => void;
  change: (spawns: Spawns) => void;
  notify: (message: string) => void;
}) {
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState("");
  const groups = byColor(spawnGroups(spawns, current), colors);

  function add(e: FormEvent) {
    e.preventDefault();
    const group = name.trim();
    if (!group) return;
    setCurrent(group);
    setName("");
  }
  function rename(from: string, value: string) {
    setRenaming("");
    const to = value.trim();
    if (!to || to === from) return;
    // A group with no points yet only exists as the current choice, so taking its name is fine.
    if (groups.some((g) => g.name === to && g.count > 0)) {
      notify(`已有分组「${to}」`);
      return;
    }
    if (spawns.some((p) => p.group === from))
      change(spawns.map((p) => (p.group === from ? { ...p, group: to } : p)));
    if (current === from) setCurrent(to);
  }
  function remove(group: SpawnGroup) {
    change(spawns.filter((p) => p.group !== group.name));
    if (current === group.name)
      setCurrent(groups.find((g) => g.name !== group.name && g.count > 0)?.name ?? "入口");
    notify(`已删除「${group.name}」的 ${group.count} 个集结点，可撤销`);
  }

  return (
    <>
      <h3>集结点 · {spawns.length} / 128</h3>
      <ul className="tm-spawn-groups" aria-label="集结点分组">
        {groups.map((g) => (
          <li key={g.name} style={{ "--spawn": colors.get(g.name) } as CSSProperties}>
            {renaming === g.name ? (
              <input
                aria-label={`分组「${g.name}」的新名称`}
                autoFocus
                maxLength={30}
                defaultValue={g.name}
                onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") {
                    e.currentTarget.value = g.name;
                    e.currentTarget.blur();
                  }
                }}
                onBlur={(e) => rename(g.name, e.currentTarget.value)}
              />
            ) : (
              <button
                className="tm-spawn-pick"
                aria-pressed={g.name === current}
                title={g.name === current ? "当前分组：左键放下的集结点归入这一组" : "设为当前分组"}
                onClick={() => setCurrent(g.name)}
              >
                <i aria-hidden="true" />
                <span>{g.name}</span>
                <small>{g.count ? `${g.count} 个` : "未放置"}</small>
              </button>
            )}
            <button
              className="tm-spawn-tool"
              title="重命名"
              aria-label={`重命名分组「${g.name}」`}
              onClick={() => setRenaming(g.name)}
            >
              <Pencil />
            </button>
            {g.count > 0 && (
              <button
                className="tm-spawn-tool"
                title="删除这一组的集结点"
                aria-label={`删除分组「${g.name}」`}
                onClick={() => remove(g)}
              >
                <Trash2 />
              </button>
            )}
          </li>
        ))}
      </ul>
      <form className="tm-spawn-add" onSubmit={add}>
        <input
          aria-label="新分组名称"
          placeholder="新分组名称"
          maxLength={30}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" disabled={!name.trim()}>
          <Plus />
          新建
        </button>
      </form>
      <p>
        高亮的是当前分组：左键把格子设为它的集结点（点在别组的点上会改组），右键移除。地图上实线框是当前分组，虚线框是其他分组。同组集结点供全员随机、不重复落位。
      </p>
    </>
  );
}
