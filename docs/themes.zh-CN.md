# 平台主题 SDK（Theme SDK）

[English](themes.md) | **简体中文**

**主题清单格式**：`format: 1` · **能力标识**：`themes.v1`（契约 `1.16.0+`） · **相关文档**：[模块 SDK](module-sdk.zh-CN.md) · [文档总览](README.zh-CN.md)

主题改变平台**首页**、**模块大厅**或两者的外观。任何人都可以制作主题：主题是一个数据文件夹（清单 `theme.json` 和它用到的文件），不含代码，安装主题不会在服务端运行任何东西。平台为每个页面提供几种布局；主题选一种，填上自己的文字、配色、字体和图片，还可以附一份供官方 Web 客户端使用的样式表。

大厅主题也可把配色和外框延伸到资料、主持授权等平台工作区页面。模块卡片和续桌卡仍使用所属[模块声明的外观](module-sdk.zh-CN.md#3-模块大厅卡片外观card)。主题清单格式 `1` 与模块 SDK 版本独立；主题不能添加业务操作或授予权限。

完整示例见 [`examples/themes/coc7-clue-board`](../examples/themes/coc7-clue-board/README.zh-CN.md)：CoC7 风格的首页，加上线索板大厅，模块卡片以不同角度钉在板上，由红线相连。

## 安装主题

内置 `agencyos`（默认「AgencyOS风格」，平台首页和分栏卡片大厅）、`standard`（经典档案袋大厅）、`simple`（平台首页和网格大厅）和 `triangle-agency`（只替换为三角机构官网）。可在服务端 `.env` 安装其他主题。

```
AGENCY_THEMES=./examples/themes/coc7-clue-board
AGENCY_DEFAULT_THEME=coc7-clue-board
```

- `AGENCY_THEMES`：主题文件夹，逗号分隔，相对平台根目录（也可以是绝对路径）。也可以写成文件夹里的 `theme.json`。
- `AGENCY_DEFAULT_THEME`：用户自己选择之前，浏览器显示的主题。不设置，或者写的主题没有安装时，为 `agencyos`。

服务端在启动时读取主题。读不了的主题（没有 `theme.json`、JSON 无效、清单不符合 schema、文件夹里缺少它用到的文件、文件超过大小限制、id 已被占用）会被拒绝，原因写在服务端日志里，其他主题照常加载。修改主题后需重启服务端。

主题清单不运行服务端代码，但样式表可改变页面并加载外部资源，只安装你信任的主题。目录中符合格式要求的文件可公开读取，不论清单是否引用；不要放凭据、私密手册或 GM 笔记。

## 用户怎样选主题

官方 Web 客户端在主题首页的顶栏、三角机构主题首页的页脚和模块大厅的标题区都有 **主题** 按钮。选择保存在浏览器里（不在账号里），按页面分别保存：选一个只改大厅的主题，首页保持原样。每个页面依次显示：用户选的主题、部署者设置的默认主题、`agencyos`；选过的主题已被卸载时同样依次回退。

## 文件夹

```
my-theme/
  theme.json      清单（必需）
  theme.css       样式表（可选）
  seal.svg        图片、字体：主题用到的其他文件
```

所有文件直接放在文件夹里（不能有子文件夹）。文件名以字母或数字开头，只用字母、数字、`.`、`_`、`-`，扩展名之前最多 80 个字符，扩展名为 `.css`、`.svg`、`.png`、`.jpg`、`.jpeg`、`.webp`、`.avif`、`.gif`、`.woff`、`.woff2` 之一。其他文件不会被提供。`theme.json` 最大 256 KB，其他每个文件最大 4 MB。

## theme.json

用 `"$schema"` 指向 [`contracts/theme-v1.schema.json`](../contracts/theme-v1.schema.json)（相对于 `theme.json` 的路径或网址）。编辑器可据此校验，服务端忽略该字段。下例假定清单位于 `examples/themes/my-theme/`。

```json
{
  "$schema": "../../../contracts/theme-v1.schema.json",
  "format": 1,
  "id": "my-theme",
  "name": "我的主题",
  "version": "1.0.0",
  "description": "一两句话，显示在主题选择里。",
  "author": "你的名字",
  "stylesheet": "theme.css",
  "home": { "layout": "sections", "sections": [{ "type": "hero", "title": "欢迎" }] },
  "hall": { "layout": "board" }
}
```

| 字段 | |
| --- | --- |
| `format` | 必需，`1`。服务端拒绝它不认识的格式。 |
| `id` | 必需。小写字母、数字和 `-`，以字母开头，2–40 个字符。在服务端上唯一；`agencyos`、`standard`、`simple` 和 `triangle-agency` 已被占用。 |
| `name` | 必需。最多 24 个字符，显示在主题选择里。 |
| `version` | 必需。`主.次.修订`，可带 `-预发布` 后缀。改了文件就提高版本号：文件网址带着版本号，浏览器才会取新文件。 |
| `description` | 最多 240 个字符；`\n` 换行。 |
| `author` | 最多 60 个字符。 |
| `stylesheet` | 文件夹里的一个 `.css` 文件，显示这个主题时由官方 Web 客户端应用。 |
| `home` | 首页的外观。 |
| `hall` | 模块大厅的外观。 |

主题至少要有 `home` 或 `hall` 之一。文字字段会去掉首尾空白，不能为空，不能含控制字符；只有标明可以换行的字段能用 `\n` 换行。不认识的字段会被拒绝，拼错的字段在服务端启动时就会暴露，而不是被悄悄忽略。

### 配色、字体和背景

`home`（`sections` 布局）和每种 `hall` 都接受同样的外观字段：

| 字段 | |
| --- | --- |
| `palette` | `#RRGGBB` 颜色：`background`（最底层）、`surface`（上面的纸张或面板）、`ink` 和 `muted`（文字）、`accent`（强调和主要按钮）、`line`（边框和分隔线）。每项都可选，缺的用布局自己的颜色。 |
| `darkPalette` | 夜间模式的颜色，键与 `palette` 相同，覆盖在 `palette` 之上：只写变化的颜色。 |
| `typography` | `heading` 和 `body`，各为 `sans`、`serif`、`mono`、`typewriter`、`oldstyle`（旧式书籍字体）之一。客户端换成自己有的字体。 |
| `background` | 文件夹里的一张图片，平铺在整个页面背后。 |

### 首页布局

- `{"layout":"platform"}` 显示平台首页，`{"layout":"agency"}` 显示三角机构官网。分公司官网由本公司总经理编辑，与个人主题分开保存。
- `{"layout": "sections", ...}`：由上到下的若干区块，夹在平台的顶栏（品牌、关于平台、登录或模块大厅、主题选择）和页脚（署名与法律声明，主题不能去掉）之间。除外观字段外，还接受 `brand`（最多 30 个字符，显示在平台名称旁）和 `sections`（1–12 个）：

| 区块 | 字段 |
| --- | --- |
| `hero` | `title`（必需，最多 80，可换行）、`kicker`（40）、`subtitle`（160）、`body`（600）、`image`（文件）、`actions`（最多 3 个） |
| `features` | `items`（1–9 项，每项 `title` 最多 40、`text` 最多 300，可选 `icon` 文件）、`title`（80）、`intro`（400） |
| `quote` | `text`（必需，400）、`source`（80） |
| `text` | `paragraphs`（1–8 段，每段最多 1000）、`title`（80） |
| `callout` | `title`（必需，80）、`actions`（必需，1–3 个）、`text`（400） |

按钮写作 `{"label": "…", "to": "…", "style": "primary" | "secondary"}`，`label` 最多 20 个字符。`to` 是平台的页面，不能是网址：`start`（注册；已登录时进入模块大厅）、`login` 和 `gm-login`（登录页；已登录时隐藏）、`hall`（模块大厅）、`about`（关于平台）。

### 模块大厅布局

每种大厅布局都接受外观字段和三处文字：`title`（最多 30，默认“模块大厅”）、`kicker`（标题上方的一行，60）、`intro`（标题下方的一段，240，可换行）。

大厅主题同时装扮工作区的**外框**，也就是大厅四周的侧边栏和顶栏，大厅不会被套在另一种风格的外框里。外框在工作区的每个页面（大厅、个人资料、主持授权）都保持这个样子，用户换成没有外框配置的大厅主题时恢复原样。外框的外观写在 `shell` 里，字段与其他地方相同：`palette`（`background` 是侧边栏和顶栏，`surface` 是上面的开关和高亮的行，`ink`、`muted`、`accent`、`line` 与别处相同）、`darkPalette`、`typography`（`heading` 用于平台名称和顶栏标题，`body` 用于其余文字）和 `background`。不写 `shell` 时，外框以大厅的 `palette.surface` 为背景，并沿用大厅的 `ink`、`muted`、`accent`、`line` 和字体。深色外框请配浅色的 `ink`：深色背景上，平台标志会放在这个颜色的底板上。

工作区的**其他页面**（个人资料、主持授权，以及从中打开的对话框）也跟着大厅主题：页面内容放在一张大厅纸张颜色（`palette.surface`，卡片比纸张略浅）的纸上，四周是大厅的墙面（`palette.background` 和 `background`），文字、强调、线条和字体用大厅的 `ink`、`muted`、`accent`、`line` 和 `typography`，夜间用 `darkPalette`。提示颜色（警告、错误）跟着纸张：浅色纸用浅色系，深色纸用深色系。

- `{"layout": "grid"}`：模块卡片排成简单的网格。
- `{"layout": "dossier"}`：桌上夹着的纸张，每个模块放在带标签和口袋的文件夹里。另外接受 `steps`（最多 6 个词，每个最多 12 个字符，按顺序显示在标题下）和 `folder`（文件夹的颜色）。
- `{"layout": "board"}`：钉板。每张卡片以自己的角度钉在板上，图钉之间连着线，主题的便条钉在卡片之间。另外接受：

| 字段 | |
| --- | --- |
| `surface` | `cork`（软木，默认）或 `felt`（绒布）。 |
| `pins` | 1–6 个图钉颜色，轮流使用。 |
| `string` | 线的颜色。 |
| `tilt` | 卡片钉歪的最大角度，0–8 度（默认 3）。各张卡片按固定的规律得到不同角度，有的是正的；`0` 让每张卡片都钉正。窄屏上减半。 |
| `notes` | 最多 8 张便条，每张最多 80 个字符（可换行），钉在卡片之间。它们只是装饰，读屏软件会跳过。 |

`palette.background` 是大厅和工作区其他页面四周的墙面；`surface`、`ink`、`muted`、`accent`、`line` 用于大厅自己的标题区和其他页面的纸张，不会用到模块卡片上。

## 样式表

页面显示这个主题时，官方 Web 客户端加载 `stylesheet`，用户换成别的主题时移除。其他客户端不使用样式表，所以主题不靠样式表也应当好看：文字、配色、字体写在 `theme.json` 里，样式表只做最后的修饰。

- 每条规则都限定在平台用主题 id 标记的元素下：首页是 `.theme-home[data-theme="my-theme"]`，大厅是 `.module-directory[data-theme="my-theme"]`，工作区外框和其他页面是 `.platform-app[data-theme="my-theme"]`（选用你的大厅主题时，样式表在工作区的每个页面都保持加载；其他页面的纸张是 `.platform-page[data-page-theme]`）。夜间模式下首页带 `data-scheme="dark"`；工作区里用平台的 `.platform-app[data-platform-theme="dark"]`。
- 不要给 `.module-card` 或其中的任何东西写样式：卡片属于各自的模块。
- `url()` 相对样式表本身，`url("rule.svg")` 就是你文件夹里的 `rule.svg`。
- 配色可以用 `--theme-background`、`--theme-surface`、`--theme-ink`、`--theme-muted`、`--theme-accent`、`--theme-line`（只有主题给了的颜色），字体用 `--theme-font-heading`、`--theme-font-body`，背景图用 `--theme-background-image`。

可以依赖的类名：

| 页面 | 类名 |
| --- | --- |
| 首页（`sections`） | `theme-home`、`theme-home-bar`、`theme-home-brand`、`theme-home-nav`、`theme-home-main`、`theme-home-footer`；`theme-section` 加 `theme-hero`、`theme-features`、`theme-quote`、`theme-text`、`theme-callout`；`theme-kicker`、`theme-hero-title`、`theme-hero-subtitle`、`theme-hero-body`、`theme-hero-image`、`theme-section-title`、`theme-section-intro`、`theme-feature-list`、`theme-feature`、`theme-feature-icon`、`theme-actions`、`theme-action`（`is-primary`、`is-secondary`）、`theme-picker-trigger` |
| 大厅（所有布局） | `module-directory`、`module-directory-head`、`hall-kicker`、`hall-intro`、`module-directory-version` |
| 大厅（`board`） | `hall-board`、`hall-board-head`、`hall-board-field`、`hall-board-strings`、`hall-pinned`（`is-card`、`is-note`）、`hall-pin` |
| 工作区页面 | `platform-page`（纸张，带 `data-page-theme` 和值为 `light` 或 `dark` 的 `data-page-tone`）、`p-head`、`p-card`、`p-card-head`、`p-btn`（`primary`、`danger`、`ghost`、`small`）、`p-field`、`p-input`、`p-select`、`p-textarea`、`p-alert`、`p-badge`、`p-data-table`、`p-empty`、`platform-modal`、`platform-modal-head` |
| 工作区外框 | `platform-sidebar`、`platform-brand`、`platform-brand-mark`、`platform-brand-text`、`platform-theme-toggle`、`platform-nav-section`、`platform-nav`（其中的链接，当前页面的带 `active`）、`platform-sidebar-footer`、`platform-topbar`、`platform-topbar-title`、`platform-topbar-right` |

其他类名可能随平台版本变化。

## 服务端提供的文件与 SDK 导出

- **公开接口**：`GET /api/v1/themes`（无需登录）列出已安装的主题，其中每个文件名都换成了网址；`GET /api/v1/themes/{id}/files/{name}` 提供文件。两者都属于公开契约（1.16.0，能力 `themes.v1`），见 [OpenAPI 文档](../contracts/openapi-v1.json)。文件按类型提供，缓存一天，并带有安全策略：单独打开的 SVG 不能运行脚本，也不能从别处加载任何东西。
- **JSON Schema 与 SDK 导出**：静态校验 schema 位于 [`contracts/theme-v1.schema.json`](../contracts/theme-v1.schema.json)（由 `npm run api:export` 从 `apps/server/src/sdk/theme.ts` 自动生成）。编写校验工具或第三方集成时，也可直接从 `@agencyos/module-sdk` 导入 `themeFormat`、`themeManifest`、`servedTheme`、`themeFileName` 及类型 `ThemeManifest` / `ServedTheme`。

### 限制与安全速查

| 约束项 | 规则 |
| --- | --- |
| 清单文件 `theme.json` | 必需，`format: 1`，最大 `256 KB`，拒绝未知字段 |
| 静态资源文件 | 每个最大 `4 MB`，必须平铺在主题根目录（禁止子目录） |
| 允许的扩展名 | `.css`、`.svg`、`.png`、`.jpg`、`.jpeg`、`.webp`、`.avif`、`.gif`、`.woff`、`.woff2` |
| 样式隔离 | 必须限定在 `[data-theme="<id>"]` 作用域内，禁止修改 `.module-card` |
| 安全策略 | 服务端不执行主题代码；独立访问 SVG 时禁用脚本与外链加载 |

## 检查主题

1. 把 `$schema` 指向 schema，按编辑器的提示修正。
2. 把文件夹加进本地服务端的 `AGENCY_THEMES`（见[开发指南](development.zh-CN.md)）并启动。被拒绝的主题会在日志里写明原因。
3. 打开 Web 客户端，用“主题”按钮选它，在白天和夜间模式、窄窗口下分别看看首页和大厅。
