import { chapter, draft, type Draft } from "./local";

/** A separate, local example. Neither the starter project nor an existing draft is upgraded. */
export function ruleExample(): Draft {
  const gate = chapter(
    "生锈的铁门",
    "一扇生锈的铁门挡住去路。门后传来低低的咳嗽声。",
    "看守不愿惊动楼上睡着的家人。如果有人敲门，他会先问一句暗号。",
  );
  const landing = chapter("楼梯间", "昏黄的灯下，看守正在翻动一本旧账簿。");
  const guard = crypto.randomUUID();
  gate.resources = [guard];
  landing.resources = [guard];
  const coc = { module: "coc7", edition: "7e" };
  const classic = { module: "dnd5e", edition: "2014" };
  const revised = { module: "dnd5e", edition: "2024" };
  gate.blocks[0].adaptations = [
    {
      ...coc,
      version: 1,
      check: "力量，或用锁匠技能打开门锁",
      difficulty: "推门需要困难成功，开锁需要常规成功。",
      success: "看守以为是换班的同事。",
      failure: "门轴发出刺耳的声音，看守吹响哨子。",
      fields: [{ key: "allowPush", value: true }],
    },
    {
      ...classic,
      version: 1,
      check: "力量（运动）或盗贼工具",
      difficulty: "DC 15",
      success: "赶在巡逻之前进入楼梯间。",
      failure: "门闩没有松动，巡逻的脚步近了。",
    },
    { ...revised, version: 1, check: "使用盗贼工具开锁", difficulty: "DC 13（自订）" },
  ];
  return {
    ...draft(),
    title: "铁门与看守 · 多规则示例",
    formatVersion: 4,
    rules: [
      { ...coc, name: "CoC7", primary: true },
      { ...classic, name: "D&D 5e" },
      { ...revised, name: "D&D 5e" },
    ],
    chapters: [gate, landing],
    library: [
      {
        id: guard,
        kind: "人物",
        name: "看守 · 沈安",
        detail: "替人值夜的账房。每晚十点会偷偷给家人送药。",
        adaptations: [
          { ...coc, version: 1, stats: "聆听 55，侦查 40", fields: [{ key: "hp", value: 10 }] },
          { ...classic, version: 1, stats: "护甲等级 13，生命值 9，察觉 +2" },
          { ...revised, version: 1, stats: "护甲等级 14，生命值 11，察觉 +3" },
        ],
      },
    ],
  };
}
