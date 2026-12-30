# 软件许可、美术许可与第三方材料

Copyright (c) 2026 triangle-agency-platform contributors.

## 程序代码

本项目贡献者创作的程序代码采用 GNU Affero General Public License 第三版或（由使用者选择）后续版本，即 **AGPL-3.0-or-later**，并附加下述条款。完整条款见根目录 [LICENSE](LICENSE)。程序按现状提供，不作担保。

简而言之：任何人都可以使用、修改、分发，也可以用它盈利；分发修改版，或通过网络让他人使用修改版，都必须向这些使用者提供对应的完整源码。2026-11-25 之前发布的版本采用 GPL-3.0-or-later，已经取得的授权不受影响。

该声明适用于 `apps/`、`scripts/` 中本项目原创的程序代码，以及本项目原创的界面样式；不重新授权其中引用、随附或读取的第三方内容。依赖库仍保留各自的版权与许可。

`examples/` 中的示例客户端采用 **MIT License**，见 [examples/LICENSE](examples/LICENSE)，不适用 AGPL 及其附加条款。仅通过公开 API 通信的独立客户端不因此受 AGPL 约束。

`examples/modules/` 中的示例规则模块同样采用 MIT。`packages/module-sdk/` 中把包名 `@agencyos/module-sdk` 转到服务端 SDK 的几个文件采用 MIT，见其 [LICENSE](packages/module-sdk/LICENSE)；它们转到的 `apps/server/src/sdk/` 仍是服务端代码，按上文授权，直到 SDK 单独发布（改造计划阶段 5）。

### 附加条款（AGPL 第 7 条）

全文见 [AGPL-ADDITIONAL-TERMS.txt](apps/web/public/licenses/AGPL-ADDITIONAL-TERMS.txt)，以英文为准：

1. **署名**：须保留作者署名，并在关于页等法律声明中注明来源、附上本仓库链接。
2. **来源**：不得歪曲来源；修改版须以合理、可见的方式标明与原版不同。
3. **名称与标识**：不授予以作者姓名作宣传或将 AgencyOS 名称、标识作为商标使用的权利；修改版不得自称官方版或暗示得到作者认可。

## 美术设计

