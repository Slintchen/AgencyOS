// The two columns share a die result, not a duration or a second roll for the other column.
export const bouts = [
  {
    immediate: ["失忆", "只记得最后一处安全地点，想不起自己是怎么来到这里的。"],
    summary: ["失忆", "在陌生地点回过神来，连自己是谁也忘了。记忆会逐渐恢复。"],
  },
  {
    immediate: ["假性残疾", "因心理冲击暂时失明、失聪，或失去一只手臂或一条腿的知觉。"],
    summary: ["被窃", "醒来时身上财物尽失。若带着背景中的宝贵之物，做幸运检定，成功则保住它。"],
  },
  {
    immediate: ["暴力倾向", "不分敌我，攻击身边的人。"],
    summary: [
      "遍体鳞伤",
      "醒来时满身伤痕，HP 降至发作前的一半，不因此造成重伤。财物仍在，受伤经过由 KP 决定。",
    ],
  },
  {
    immediate: ["偏执", "确信有人暗中监视，或同伴已经背叛自己，无法信任任何人。"],
    summary: ["暴力倾向", "在失控期间伤人或毁物。可能记得经过，也可能毫无印象；后果由 KP 决定。"],
  },
  {
    immediate: ["人际依赖", "把眼前的人错认成背景中的重要之人，极力维持两人原有的关系。"],
    summary: ["极端信念", "从背景中选一项思想或信念，以极端方式付诸行动。"],
  },
  {
    immediate: ["昏厥", "当场倒下，直到发作结束才苏醒。"],
    summary: ["重要之人", "不顾一切去找背景中的重要之人，并按这段关系采取行动，可能持续更久。"],
  },
  {
    immediate: ["逃避行为", "不惜抛下同伴，抢用手边的交通工具逃离现场。"],
    summary: ["被收容", "在医院病房或警局拘留室醒来，逐渐回想起自己为何被收容。"],
  },
  {
    immediate: ["歇斯底里", "无法抑制地大笑、哭泣或尖叫。"],
    summary: ["逃避行为", "清醒时已经远离现场，可能迷失在荒野，也可能坐在驶往远方的车船上。"],
  },
  {
    immediate: ["恐惧", "掷 1D100 查恐惧症表或由 KP 指定。即使诱因不在场，也会认定它就在眼前。"],
    summary: ["恐惧", "新增恐惧症。掷 1D100 查表或由 KP 指定；清醒时已采取措施躲避恐惧源。"],
  },
  {
    immediate: ["躁狂", "掷 1D100 查躁狂症表或由 KP 指定，按相应的冲动行事。"],
    summary: [
      "狂躁",
      "新增躁狂症。掷 1D100 查表或由 KP 指定；发作期间沉浸其中，外在表现由 KP 和玩家商定。",
    ],
  },
] as const;

// Keep the client independent of server code. A parity test checks both eras against wealthView.
export type Era = "1920s" | "modern";
type Amount = number | string | { times: number };
type Values = [cash: Amount, assets: Amount, spending: number];
type Tier = { min: number; label: string; travel: string } & Record<Era, Values>;
export const tiers: Tier[] = [
  {
    min: 0,
    label: "身无分文",
    travel: "露宿，靠步行出门。",
    "1920s": [0.5, "没有", 0.5],
    modern: [10, "没有", 10],
  },
  {
    min: 1,
    label: "贫穷",
    travel: "廉价旅舍，最便宜的公共交通。",
    "1920s": [{ times: 1 }, { times: 10 }, 2],
    modern: [{ times: 20 }, { times: 200 }, 40],
  },
  {
    min: 10,
    label: "标准",
    travel: "普通住宅或旅馆，常规交通。",
    "1920s": [{ times: 2 }, { times: 50 }, 10],
    modern: [{ times: 40 }, { times: 1000 }, 200],
  },
  {
    min: 50,
    label: "小康",
    travel: "高档宾馆，头等舱或高档车。",
    "1920s": [{ times: 5 }, { times: 500 }, 50],
    modern: [{ times: 100 }, { times: 10000 }, 1000],
  },
  {
    min: 90,
    label: "富裕",
    travel: "豪宅或总统套房，头等舱或豪车。",
    "1920s": [{ times: 20 }, { times: 2000 }, 250],
    modern: [{ times: 400 }, { times: 40000 }, 5000],
  },
  {
    min: 99,
    label: "富豪",
    travel: "住所与出行几乎不受预算限制。",
    "1920s": [50000, "$5M+", 5000],
    modern: [1000000, "$100M+", 100000],
  },
];

export function creditAt(input: string, era: Era) {
  if (!/^\d{1,2}$/.test(input)) return null;
  const cr = Number(input);
  const tier = tiers.reduce((best, t) => (cr >= t.min ? t : best));
  const [cash, assets, spending] = tier[era];
  const value = (amount: Amount) => (typeof amount === "object" ? amount.times * cr : amount);
  return { tier, cash: value(cash), assets: value(assets), spending };
}

export function money(amount: Amount) {
  if (typeof amount === "object") return `CR × ${amount.times.toLocaleString("en-US")}`;
  if (typeof amount === "number")
    return `$${amount.toLocaleString("en-US", { minimumFractionDigits: amount < 1 ? 2 : 0 })}`;
  if (amount === "$5M+") return "$5,000,000+";
  if (amount === "$100M+") return "$100,000,000+";
  return amount;
}
