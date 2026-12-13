# 视觉方向与来源

## 已查阅的第一方来源

- [Haunted Table 官方主页](https://www.hauntedtable.games/) 与[官方规则书页面](https://shop.hauntedtable.games/products/digital-triangle-agency-core-rulebook-preorder)：机构员工、异常收容、职场恐怖与日常责任的语境。
- [版式设计师 Michael Shillingburg 的项目说明](https://www.shilly.co/triangleagency/index.html)：原书采用 ITC Avant Garde 与 Articulat CF，分别呼应复古企业识别与现代几何无衬线；AgencyOS 则借用办公操作系统语言。
- 官方授权素材包（Agency Document Template、图标与 “Agency Compatible” 兼容标识）及 [Ben Mansky 的原书版面](https://www.benmansky.com/triangle-agency)：红色书脊与页码、红标题配粗线、描边提示框、斜切标签、三角项目符号与斑马表格。
- 用户提供的未随仓库分发的参考图：白色档案纸，红、蓝、黄 ARC 分类，大字标题、三角符号、细线表单和可填写的结构。

## 本项目转译

界面按官方文档模板重制：机构红 `#c8102e`、墨紫 `#2e1a47`、异常蓝 `#2b52a3`、现实黄 `#f0ab00` 与浅灰 `#eaebf4`；标题使用 Poppins（SIL OFL 1.1），中文使用 HarmonyOS Sans SC。避免把隐藏剧情放在公开首页。

只使用许可允许的 “Agency Compatible” 标识与图标，不使用 Triangle Agency 主标识；平台自身以 AgencyOS 标识呈现（美术设计：亚楠观光团团长；“▲GENCY”字样为保留三角机构风格的借形设计，2026-11-25 经项目负责人确认可用），不冒充 Haunted Table 官方运营平台。必需声明见首页、登录页、工作区页脚与关于页。

## CoC7 模块（直面深渊）

主题是被燃烧过、又在潮气里放坏的羊皮纸：暗湿的墙前铺着霉变、生锈、析盐并残留烧痕的古纸，侧栏是压有黄铜装饰框、爬上霉斑的皮面封皮。依 2026-11-25 的美术参考图复刻。

| 方向 | 落点 |
| --- | --- |
| 维多利亚哥特 | 首字下沉、双线框、火漆私信、皮面封皮 |
| 装饰艺术 | 阶梯角边框、日芒分隔线、属性框 |
| 古籍与档案 | 羊皮纸、衬线字、账簿表格、夹照片的索引卡 |
| 编辑设计 | 栏线、双线标题、报纸式统计栏与两栏规则 |
| 宇宙恐怖 | 满页字迹绕开同一处空白，空白跟着人走；不画它本身（暂定，待美术定稿） |
| 叙事内设计 | 剪报式招募启事、便签式发言、盖章的检定结果 |

- 主图与标志是可替换的模块：页面只使用 `coc7/art/` 导出的 `HeroArt` 与 `AbyssMark`，更换美术只改该目录与 `styles/hero-art.css`。
- 五个主色：古纸白 `#e8dfc5`、墨褐 `#302b24`、苔藓绿 `#68704a`、暗血红 `#8b302c`、古铜金 `#a18b57`；纸上文字使用它们的加深色以保证可读。颜色、字体与纸张只在 `coc7/styles/tokens.css` 定义。
- 字体：Noto Serif SC、IM Fell English（不含老式数字）、Special Elite。
- 纸边、面板与霉斑裁自美术参考图，其余为原创，来源与脚本见 `scripts/coc7-art/`；聊天背景 `investigation-wall.jpg` 为用户提供。骰点数字不沿用参考图中的老式数字，以免误读。
- Miskatonic Repository 的素材包只授权用于提交到该项目的作品，Chaosium 同人政策又不允许沿用其版式、字体与标识，因此不使用这些素材，也不模仿其模板。页脚注明商标归属及非官方产品。

## 代码边界

- `apps/web/src/agency/`：三角机构模块的图标、声明、空状态与样式。`styles/index.css` 按顺序引入各区域的样式文件，颜色与字体只在 `styles/tokens.css` 定义。
- 与 CoC7 共用的文件（`ui.tsx`、`Auth.tsx`、`api.ts` 等）不得引用该目录；CoC7 模块使用自己的 `coc7/styles/`，不使用三角机构图标。
- 侧边菜单与页码由 `WorkspaceShell.tsx` 中的同一份列表生成；工作台图标与菜单保持一致。

开发日期：2026-11-05；2026-11-23 依官方素材重制；2026-11-24 重制 CoC7 模块，2026-11-25 依美术参考图调整。
