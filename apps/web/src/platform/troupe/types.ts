export const CUSTOM_TROUPE_CAPABILITY = "dice-chat.custom-troupe-v1";
export const MAX_PORTRAIT_WIDGETS = 1;

/** Returns how many portrait widgets exist in a widget list. */
export function countPortraitWidgets(widgets: readonly { kind: string }[]): number {
  let count = 0;
  for (const w of widgets) {
    if (w.kind === "portrait") count += 1;
  }
  return count;
}

/** Returns true only when the module explicitly declares custom-troupe v1 support (preserving generic flow for legacy dice-chat 0.2.0). */
export function isCustomTroupeModule(
  mod: { id?: string | null; capabilities?: readonly string[] | null } | null | undefined,
): boolean {
  return (
    !!mod && mod.id === "dice-chat" && (mod.capabilities ?? []).includes(CUSTOM_TROUPE_CAPABILITY)
  );
}

export type WidgetKind =
  | "heading"
  | "divider"
  | "spacer"
  | "portrait"
  | "text"
  | "textarea"
  | "number"
  | "resource"
  | "select"
  | "checkbox"
  | "dots"
  | "list"
  | "dice"
  | "note";

export type WidgetColor = "red" | "blue" | "green" | "gold" | "purple";

export type SheetStyle = "paper" | "cards";

export type CustomWidget = {
  id: string;
  key: string;
  kind: WidgetKind;
  label: string;
  /** Width in grid columns (1..12). */
  span: number;
  /** 1-based horizontal grid coordinate (1..12). */
  x?: number;
  /** 1-based vertical grid coordinate in 16px units (1..400). */
  y?: number;
  /** Height in 16px vertical grid units (2..80). */
  h?: number;
  /** Per-widget card border override: undefined follows template sheetStyle, true/false forces on/off. */
  framed?: boolean;
  /** Legacy vertical row span (kept for backward compatibility on import). */
  rowSpan?: number;
  /** Legacy custom pixel height (migrated automatically to `h`). */
  height?: number;
  /** Image scaling mode for portrait frames. */
  imageFit?: "contain" | "cover";
  hint?: string;
  see?: "all" | "owner" | "hosts";
  edit?: "owner" | "host" | "both";
  min?: number | null;
  max?: number | null;
  defaultValue?: unknown;
  color?: WidgetColor;
  options?: string[];
  columns?: string[];
  expression?: string;
  noteText?: string;
};

export type SavedSheetTemplate = {
  id: string;
  name: string;
  description: string;
  sheetStyle?: SheetStyle;
  widgets: CustomWidget[];
  builtin?: boolean;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
};

export type TableSheetTemplate = {
  tableId: string;
  sourceTemplateId: string | null;
  name: string;
  description: string;
  sheetStyle?: SheetStyle;
  widgets: CustomWidget[];
  version?: number;
  updatedBy: string;
  updatedAt: string;
};

/**
 * Compare an incoming published table template against the one already shown for the same table.
 * Uses the server's monotonic `version` when present (falling back to `updatedAt`), preventing a
 * delayed save or read response from reverting the UI back to an older published template.
 */
export function isTemplateAtLeastAsNew(
  incoming: TableSheetTemplate | null,
  current: TableSheetTemplate | null,
): boolean {
  if (incoming === null) return current === null;
  if (current === null) return true;
  if (incoming.tableId !== current.tableId) return true;
  if (typeof incoming.version === "number" && typeof current.version === "number") {
    return incoming.version >= current.version;
  }
  const inTs = Date.parse(incoming.updatedAt);
  const curTs = Date.parse(current.updatedAt);
  if (Number.isFinite(inTs) && Number.isFinite(curTs)) {
    return inTs >= curTs;
  }
  return true;
}

/** A delayed read may supersede a save only when the server proves it is a newer revision. */
export function shouldApplyPublishedTemplate(
  incoming: TableSheetTemplate | null,
  current: TableSheetTemplate | null,
  isLatestRequest: boolean,
): boolean {
  if (isLatestRequest) return isTemplateAtLeastAsNew(incoming, current);
  return (
    incoming !== null &&
    current !== null &&
    incoming.tableId === current.tableId &&
    typeof incoming.version === "number" &&
    typeof current.version === "number" &&
    incoming.version > current.version
  );
}

export type CustomTableSheet = {
  tableId: string;
  ownerId: string;
  ownerName: string;
  characterName: string;
  values: Record<string, unknown>;
  version?: number;
  canEdit: boolean;
  isOwner: boolean;
  updatedAt: string;
};

export type OwnedBookshelfSheet = {
  tableId: string;
  tableTitle: string;
  tableStatus: "recruiting" | "active" | "settling" | "ended";
  ownerId: string;
  ownerName: string;
  characterName: string;
  portraitUrl: string | null;
  sheetStyle: SheetStyle;
  values: Record<string, unknown>;
  widgets: CustomWidget[];
  summaryStats: Array<{ label: string; value: string }>;
  version: number;
  isHost: boolean;
  updatedAt: string;
};

export type TroupeTableCounts = {
  total: number;
  active: number;
  recruiting: number;
  ended: number;
};

