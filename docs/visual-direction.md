# 视觉方向与来源

## 已查阅的第一方来源

- [Haunted Table 官方主页](https://www.hauntedtable.games/) 与[官方规则书页面](https://shop.hauntedtable.games/products/digital-triangle-agency-core-rulebook-preorder)：机构员工、异常收容、职场恐怖与日常责任的语境。
- [版式设计师 Michael Shillingburg 的项目说明](https://www.shilly.co/triangleagency/index.html)：原书采用 ITC Avant Garde 与 Articulat CF，分别呼应复古企业识别与现代几何无衬线；AgencyOS 则借用办公操作系统语言。
- 官方授权素材包（Agency Document Template、图标与 “Agency Compatible” 兼容标识）及 [Ben Mansky 的原书版面](https://www.benmansky.com/triangle-agency)：红色书脊与页码、红标题配粗线、描边提示框、斜切标签、三角项目符号与斑马表格。
- 用户提供的 `参考图/`：白色档案纸，红、蓝、黄 ARC 分类，大字标题、三角符号、细线表单和可填写的结构。

## 本项目转译

界面按官方文档模板重制：机构红 `#c8102e`、墨紫 `#2e1a47`、异常蓝 `#2b52a3`、现实黄 `#f0ab00` 与浅灰 `#eaebf4`；标题使用 Poppins（SIL OFL 1.1），中文使用 HarmonyOS Sans SC。避免把隐藏剧情放在公开首页。

只使用许可允许的 “Agency Compatible” 标识与图标，不使用 Triangle Agency 主标识；平台自身以 AgencyOS 标识呈现，不冒充 Haunted Table 官方运营平台。必需声明见首页、登录页、工作区页脚与关于页。

## 代码边界

- `apps/web/src/agency/`：三角机构模块的图标、声明、空状态与样式。`styles/index.css` 按顺序引入各区域的样式文件，颜色与字体只在 `styles/tokens.css` 定义。
- 与 CoC7 共用的文件（`ui.tsx`、`Auth.tsx`、`api.ts` 等）不得引用该目录；CoC7 模块保留自己的 `coc7/coc.css`，不使用三角机构图标。
- 侧边菜单与页码由 `WorkspaceShell.tsx` 中的同一份列表生成；工作台图标与菜单保持一致。

开发日期：2026-11-05；2026-11-23 依官方素材重制。
