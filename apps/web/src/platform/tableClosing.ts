import type { GenericTable, RulesModule } from "./types";
import { tableFeatures } from "./tableFeatures";

export function tableClosing(table: GenericTable, module: RulesModule, snapshots: boolean) {
  const features = tableFeatures(module);
  const recruiting = table.status === "recruiting";
  const lines = [
    `本桌主持人 · ${table.title}（桌号尾号 ${table.id.slice(-6)}）`,
    recruiting
      ? "确认取消招募并关闭本桌？不能再加入或开始。仅暂离请返回桌列表。"
      : "确认正式结束本桌？不能再续团。仅暂停请取消，选「今晚先停」。",
    "只结束这张桌，不代表整个战役完结。",
  ];
  if (features.rulebooks) {
    lines.push(
      module.tables.rulebooksKept === undefined
        ? "本站未声明结团后是否保留规则书。需要留存请先备份。"
        : module.tables.rulebooksKept
          ? "本站保留桌内规则书，可继续阅读，主持人仍能删除。"
          : "本站将删除本桌规则书和文件，无法恢复。需要留存请先备份。",
    );
  }
  if (features.chat) lines.push("聊天和骰点按原权限保留，只能回看。通用桌不提供整桌记录导出。");
  if (features.tacticalMap) lines.push("沙盘转为只读。");
  if (features.board) lines.push("线索板保留，不能再绘制，主持人仍可清空。");
  if (!recruiting && table.hasScenario) lines.push("本桌停在当前章节，不影响工作室原稿及其他桌。");
  if (module.sheets)
    lines.push(
      snapshots
        ? "角色卡退出本桌。结团时的主持人可回看桌上卡的只读快照。"
        : "角色卡退出本桌。当前服务未声明结团快照，请提前留存。",
    );
  return lines.join("\n\n");
}