export type TroupeOverview = {
  joinedTables: TroupeTableCounts;
  hostedTables: TroupeTableCounts;
  ownedSheets: { total: number; withPortrait: number };
  createdTemplates: { total: number; publishedTableTemplates: number };
  diceStats: {
    totalRolls: number;
    /** Checks the module judged (criticals are counted among these); absent before dice-chat 0.5.0. */
    checks?: number;
    critSuccess: number;
    critFail: number;
    lastRollAt: string | null;
  };
  activeTables: Array<{
    id: string;
    title: string;
    status: "recruiting" | "active" | "settling" | "ended";
    role: "host" | "player";
    playerCount: number;
    defaultDie: number;
    updatedAt: string;
  }>;
  recentSheets: Array<{
    tableId: string;
    tableTitle: string;
    tableStatus: "recruiting" | "active" | "settling" | "ended";
    characterName: string;
    portraitUrl: string | null;
    updatedAt: string;
  }>;
  recentTemplates: Array<{
    id: string;
    name: string;
    sheetStyle: SheetStyle;
    widgetCount: number;
    updatedAt: string;
  }>;
};

export type PaletteEntry = {
  kind: WidgetKind;
  name: string;
  desc: string;
  defaultSpan: CustomWidget["span"];
  makeDefault: (index: number) => Omit<CustomWidget, "id">;
};

export function defaultHForKind(kind: WidgetKind): number {
  switch (kind) {
    case "divider":
      return 2;
    case "spacer":
      return 3;
    case "heading":
      return 3;
    case "checkbox":
      return 3;
    case "dice":
      return 4;
    case "text":
    case "number":
    case "select":
    case "dots":
      return 5;
    case "note":
      return 6;
    case "resource":
      return 7;
    case "textarea":
      return 9;
    case "list":
      return 11;
    case "portrait":
      return 18;
  }
}

export function minHForKind(kind: WidgetKind): number {
  switch (kind) {
    case "divider":
    case "spacer":
      return 2;
    case "heading":
    case "checkbox":
      return 2;
    case "dice":
    case "note":
      return 3;
    case "text":
    case "number":
    case "select":
    case "dots":
      return 4;
    case "textarea":
    case "portrait":
      return 5;
    case "resource":
    case "list":
      return 6;
  }
}

export const WIDGET_PALETTE: PaletteEntry[] = [
  {
    kind: "heading",
    name: "分区标题",
    desc: "像素风格区块标题条",
    defaultSpan: 12,
    makeDefault: (n) => ({
      key: `heading_${n}`,
      kind: "heading",
      label: "基础信息",
      span: 12,
      see: "all",
      edit: "owner",
    }),
  },
  {
    kind: "divider",
    name: "分割线",
    desc: "视觉分区虚线",
    defaultSpan: 12,
    makeDefault: (n) => ({
      key: `divider_${n}`,
      kind: "divider",
      label: "分割线",
      span: 12,
      see: "all",
      edit: "owner",
    }),
  },
  {
    kind: "spacer",
    name: "空白留白",
    desc: "占位留白块，可自由调宽高",
    defaultSpan: 12,
    makeDefault: (n) => ({
      key: `spacer_${n}`,
      kind: "spacer",
      label: "空白留白",
      span: 12,
      h: 3,
      see: "all",
      edit: "host",
    }),
  },
  {
    kind: "portrait",
    name: "立绘框",
    desc: "角色立绘/头像，宽高自由拖拽",
    defaultSpan: 4,
    makeDefault: (n) => ({
      key: `portrait_${n}`,
      kind: "portrait",
      label: "角色立绘",
      span: 4,
      h: 18,
      imageFit: "contain",
      defaultValue: "",
      hint: "支持上传本地图片或粘贴图片链接",
      see: "all",
      edit: "both",
    }),
  },
  {
    kind: "text",
    name: "单行文本",
    desc: "职业、称号、阵营等",
    defaultSpan: 6,
    makeDefault: (n) => ({
      key: `text_${n}`,
      kind: "text",
      label: "职业 / 称号",
      span: 6,
      hint: "",
      see: "all",
      edit: "owner",
      defaultValue: "",
    }),
  },
  {
    kind: "textarea",
    name: "多行笔记",
    desc: "背景故事、备忘、秘密",
    defaultSpan: 12,
    makeDefault: (n) => ({
      key: `notes_${n}`,
      kind: "textarea",
      label: "角色背景 / 笔记",
      span: 12,
      hint: "",
      see: "owner",
      edit: "owner",
      defaultValue: "",
    }),
  },
  {
    kind: "number",
    name: "数值属性",
    desc: "力量、敏捷、等级等",
    defaultSpan: 3,
    makeDefault: (n) => ({
      key: `stat_${n}`,
      kind: "number",
      label: "力量",
      span: 3,
      min: 0,
      max: 100,
      defaultValue: 10,
      see: "all",
      edit: "both",
    }),
  },
  {
    kind: "resource",
    name: "像素资源条",
    desc: "HP / MP / SAN 进度槽",
    defaultSpan: 6,
    makeDefault: (n) => ({
      key: `res_${n}`,
      kind: "resource",
      label: "生命值 HP",
      span: 6,
      min: 0,
      max: 99,
      color: "red",
      defaultValue: { current: 10, max: 10 },
      see: "all",
      edit: "both",
    }),
  },
  {
    kind: "dots",
    name: "点数 / 槽位",
    desc: "可点击打勾的像素格",
    defaultSpan: 6,
    makeDefault: (n) => ({
      key: `dots_${n}`,
      kind: "dots",
      label: "压力 / 法术位",
      span: 6,
      max: 5,
      defaultValue: 0,
      see: "all",
      edit: "both",
    }),
  },
  {
    kind: "select",
    name: "下拉选择",
    desc: "预设选项单选菜单",
    defaultSpan: 4,
    makeDefault: (n) => ({
      key: `choice_${n}`,
      kind: "select",
      label: "阵营 / 类别",
      span: 4,
      options: ["守序", "中立", "混乱"],
      defaultValue: "中立",
      see: "all",
      edit: "owner",
    }),
  },
  {
    kind: "checkbox",
    name: "开关勾选",
    desc: "状态标记 / 熟练项",
    defaultSpan: 3,
    makeDefault: (n) => ({
      key: `flag_${n}`,
      kind: "checkbox",
      label: "已受伤",
      span: 3,
      defaultValue: false,
      see: "all",
      edit: "both",
    }),
  },
  {
    kind: "list",
    name: "物品 / 技能表",
    desc: "自定义列可增删表格",
    defaultSpan: 12,
    makeDefault: (n) => ({
      key: `list_${n}`,
      kind: "list",
      label: "随身物品 / 技能",
      span: 12,
      columns: ["名称", "数量", "说明"],
      defaultValue: [],
      see: "all",
      edit: "both",
    }),
  },
  {
    kind: "dice",
    name: "快捷骰点按钮",
    desc: "一键掷骰并同步桌聊",
    defaultSpan: 4,
    makeDefault: (n) => ({
      key: `dice_${n}`,
      kind: "dice",
      label: "检定掷骰",
      span: 4,
      expression: "1d20",
      hint: "可用 {字段键} 引用数值，如 1d20+{stat_1}",
      see: "all",
      edit: "owner",
    }),
  },
  {
    kind: "note",
    name: "说明文本块",
    desc: "只读规则提示或说明",
    defaultSpan: 12,
    makeDefault: (n) => ({
      key: `note_${n}`,
      kind: "note",
      label: "提示",
      span: 12,
      noteText: "在此填写本桌规则说明或建卡指引。",
      see: "all",
      edit: "host",
    }),
  },
];

