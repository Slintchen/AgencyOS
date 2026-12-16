// The first bundled theme is the deployment default. Keep the dossier's original id for saved picks.
import type { ThemeManifest } from "./sdk/theme.js";

export const bundledThemes: readonly ThemeManifest[] = [
  {
    format: 1,
    id: "agencyos",
    name: "AgencyOS风格",
    version: "1.0.0",
    description: "纸白与墨黑，斜切标题。卡片分栏排列，保留各模块的风格。",
    home: { layout: "platform" },
    hall: {
      layout: "grid",
      title: "模块大厅",
      palette: {
        background: "#F3F2EE",
        surface: "#F3F2EE",
        ink: "#0B0B0C",
        muted: "#494948",
        line: "#B9B8B2",
        accent: "#0D194A",
      },
      darkPalette: {
        background: "#0B0B0C",
        surface: "#0B0B0C",
        ink: "#F3F2EE",
        muted: "#C6C6C4",
        line: "#555553",
        accent: "#AABFFA",
      },
    },
  },
  {
    format: 1,
    id: "standard",
    name: "标准",
    version: "2.0.0",
    description: "经典档案袋大厅，每个模块装在一个文件夹里。",
    home: { layout: "platform" },
    hall: {
      layout: "dossier",
      title: "模块大厅",
      kicker: "AGENCYOS · 规则模块档案室",
      steps: ["选择模块", "浏览桌列表", "带卡入座", "开始跑团"],
      // The layout's own colours, given here so the workspace's other pages take them too. No
      // accent: the hall keeps its orange, and buttons on the other pages stay the platform's blue.
      palette: {
        background: "#e6eaf2",
        surface: "#ffffff",
        ink: "#13204a",
        muted: "#4a5470",
        line: "#b9c2d3",
      },
      darkPalette: {
        background: "#0a1020",
        surface: "#111827",
        ink: "#f1f5f9",
        muted: "#cbd5e1",
        line: "#334155",
      },
      // The frame in the desk's colour, with the folders' ink and blue, so the workspace reads
      // as one desk.
      shell: {
        palette: {
          background: "#e6eaf2",
          surface: "#f7f8fb",
          ink: "#13204a",
          muted: "#4a5470",
          accent: "#1d4fcf",
          line: "#c3cee4",
        },
        darkPalette: {
          background: "#0a1020",
          surface: "#172033",
          ink: "#e2e8f0",
          muted: "#94a3b8",
          accent: "#7aa2f7",
          line: "#243049",
        },
        typography: { heading: "mono" },
      },
    },
  },
  {
    format: 1,
    id: "simple",
    name: "简洁",
    version: "1.0.0",
    description: "平台首页和简洁的模块卡片网格。",
    home: { layout: "platform" },
    hall: { layout: "grid" },
  },
  {
    format: 1,
    id: "triangle-agency",
    name: "三角机构",
    version: "1.0.0",
    description: "将三角机构官网设为首页，保留当前模块大厅外观。",
    home: { layout: "agency" },
  },
];
