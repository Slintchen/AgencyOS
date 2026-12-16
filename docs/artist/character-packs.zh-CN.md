# 角色素材包 v1 · 画师交付说明

在「沙盘棋子目录 → 新建棋子」选择「添加本机包」或拖入文件。**制作包是工具箱，不是可直接导入的源包。** 解压制作包后，可直接导入 `可导入示例/` 下的两个 ZIP 之一，也可以解压示例替换图层，再压缩 `manifest.json` 与 `parts/` 或 `TV/`，不要把它们外面的文件夹一起压进去。

## 根目录 manifest.json

```json
{
  "format": "AgencyOS",
  "id": "my-character",
  "name": "我的角色",
  "author": "你的署名",
  "art": "pixel",
  "license": "仅供个人使用",
  "redistributable": false
}
```

- `format` 仅支持 `AgencyOS` 或 `RPG Maker`（注意空格）。`id` 长度为 1–48，使用小写英文字母、数字、短横线，以字母或数字开头。`name`、`author` 各 1–48 字。包名和作者会显示在分享卡上。
- `art` 默认 `pixel`（无损）。渐变手绘可填 `painted`，分享时允许有损 WebP（质量 0.9）。`redistributable` 默认 `false`。只有拥有整包分发权时才改成 `true`，同时填写 `license`（最多 500 字，注明许可、署名或出处）。分享包括全部可拆分图层，不只是画面上穿着的部件。GM 发布是向全平台登录用户提供图层，拒绝再分享不等于禁止下载。
- `agencyos-64px` 是 **AgencyOS-64px** 官方内置 ID。官方素材由 **[Doby](https://space.bilibili.com/13608679)**（素体改良画师）以 **CC0-1.0** 署名提供，含 1 套改良 Q 版素体、6 套发型（附 2 套 `_hat` 戴帽发型变体）、6 套服饰、4 件配饰及对应无损调色蒙版（`_c.png`）。打开棋子生成器默认保留手绘原色，同时可在「调整配色」中自由改色或一键恢复原色，不需要 GM 上传。GM 不能覆盖或下架官方包；个人导入的同 ID 包也不会替代官方位。发布自己的平台包时请使用不同 ID。
- 地图编辑器里的棋子也能使用官方包。地图只记录体型、部件编号和配色，不存图片，因此官方包已发布的体型文件夹和部件编号不能改名、删除或换成别的部件。新画的部件用新编号。
- 源包只能包含这份声明和 PNG 图层，不支持脚本、外链、预览图、说明文件或系统隐藏文件。ZIP 最大 8 MiB，展开后不超过 24 MiB / 512 项，每张 PNG 至多 1,000,000 字节。声明为 UTF-8，至多 16 KiB。

## AgencyOS · 64 px

```text
manifest.json
parts/标准/body_p01.png
parts/标准/hair_p01.png
parts/标准/top_p01.png
parts/标准/hat_p01.png
parts/标准/hat_p02.png
parts/标准/hat_p02_c.png
```

每层透明 PNG **192 × 320**，3 列 × 5 行。前 4 行依次正面、左、右、背；每行迈步 A、站立、迈步 B。第 5 行只画中间的倒地姿势，左右格透明；所有选中层都没画倒地时由正面生成。每格 64 × 64，脚底参考点 (32, 62)，不要自行裁边。不同体型分文件夹，体型名限 1–32 个字母、汉字、数字、下划线或短横线。每种体型必须含非空 `body`，可把头部画入素体，也可单独提供 `head`。

其他独立槽位：`face` 五官、`leg` 下装、`feet` 鞋履、`top` 上装、`hair` 发型、`rearHair` 后发、`hat` 头饰、`glasses` 眼镜、`accessory` 配饰、`cloak` 披风、`tail` 尾巴、`wing` 翅膀。同一槽位编号为 01–9999（2–4 位，不能为 0）。同编号只在同一体型和同一槽位内唯一。所有导出保留整张画布，对齐线不要画进成品。

发型（`hair`、`rearHair` 以及 RPG Maker 的 `FrontHair1/2`、`RearHair1/2`）可选附带戴帽压扁变体 `_hat.png`（及对应调色蒙版 `_hat_c.png`），例如 `hair_p01_hat.png`。角色佩戴 `hat` 头饰时，生成器优先自动切换为同名 `_hat.png`（不额外增加发型选项按钮）；若未提供 `_hat.png`，则自动裁去帽檐上方穿出的发丝，同时保留帽檐下的刘海、鬓角与发尾。

## RPG Maker 风格 · 48 px

```text
manifest.json
TV/Female/TV_Body_p01.png
TV/Female/TV_Clothing1_p01.png
TV/Female/TV_FrontHair1_p01.png
TV/Female/TV_FrontHair2_p01.png
```

声明的 `format` 改为 `RPG Maker`。每层 **144 × 192**，3 列 × 4 行，每格 48 × 48，方向和步序同上。体型目录只允许 `Female`、`Male`、`Kid`，每个使用的目录需要自己的 `Body`。拼装后按原像素居中补边，并生成倒地姿势。

同号自动拼合：`FrontHair1/2`、`RearHair1/2`、`Clothing1/2`、`Beard1/2`、`Cloak1/2`、`Tail1/2`、`Wing1/2`、`AccA/B`，允许单层；另支持 `Glasses`、`Ears`、`BeastEars`、`FacialMark`。只可打包自制或有权分发的素材；本机 Generator 目录入口不会用于分享。

## 配色和传输

无需调色时直接绘制原色。可选蒙版为同尺寸、同路径的 `_c.png`，如 `top_p01_c.png`。用不透明非白纯色标记区域，其余全透明；身体和头部对应肤色，头发对应发色，衣服、披风、裤鞋、头饰和配饰按标记面积从大到小分别对应主色和辅色。蒙版始终无损。

个人导入按浏览器、站点与账号保存在 IndexedDB，不会同步。请保留源 ZIP。只有「平台允许分享」和「作者允许整包再分发」同时成立时，才显示分享按钮。导出 `.card.png`（可查看的图片，含私有 `agPK` 块）或 `.charpack`（同一份 ZIP 数据）。包含当前体型、搭配、色值、所有图层、裁切位置和清单。通过原图或文件发送，压缩、另存或编辑图片可能导致数据丢失。接收者拖入生成器，选择同 ID 替换前请备份旧包；不会更改已保存的棋子。分享格式含 `layout.json`，不作为 GM 发布源包。普通棋子只保存合成 PNG，占用上传棋子名额。