export function defaultValueForWidget(w: CustomWidget): unknown {
  if (w.defaultValue !== undefined) return structuredClone(w.defaultValue);
  switch (w.kind) {
    case "number":
      return w.min ?? 0;
    case "resource":
      return { current: 10, max: 10 };
    case "dots":
      return 0;
    case "checkbox":
      return false;
    case "select":
      return w.options?.[0] ?? "";
    case "list":
      return [];
    default:
      return "";
  }
}

export function previewRollExpression(
  expression: string,
  values: Record<string, unknown>,
  defaultDie = 100,
): string {
  const interpolated = (expression || `1d${defaultDie}`).replace(
    /\{([a-zA-Z0-9_\u4e00-\u9fa5-]+)\}/g,
    (_m, key: string) => {
      const val = values[key];
      if (typeof val === "number" && Number.isFinite(val)) return String(Math.trunc(val));
      if (val && typeof val === "object" && "current" in (val as Record<string, unknown>)) {
        const cur = Number((val as { current?: unknown }).current ?? 0);
        return Number.isFinite(cur) ? String(Math.trunc(cur)) : "0";
      }
      const n = Number(val);
      return Number.isFinite(n) ? String(Math.trunc(n)) : "0";
    },
  );
  const trimmed = interpolated.trim().replace(/^[/／.。]/, "");
  const checkMatch = /^(rah|rch|ra|rc|rbh|rph|rb|rp)(\d+)?(?:\s+(.*))?$/i.exec(trimmed);
  if (checkMatch) {
    const cmd = checkMatch[1].toLowerCase();
    const rest = (checkMatch[3] ?? "").trim();
    const tag = cmd.endsWith("h")
      ? "暗判定"
      : cmd.startsWith("rb")
        ? "奖判定"
        : cmd.startsWith("rp")
          ? "惩判定"
          : "判定";
    return rest ? `D${defaultDie} ${tag} ${rest}` : `D${defaultDie} ${tag}`;
  }
  return interpolated;
}

export function createWidgetFromKind(kind: WidgetKind, existing: CustomWidget[]): CustomWidget {
  const entry = WIDGET_PALETTE.find((p) => p.kind === kind) ?? WIDGET_PALETTE[2];
  let idx = existing.length + 1;
  const usedKeys = new Set(existing.map((w) => w.key));
  let base = entry.makeDefault(idx);
  while (usedKeys.has(base.key)) {
    idx++;
    base = entry.makeDefault(idx);
  }
  const id = `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  return { id, ...base };
}
