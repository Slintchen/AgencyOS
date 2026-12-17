# 维多利亚书房推门案发 — 官方沙盘事件链示例

[English](README.md) | **简体中文**

本目录提供 AgencyOS 官方的 RPG 过场级沙盘事件链示例，完整演示 `tables.tactical-events-v1`、`tables.tactical-v1` 与 `tables.pack-pawns-v1`（AgencyOS-64px 棋子）的协同用法。

## 场景结构

示例包含 4 张相连的复古庄园场景：

1. `scene-corridor`（庄园二楼 · 走廊门厅）：北墙正中 `(7, 1)` 设有一扇可交互木门（`portal`），推门进入书房。
2. `scene-study`（维多利亚书房 · 案发现场）：配备壁炉、书架、打字机书桌、皮扶手椅、留声机与 9 宫格酒红地毯；东墙 `(15, 6)` 设有通往密道的暗门。
3. `scene-study-aftermath`（维多利亚书房 · 案发之后）：与书房一致的布景，但受害者已倒地且地板留有凝固血泊。
4. `scene-escape`（书房暗门 · 石砖密道）：嫌疑人逃离后的暗门密道。

所有角色均采用平台内置 **AgencyOS-64px** 棋子配方（`pack1:agencyos-64px:...`），受害者倒地时自动切至 64px 原生倒地帧。

## 变量与双分支事件链

全局变量：

- `case_happened`（`案件已发生`，`boolean`，初始 `false`）：当沙盘回合推进至第 21 回合（`round > 20`）时，由 `evt-case-timeout` 自动置为 `true`。
- `event_played`（`事件已播放`，`boolean`，初始 `false`）：过场播完后置为 `true`，防止二次触发。

核心过场事件 `evt-enter-study`：

- 触发条件：`enter_scene`（目标 `scene-study`，当前地图有玩家推门进入时触发）。
- `lockMovement: true`：事件播放期间锁定玩家移动，演出完毕自动解锁。
- **分支 A（`案件已发生 == false` · 推门目击凶案）**：
  1. 进门停顿 `320 ms` 稳住视野。
  2. 黑衣嫌疑人以 `1x` 正常速度走到受害者身旁 `(8, 6)`（服务端自动等待格步走步动画播完）。
  3. 触发全屏渐变白闪光（`weather` `effect: "flash"`，`durationMs: 200`）。
  4. 受害者状态变更为倒地（`override: true`），地面动态生成定制深红像素血泊组件。
  5. 停顿 `550 ms`，嫌疑人以 **2 倍速（`speed: 2`）** 疾奔冲向东墙暗门 `(15, 6)`，并经 `portal` 传送消失。
  6. 将 `case_happened` 与 `event_played` 置为 `true`，解除移动锁定。
- **分支 B（`案件已发生 == true` · 推门撞见事后现场）**：
  1. 立即将玩家传送至 `scene-study-aftermath` 入口面对已倒地的受害者与血泊。
  2. 停顿 `380 ms` 后触发玩家震惊演出：角色纵坐标弹跳 + 头顶弹出鲜红 `!` 情绪气泡（`emotion` `icon: "!"`、`jump: true`）。
  3. 落地（`500 ms`）后，事件自动操控玩家以 **2 倍速** 快步奔到尸体身旁 `(8, 6)` 并面向受害者。
  4. 停顿 `650 ms` 后收起 `!` 气泡，将 `event_played` 置为 `true`，解除移动锁定。

## 在本地预览服一键创建演示桌

向启用了通用团（`dice-chat`）的本地服务运行脚本，即可生成第 19 回合（目击凶案）与第 21 回合（事后现场）两张可直接试玩的互动桌：

```bash
AGENCY_URL=http://127.0.0.1:3001 \
AGENCY_GM_EMAIL=gm@example.local \
AGENCY_GM_PASSWORD=your-local-gm-password \
AGENCY_PLAYER_EMAIL=player@example.local \
AGENCY_PLAYER_PASSWORD=your-local-player-password \
node examples/tactical-events/victorian-study-cutscene/victorian-study-cutscene.mjs
```

也可以直接导入模块导出的 `buildVictorianStudyScenes`、`buildVictorianStudyVariables`、`buildVictorianStudyEvents` 作为事件链参考数据或测试夹具。
