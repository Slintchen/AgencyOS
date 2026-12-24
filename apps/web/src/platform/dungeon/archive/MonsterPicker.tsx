import { usePlatform } from "../../PlatformProvider";
import { archiveEditions, hasArchive } from "./availability";
import { ArchiveFrame } from "./ArchiveFrame";
import type { Monster } from "./bridge";

export type { Monster } from "./bridge";

export function MonsterPicker({
  moduleId,
  edition,
  onPick,
}: {
  moduleId: string;
  edition: string;
  onPick: (monster: Monster) => void;
}) {
  const { moduleById, hasCapability } = usePlatform();
  const module = moduleById(moduleId);
  if (!hasArchive(module, hasCapability) || !archiveEditions(module).includes(edition))
    return <p role="alert">当前模块未开放本桌版本的怪物图鉴。</p>;
  return (
    <section
      className="dg-monster-picker"
      aria-label={`怪物图鉴 · ${edition} 版`}
      style={{
        display: "flex",
        minWidth: 0,
        width: "100%",
        height: "var(--dg-picker-height, clamp(350px, 60dvh, 680px))",
      }}
    >
      <ArchiveFrame moduleId={moduleId} edition={edition} onPick={onPick} />
    </section>
  );
}
