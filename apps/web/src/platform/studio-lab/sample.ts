// Local UX study. Only title, text and hostNotes belong to the first studio contract.
export type Chapter = {
  id: string;
  title: string;
  text: string;
  hostNotes: string;
  resources: string[];
};
export type Draft = { title: string; chapters: Chapter[] };
export type Resource = { id: string; kind: "地图" | "人物" | "线索"; name: string; detail: string };
export const resources: Resource[] = [
  {
    id: "cell",
    kind: "地图",
    name: "旧海关 · 地下牢房",
    detail: "东侧牢房是起点。向西经过值班室，楼梯通往海关大厅。墙上的排水口直通码头。",
  },
  {
    id: "guard",
    kind: "人物",
    name: "看守 · 老莫",
    detail: "右耳失聪，认得每一艘进港的船。他在等女儿的船靠岸，最怕别人追问昨晚的雾笛。",
  },
  {
    id: "key",
    kind: "线索",
    name: "生锈的铜钥匙",
    detail: "钥匙柄刻着一盏灯塔。它打不开牢门，却恰好能打开灯塔管理员的信箱。",
  },
  {
    id: "letter",
    kind: "线索",
    name: "未寄出的信",
    detail: "信纸带着一股灯油味。末尾写着「雾笛第三次响起时，千万别往海上看」。",
  },
  {
    id: "inn",
    kind: "地图",
    name: "旧旅馆 · 一楼",
    detail: "一楼接待厅。靠窗的两张扶手椅之间有一道浅浅的拖痕，壁炉里还有余温。",
  },
  {
    id: "owner",
    kind: "人物",
    name: "旅馆老板 · 阿黛",
    detail: "她一直说自己没有离开过柜台，但她的鞋底沾着灯塔下才有的红土。",
  },
];
export const sample: Draft = {
  title: "雾港来信",
  chapters: [
    {
      id: crypto.randomUUID(),
      title: "牢房醒来",
      text: "你们被一阵潮水声惊醒。冰冷的石板贴着脸颊，空气里弥漫着铁锈和海盐的气味。\n\n高窗外，雾笛响了两声。走廊尽头传来一串钥匙碰撞的轻响，脚步声停在了门前。\n\n「醒了？那就好。船还没开。」",
      hostNotes:
        "先让每个人说出失去意识前记得的最后一件事。\n\n看守老莫在撒谎。昨晚最后一班船已经离港。如果有人检查排水口，可以在碎石下找到一把铜钥匙。",
      resources: ["cell", "guard", "key"],
    },
    {
      id: crypto.randomUUID(),
      title: "案发现场",
      text: "旧旅馆的大门虚掩着。地毯上有两道湿漉漉的脚印，分别通往壁炉和楼梯。\n\n柜台后面，一只茶杯还冒着热气。",
      hostNotes:
        "第 20 回合前抵达，能目击老板与陌生人的争执。之后抵达，房间里只剩下打碎的茶杯和一封信。",
      resources: ["inn", "owner", "letter"],
    },
    {
      id: crypto.randomUUID(),
      title: "灯塔来信",
      text: "信箱上的封蜡已经剥落。海雾漫过堤岸，灯塔的光束第一次扫过了你们身后的镇子。",
      hostNotes: "如果还没有找到铜钥匙，老莫可以在这里再出现一次。让玩家决定是否读出信的末尾。",
      resources: ["guard", "key", "letter"],
    },
  ],
};