平台视觉设计和下列美术由[亚楠观光团团长](https://space.bilibili.com/14678542)创作，版权归其所有，采用 [Creative Commons 署名—相同方式共享 4.0 国际（CC BY-SA 4.0）](https://creativecommons.org/licenses/by-sa/4.0/deed.zh-hans)许可，不适用上述程序许可。使用时请署名“亚楠观光团团长”、附上许可链接并说明是否作过修改；改编作品须以相同许可发布。包括：

- AgencyOS 标识：`apps/web/src/assets/`、`apps/web/public/favicon.svg`。标识借用三角机构的视觉风格，并非官方标识；CC BY-SA 不授予任何第三方商标或标识的权利。
- [调查场景像素素材集](https://github.com/Slintchen/AgencyOS/releases/tag/assets-investigation-v1.0.0)的四张原创图集位于 `apps/web/src/platform/tactical-map/art/yanan/`，详见[署名与许可说明](apps/web/src/platform/tactical-map/art/yanan/CREDITS.txt)。编辑器内其他图集沿用各自的许可。
- CoC7 界面图像：`apps/web/src/coc7/assets/`（`investigation-wall.jpg` 除外）与 `apps/web/src/coc7/art/` 中的图形，含复用于 `apps/web/public/module-cards/coc7/` 的卡面素材。逐项来源见 [scripts/coc7-art](scripts/coc7-art/README.md)；不含 Chaosium 或 Miskatonic Repository 的素材、标识与版式。

关于页中的 `yanan.png` 从调查场景素材集裁取图块并重新排列，沿用原作者署名和 CC BY-SA 4.0 许可。

## AgencyOS-64px 角色素材

[AgencyOS-64px](https://github.com/Slintchen/AgencyOS/releases/tag/assets-v1.1.0) 的作者与素材权利人为 [Doby](https://space.bilibili.com/13608679)，采用 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。关于页中的 `doby.png` 选取了这套素材组合出的六个角色的站立帧。

## 第三方材料

以下材料不因上述许可而改变许可或权利归属：

- **HarmonyOS Sans 字体**：Copyright 2021 Huawei Device Co., Ltd.，适用随附的 [HarmonyOS Sans Fonts License Agreement](apps/web/public/fonts/harmonyos-sans/LICENSE.txt)。[官方原件](assets/font-sources/harmonyos-sans/)未修改，不进入默认 Web 或移动资源包；来源见 [SOURCE.md](apps/web/public/fonts/harmonyos-sans/SOURCE.md)。网站优先使用设备已安装的字体，在「关于平台」展示声明与许可链接。
- **Noto Sans SC 字体**：© 2014–2021 Adobe，保留字体名称 Source。首页与账号页使用宣传片《按下运行》标题字体的 Black 字重子集，转为 WOFF2 并命名 Agency Run SC，适用 [SIL Open Font License 1.1](apps/web/public/fonts/run-sc/OFL.txt)。
- **Poppins 字体**：Copyright 2020 The Poppins Project Authors，SIL Open Font License 1.1，见随附的 [OFL.txt](apps/web/public/fonts/poppins/OFL.txt)。默认资源采用 [Fontsource 拉丁字母 WOFF2 子集](apps/web/public/fonts/poppins/SOURCE.md)。
- **CoC7 界面字体**：Noto Serif SC（Copyright 2012 Google Inc.，SIL Open Font License 1.1，见 [OFL.txt](apps/web/public/fonts/noto-serif-sc/OFL.txt)，已裁切字重与字符并转换格式）、IM Fell English（Copyright 2010 Igino Marini，SIL Open Font License 1.1，见 [OFL.txt](apps/web/public/fonts/im-fell-english/OFL.txt)）、Special Elite（Apache License 2.0，见 [LICENSE.txt](apps/web/public/fonts/special-elite/LICENSE.txt)）。后两者仅转换为 WOFF2。
- **Triangle Agency 授权素材**：`apps/web/src/agency/assets/` 中的图标（含复用于 `apps/web/public/module-cards/ta/` 的素材）与 “Agency Compatible” 兼容标识，Copyright Haunted Table, LLC，来自三角机构官方第三方资源库，依 [Triangle Agency Third Party Publishing License](https://cdn.shopify.com/s/files/1/0581/0464/3719/files/Triangle_Agency_Third_Party_Publishing_License.pdf) 使用，不随本项目代码再授权。平台不使用 Triangle Agency 或 Haunted Table 主标识（许可要求另行授权）。必需声明：AgencyOS is an independent production by Slintchen and is not affiliated with Triangle Agency or Haunted Table, LLC. It is published under the Triangle Agency Third Party License. Triangle Agency is copyright Haunted Table, LLC.
- **《三角机构》原作、规则书与译文**：Haunted Table 及相关权利人保有原作权利；中文上游在其有权授权的范围内采用 CC BY-NC-SA 4.0，详见 [来源 LICENSE](sources/triangle-agency-zh/LICENSE) 与 [NOTICE](sources/triangle-agency-zh/NOTICE.md)。知识库、规则数据及来源材料不作为 GPL 程序代码重新授权。
- **《克苏鲁的呼唤》及 CoC7 资料**：Chaosium 及相关权利人保有原作权利；用户提供的 PDF、Excel 参考材料及从中整理的规则文本、职业与武器资料不因本项目程序许可获得额外授权。来源记录见 [CoC7 知识库](knowledge-base/coc7/README.md)。
- **其他图片、参考图与第三方资产**：适用各自原有许可或权利声明，不在上述授权范围内。

本项目为非官方同人平台，与原作出版方没有官方隶属关系。
