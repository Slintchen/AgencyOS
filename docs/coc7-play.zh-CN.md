# CoC7 调查掷骰与战斗接口

[English](coc7-play.md) | **简体中文**

契约 **1.60.0**，CoC7 模块 **1.25.0**，最低客户端契约仍为 **1.0.0**。官方和第三方使用同一 `/api/v1`。调用前检查 `/protocol` 中 `coc7.custom-dice`、`coc7.luck`、`coc7.retract`、`coc7.combat-v1`、`coc7.npc-speech`。完整请求、字段与响应以 [OpenAPI](../contracts/openapi-v1.json) 为准。

有 `coc7.dice-bridge-v1` 时，守密人可在桌内切换[外部骰娘](../examples/modules/dice-chat/DICE-BRIDGE-README.zh-CN.md)。调查进行中，独立版 Dice! 可用本人审核通过的在席调查员数值执行 `.ra 侦查` 等检定。用 `.st` 在骰娘端改值不会改动平台调查员卡。

<a id="copy-enrollment"></a>

## 用原卡或副本报名

报名默认用原卡。支持 `coc7.copy-enrollment-v1` 时，想让本桌变化与原卡分开，可选复制报名。副本归本人所有，须重新审核，退团也不会删除，本桌变化不写回原卡。系统会尝试复制头像，若失效请重新上传。结果不明时[按原请求重试](api-compatibility.zh-CN.md#1540)，不要重新报名。

<a id="studio"></a>

## 选版发起调查（可选）

有 `coc7.scenario-rules-v1` 时，[工作室规则适配](client-development.zh-CN.md#studio-rules)的 `7e` 和未填版次为独立选项。手册仅向 KP 显示选中版次的检定提示和人物数值，不影响朗读、NPC 或掷骰。

**不使用工作室也能照常招募、审核、开场、掷骰和开战。** [发布私有快照](studio.zh-CN.md#发布私有快照)只保留一个只读版本。绑定时仍用 CoC7 自己的调查桌，不会另开一张通用桌。选版不自动开场、朗读或部署地图，剧情如何推进由 KP 裁定。

1. 先确认[工作室能力](client-development.zh-CN.md#scenario-studio)、`coc7.scenario-studio-v1` 和 `studio.launch: "module"`。用 `GET /scenario-studio/releases?module=coc7` 选本人发布版；把**发布号**作为 `scenarioReleaseId`，与新 UUID `operationId` 和原招募字段一起提交 `POST /coc7/scenarios`。字段格式错误或绑定时缺操作号返回 `400 VALIDATION_ERROR`；发布版不存在、来自他人或其他模块时返回 `404 STUDIO_NOT_FOUND`。两者都不开桌、不扣授权。公开启事与工作室内容分开，不要把主持秘密粘贴进启事。
2. 若提交后断线，**保持同一表单、版本和原密码不变再提交**。原操作号只保留在打开的表单中；关窗后先核对已有调查，不要直接重开。原样重试可找回原桌，即使最后一份授权已用掉。更改内容或另开新桌须用新操作号。见[兼容与重试](api-compatibility.zh-CN.md#1520)。
3. `hasScenario: true` 表示可用同一调查 ID 读取 `GET /tables/{id}/scenario`。招募和调查期间，现任 KP（含接任者）可读本桌发布版（含主持秘密，不含 `mapEffects`），不获得作者的草稿或发布历史。开场后，在席玩家展开「本章见闻」查看当前公开正文和公开资源说明。仅旁观的 GM、退报或被清退者无权读章。未开场结束不对玩家开放。封存后，即使是 KP 也只能读到最终公开章和进度版本，不再返回 `release`。
4. 每桌的[章节进度](scenario-resources.zh-CN.md#生成只读版绑定与阅读)从版本 0 开始，与招募修订号分开。编辑招募不会换版；要改用另一版，须另开调查。已支持选版但未声明 `coc7.studio-handbook-v1` 的旧服，KP 仍用「当前章节」只读面板。资料暂不可用不影响口述或自由骰。

<a id="handbook"></a>

## 主持手册：预览、切章与发放

开场后，现任 KP 在房间展开「主持手册」。顶部显示固定版本和实桌当前章。「玩家可见」与「主持笔记」分开；**预览不推进剧情，切章也不会自动朗读、创建 NPC、发线索或换图**。

1. **先看下一幕。** 用「章节目录 · 仅预览」「上一章」「下一章」或「预览分支」翻看。「返回当前章」只退出预览。确认要让玩家看到目标章的公开部分时，点「切换到此章」→「确认切章」；回到早先章节也一样。取消不写入。若另一端已切章或响应丢失，先核对最新进度，再决定是否重选。
2. **向全桌朗读。** 在实桌当前章点「预览朗读」→「确认全桌朗读」。这会把不可改写的公开正文（公开描述、人物对白、分支选项文字）原样发成一条全桌聊天旁白，不带主持笔记、分支目标或资源说明，也不受当前场景频道限制。旁观者能看，记录可导出。纯空白或超过 6000 字符不能发送，不会截断或拆分。
3. **沿用本桌 NPC。** 展开「人物 · 姓名」，选「关联本桌 NPC」并确认，或点「创建本桌 NPC」→「确认创建并关联」。创建只预填可修改的姓名，说明留空供手填，**不复制人物原稿**。旁观 GM 也可能看到普通 NPC 档案，勿把秘密填入姓名或说明。技能、装备和 HP 在原 NPC 档案中维护；同一人物跨章沿用同一档案，不重置伤势，不影响别桌。
4. **发放线索。** 在「发放线索」选本章线索，选「指定玩家」（1–30 名在席玩家）或「全桌」，点「预览发放」核对完整名称、说明与收件人，再「确认发放」。指定玩家即使全选仍是私密发放。「已获线索」按次保留独立快照，切章后仍可查；KP 可核对全部，玩家从「本章见闻」只看本人获准的快照。全桌也只发给当时在席者；换卡、离席或后来补位不会继承旧线索。
5. **另行公开到线索板。** 发放本身不写聊天、私聊、共享板、旁观视图、调查中的记录导出或离线快照。私密项不能上板。仅对本章仍引用、已向全桌发放的线索，在支持只新增的共享板上才可点「预览上板」→「确认上板」。板卡可编辑，旁观者也能看，已看过的信息无法收回。标题须单行且最多 80 字符，正文最多 1000；不合规或板满时保留原线索，不截断。已有卡不覆盖，删掉或清空的卡不复活；超时先查看板面，不自动重发。

例如，只有甲读过的密信应在剧本中设为非公开资源，再指定甲发放。若原稿已把密信列为本章公开资源，私密发放不会隐藏那份公开说明。后来决定公开时，另行向全桌发放，再决定是否上板。

朗读、发放或关联结果不明时，先核对聊天、「已获线索」或 NPC 档案，再用「按原请求重试」；「已核对，清除待确认项」不会撤销已生效的操作。见[客户端请求、错误与重试](client-development.zh-CN.md#coc7-handbook)。

## 调查沙盘与频道

[调查沙盘](tactical-map.zh-CN.md#coc7-调查沙盘)从契约 `1.21.0` 起通过 `tables.tactical-v1` 按剧本启用，使用同一个剧本 ID。

**从主持手册换图。** 开场后且不在战斗中，现任 KP 可选实桌当前章带模板的地图，或返回本桌原来的手工图。先预览目标图和正在进行的演出。首次使用时绑定玩家位，恢复时只补齐缺失的绑定。换图须单独确认，切章不会代办。结果不明时先[重读可选地图](client-development.zh-CN.md#chapter-maps)再决定是否重试。

地图状态按桌、发布版、章节和资源分别保存。离开时旧图正在进行的演出会暂停，回来后须手动续播。即使场景同名，场景消息也按图隔开。

守密人打开[场景频道](tactical-map.zh-CN.md#场景独立聊天)后（契约 `1.25.0`），`/messages`、`/rolls`、`/dice` 和 NPC 检定的正文，以及 `/images` 的查询参数可带 `scene` 或 `faction`，`/combat/start` 只接受 `scene`，都省略即发到全桌。私聊没有这些参数。

<a id="studio-suggestions"></a>

## 规则建议与结团复盘

支持 `coc7.studio-suggestions-v1` 时，只有章节地图实际执行了[工作室关联的步骤](studio.zh-CN.md#map-effects)，才会出现建议。KP 可以忽略、改判或稍后处理，不妨碍聊天和开战。多名调查员要逐卡核对。默认对象为触发时的目击者。指定角色位可直接确定物品或状态的对象，理智检定仍须本人目击。服务端在裁定时再核对席位。没有合格对象时只提醒 KP，不改发全桌。

- **理智**：先邀请调查员。邀请本身不掷骰、不扣 SAN。请玩家进行理智检定，或关联符合条件的已有检定，再由 KP 确认实际损失。作者填写的成败说明不是骰令。
- **状态**：分别核对意识和重伤标记。棋子倒地不会改卡；裁定不改 HP，也不能绕过战斗控制。
- **物品**：核对名称、数量和收件人。满包时仍待处理，先腾出空槽。响应丢失时[按原请求重试](client-development.zh-CN.md#studio-suggestions)，不要手动补发。

**已结算的调查仅结团时的 KP 和在席玩家可见**，未绑定工作室的桌也一样。仅旁观的平台 GM 不能再打开或下载。未裁建议到此失效，不补扣、不补发。支持 `coc7.studio-recap-v1` 时，在封存房间展开「结团复盘 · 只读」，可回看已发线索和已生效的裁定。KP 可核对本桌记录，玩家只看原账号和原卡均匹配的本人记录，全桌线索也一样。TXT 和 ZIP 按同一范围附复盘，不含完整工程、隐藏地图或未裁建议。同一发布版另开新桌，不继承旧桌记录。

<a id="table-music"></a>

## 桌内配乐

默认仍使用「调查背景音乐」（如有）。在[已启用桌内配乐的实例](client-development.zh-CN.md#table-music)上，开场后只有现任 KP 和在席玩家能看到**「桌内配乐」**。封存后只显示只读摘要。

- **KP**：点「展开歌单」。按[本服启用的来源](music-library.md)，输入管理员曲库编号（如 `library:10001`），或在「网易云音乐」搜索、用 ID 或链接预览单曲或公开歌单，勾选后点「添加所选」。两种来源均无需网易云 Cookie，合计最多 30 首。选曲后点「播放本桌配乐」。操作结果未确认时用「按原请求重试」。
- **所有人（包括 KP）**：「本桌播放中」不代表本机已出声。点「加入聆听」后看「本机」提示；浏览器拦截时点「点击恢复播放」。调音量和「退出聆听」只影响本机。每位听众都需要独立许可，网易云多人播放未验证。
- **账号本人**：在「个人资料」→「音乐账号」确认移除登录，会撤销本人该账号在所有桌的关联，失去开桌资格后也可操作。旧登录在这里仅可清理，不提供新账号连接入口。

## 速查表

从模块侧栏、桌内「规则与裁定」或手机人物栏打开「速查表」。查询只在本机显示，不掷骰、不发消息、不修改人物卡。

- **疯狂速查表**：按已掷出的 1D10 点数筛选，横向对照即时症状与总结症状；手机上同一点数上下排列。点「全部」恢复十行。实际发作和治疗由 KP 在「理智与疯狂」中裁定。
- **信誉速查表**：切换 1920 年代或现代，输入信用评级（CR，0–99），查看现金、其他资产和消费水平。其他年代或货币按人物卡的自定义资产表处理。

## 清晰显示

打开侧栏的 **夜间模式** 可切换为深色纸面和暖色浅字，房间、私聊、弹窗及独立调查沙盘同步切换。夜间模式默认关闭，在本浏览器单独记住，不改变大厅主题或「腐蚀纹理」开关。

在「直面深渊」左侧栏的「速查表」下方关闭 **腐蚀纹理**，只去掉霉斑、焦边和锈迹，保留羊皮纸底纹、墙面、聊天壁纸和黄铜边框。手机上先点左上角菜单。调查沙盘和弹窗也会同步切换。默认开启，可随时恢复。偏好只保存在当前浏览器，不影响同桌其他人或其他模块；浏览器禁用存储时，仍可在本次页面中切换。

## 追逐

发现 `coc7.chase-v1` 后，使用 `/api/v1/coc7/scenarios/{id}/chase`。追逐使用独立的线性路线，无需地图。**本桌所有参与者都能看到路线、入选角色姓名、建议和日志**，即使打开了场景频道也是如此。不要把隐藏身份或私密数值写入名称、节点或备注。旁观 GM 无权查看。

1. **部署**：仅本桌 KP 可用 `GET /options` 读取候选角色、版本和可记账武器（`data.options`）。用 `POST /start` 提交 `mode`、终点 `finish`（1–50）、节点 `nodes` 和 1–24 个移动单元 `units`。位置从 0 起，不超过终点；障碍 `barrier` 或险情 `hazard` 的 `at` 表示进入该位置，每个位置至多一个节点。
2. **编组**：单元有独立 UUID `id`，指定阵营 `side`（逃逸 `escape` 或追击 `pursue`）、名称 `label`、类型 `kind`（`foot`、`vehicle`、`mount`）、位置 `position`、`mov`、`dex` 和速度检定 `skill`（`con`、`drive`、`ride`、`pilot`）。`driver` 和 `passengers` 使用候选角色键 `investigator:{id}` 或 `npc:{id}`，每人只能出现一次。徒步者自己领队，乘客列表为空；载具和坐骑最多各带 12 名乘客，乘客随行，不另算移动单元。
3. **同步**：用 `GET` 读取追逐根路径，收到房间事件后重读。根路径及两项写入均返回 `data.chase`，无记录时为 `null`。每次写入带 UUID `operationId`。向 `POST /commands` 另传 `chaseId`、最新追逐 `version`、`action` 和该动作的参数。玩家只可操作标有 `mine` 的本人角色，KP 可代操作。

**辅助模式 `guided`**：默认按 DEX 从高到低行动。轮到本单元时才能移动或提出建议。领队或 KP 用 `speed` 和 `unitId` 检定速度，每个单元限一次，也可跳过。极难或大成功时 MOV 加 1，失败或大失败减 1（最低 1），其余不变。每轮行动点上限为 `max = 1 + speed - minSpeed`，其中 `minSpeed` 是场上最低速度。换轮时剩余行动点 `actions` 才恢复到上限。例如，轿车从位置 2 逃跑、卡车从 0 追赶，速度分别为 10 和 11，则每轮各有 1 点、2 点。若用自由检定燃运，由 KP 手填修正后的速度，不重复扣运。

- **移动**：领队或 KP 用 `move` 指定 `unitId` 和 `steps`，每点一格。进入位置 4 是湿滑急弯时，自动移动先停在 3；裁定后可用 `bypass: true` 越过首个节点。用 `next` 交给下一单元，末位之后换轮。
- **建议**：用 `propose` 指定 `unitId`、本人角色键 `actor` 和 `kind`（射击 `shoot`、领航 `navigate`、冲撞 `ram`、截停 `intercept`），可附目标单元 `target` 和备注 `note`。领队花 1 点，乘客每轮另有一次机会。KP 用 `resolve` 指定 `pendingId` 和 `accept` 批准或驳回。**批准不会自动扣血或耗弹。**
- **确认后果**：仅 KP 可用 `effect` 单独结算一人。重读 `/options`，传 `actor`、该角色最新的 `actorVersion` 和 `damage`。只扣弹时伤害填 0；耗弹须同时提供武器槽 `slot` 和发数 `shots`。弹匣未确定、武器卡壳或余弹不足时不能扣弹。例如后座开枪、对方受伤，分别给枪手记耗弹、给伤者记伤害，每笔使用最新追逐版本和独立操作号。
- **手调**：KP 可用 `adjust` 改位置、速度、剩余行动点或 DEX，`add`、`remove` 增删单元，`route` 改路线，`round` 直接换轮。用 `mode` 切到口述模式 `narrative` 可忽略顺序、行动点和节点限制，不改变操作权限。

**随时转战**：追上或抵达终点不自动开战。KP 可直接调用 `POST /api/v1/coc7/scenarios/{id}/combat/start` 自选参战者，无需先结束追逐、掷完速度骰或处理所有建议。开战成功后追逐状态为 `combat`，未决建议清除，已扣 HP 和弹药不再重复扣除。开战失败则刷新追逐后继续。仅想回到聊天，KP 用 `end` 清空建议并结束追逐。封存后只读。

响应丢失时以同一身份、原操作号和原正文重试，读取当前视图，不会重掷或重复扣账。`400 COC_CHASE_INPUT` 时修正输入；`403 COC_CHASE_FORBIDDEN` 或 `404 COC_CHASE_NOT_FOUND` 时不展示受限内容；遇到 `409 COC_CHASE_CONFLICT` 或 `COC_OPERATION_CONFLICT` 时先刷新并核对结果，不要换号自动重放。

## 法术与典籍

发现 `coc7.mythos-v1` 后可使用以下接口，路径相对 `/api/v1/coc7`。每次写入带 UUID `operationId`。响应丢失用原编号和原正文重试，不作为新尝试。KP 仍可全程手裁。

- **个人条目**：仅卡主可 `GET /characters/{id}/mythos`。条目是卡主已知信息，不向全桌公开。局外 `progress` 为空。卡未锁定时可向同一路径 `POST`，传 `version`、`entryId` 和 `action`（`save` 或 `remove`）。保存时另传 `entry`，包括匹配的 `id`、`kind`（法术 `spell` 或典籍 `tome`）和 `name`。自填条目待核验，已核验条目卡主不可修改或移除。
- **本桌进度**：`GET /scenarios/{id}/mythos` 返回 `cards`，KP 查看本桌，调查员只看本人。按本桌和 `entryId` 读取 `progress`，不跨桌沿用。结团后只读冻结数据，缺快照则返回空列表。以下路径均接在 `/scenarios/{id}/mythos` 后。
- **KP 机密**：仅本桌 KP 可 `GET /secrets` 或 `POST /secrets`。写入时传 `characterId`、`entryId` 及相应的真名 `trueName`、隐藏代价 `hiddenCost`、反噬 `backlash` 或暗注 `notes`。不依赖卡版本，不能填入已知条目或广播。

`POST /entries`、`POST /cast` 和 `POST /study` 均带 `characterId`、`entryId` 和当前卡 `version`。继续前核对返回的 `card` 与可选的 `result`。

1. **授予或申请**：KP 用 `action: "grant"` 和编号匹配的 `entry` 授予或核验。调查员本人可 `request` 申请施法，不扣费也不锁卡。本人或 KP 可 `cancel`，只撤销申请，不撤销已付代价。KP 不必等申请即可结算。
2. **施法**：KP 提交 `mpSpend`、`hpCost`、`powCost` 和 `sanCost`（字符串，如 `"0"` 或 `"1D6"`）。首次默认检定困难 POW，KP 可指定 `decision` 为掷骰 `roll`、成功 `success` 或失败 `failure`。掌握后免首次检定，目标对抗另行处理。
   - MP 不足时以 HP 1:1 补差，须确认透支 `confirmOverflow`，另计法术自身的 HP 代价。例如现有 3 MP、9 HP，投入 6 MP、无额外 HP 代价，结算后为 0 MP、6 HP。
   - 合计扣除后 HP 恰好归零须确认 `confirmZero`。超过余额即使确认也会被拒绝，请 KP 调整实付数额或手裁。
   - 永久消耗 POW 须确认 `confirmPow`，且至少保留 1 点 POW。
3. **施法孤注**：初次失败仍已付费。可再尝试一次，向 `/cast` 传 `push: true`、新编号和新卡版本，按剩余资源重新核对并再次付费。**孤注失败时，法术仍然生效，并有严重后果**（`passed: false`、`effective: true`、`severe: true`），但不记掌握。后果由 KP 裁定。
4. **研读典籍**：KP 核定 `stage`（初读 `initial_read` 或通读 `full_study`）、`gain` 和 `sanCost`。神话值上限为 99。例如神话从 0 增至 5，`sanMax` 从 99 降至 94。实际理智损失 `sanLoss` 和超过新上限而扣减的 `capLoss` 分开显示。法术另行授予。

**NPC 临时施法**：KP 用 `POST /npc-cast` 提交 `npcId`、NPC 的 `version`、`mpSpend`、`hpCost`、`sanCost` 和必要的透支或归零确认。资源缺失时先补齐 NPC 档案。无需事先登记法术，也不掷首次 POW。

`400 COC_MYTHOS_INPUT` 时修正输入。遇到 `403 COC_MYTHOS_FORBIDDEN` 或 `404 COC_MYTHOS_NOT_FOUND` 不展示受限内容。遇到 `409 COC_MYTHOS_CONFLICT` 或 `COC_OPERATION_CONFLICT` 先刷新获准读取的视图并核对账目，不自动再次扣费。

## 理智与成长（1.47.0）

房间侧栏的工具可跳过，不替代普通检定、资源调整或单项成长。以下路径相对 `/api/v1/coc7/scenarios/{id}`，除非另标。结团后只读本桌快照，旧桌没有记录时不取现卡补齐。

- `coc7.sanity-v1`：`GET /sanity` 查看本人状态，KP 查看本桌。群发 `POST /sanity/prompts` 不代表扣点。KP 核对损失再提交 `/sanity/settle`，私聊走 `/whispers/{peerId}/sanity/settle`，不要把私密原因填进公开备注。`/characters/{cid}/madness` 管理发作，`/characters/{cid}/reality-check` 辅助现实认知。精神状态不剥夺玩家操作权。
- `coc7.experience-v1`：`GET /experience` 查看成长来源，KP 用 `PATCH /api/v1/coc7/characters/{id}/experience-marks` 确认、补标或撤标。燃运仅撤销对应来源，不抹掉同一技能的其他有效来源。
- 批量成长明细只发到 KP 与对应调查员的私聊。即使原技能检定是公开的，成长骰也不进入公开骰账。
- KP 用 `POST /sanity/new-day` 让本桌进入新游戏日，用 `POST /intermission/growth` 结算选中的卡和技能。响应丢失时用原 `operationId` 与相同正文重试。通过 `GET /intermission` 找回未完成批次；遇到版本冲突，核对最新卡片后用新编号、`resumeOf` 和冲突卡版本复办，不重新提交成功卡。

## 标准对抗与孤注一掷

两项都是可选工具。即使有人尚未确认，仍可聊天、自由掷骰、事后关联或直接开战。以下路径相对 `/api/v1/coc7/scenarios/{id}`。每个动作使用独立的 UUID `operationId`，丢失响应时用原编号和原正文重试。

- `coc7.opposed-rolls-v1`：在房间侧栏点「标准对抗」。`GET /opposed` 刷新，`POST /opposed` 提交标题和双方 `first`、`second`。向 `POST /opposed/{opId}/commands` 发送带当前 `version` 的命令。本人掷骰，符合条件的公开检定可在确认前燃运。未揭晓的暗骰按未知处理。KP 可揭示、加赛、裁定或终止；双败不强判胜者。
- `coc7.push-roll-v1`：调查员在符合条件的失败技能或属性检定下申请孤注一掷，`POST /rolls/{messageId}/push`，`action` 为 `request`；与 KP 私聊时路径前加 `/whispers/{peerId}`。KP 可拒绝 `reject` 或批准 `approve`，说明后果及选择是否代掷 `rollNow`。未代掷时，玩家对同一原骰提交 `roll`。待批、获准或已经孤注的原骰不能燃运，子骰不能燃运或再孤注。失败后果不自动执行；背包改动会全桌公告，勿填写私聊原因。

## 事后关联对抗

玩家投力量抢枪，KP 只投一枚 D100 抵抗。可以直接口述结果、聊天或开战，无需关联。若要留下裁定，进行中的本桌 KP 在一条骰子下点「关联对抗」，选择同一频道的另一条公开骰。支持非战斗技能、属性检定和单枚无修正 D100。裸骰目标只在本地用于比较，留空不猜胜负；双方失败也不用加赛。关闭不发布。

发现 `coc7.opposed-links-v1`（契约 `1.45.0`）后，可 `POST /api/v1/coc7/scenarios/{id}/opposed-links`。传 UUID `operationId`、两份 `first` 和 `second`（各含原 `messageId` 和当前 `value`）、`outcome`（`first`、`second`、`unchanged`、`setback` 或 `custom`）及可选公开 `note`（最多 500 字符）。不要传目标值或频道。新增返回 `201`，同号同请求重试返回 `200`，均为原频道系统消息。若点数变化、正在燃运或频道扩大了受众，刷新并核对，不自动换号重试。发布只记录当时点数和裁定，不重投、不锁原骰、不改资源、不自动开战。

## 调查生命周期

以下路径相对于 `/api/v1/coc7`，从契约 `1.44.0` 起按模块能力分别启用。

- **报名与退改**（`coc7.enrollment-v1`）：招募期收到退回意见后，玩家 `POST /scenarios/{id}/resubmit`，提交剧本 `version`、在席卡 `characterId`、`cardVersion` 和修改后的完整 `profile`。成功后席位不变，改用本人名下的新副本，须重新审核。副本继承成长和资源，不复制立绘；本桌后续成长写入副本，不覆盖原卡或改动其他桌。
- **释放席位**：本桌 KP 在招募期 `POST /scenarios/{id}/dismiss`，提交 `{version,userId,characterId}`；本人 `POST /scenarios/{id}/leave` 建议传 `{version,characterId}`，旧端仍可不传正文。两者均不删卡。版本冲突时刷新名单并重新确认，不要自动重试新版本。
- **结团**（`coc7.snapshots-v1`）：`GET /scenarios/{id}/room` 中，已结团剧本的 `scenario.snapshotStatus=frozen` 表示 `characters` 是封存卡面，按房间权限返回，普通玩家只见本人卡。`unavailable` 表示没有历史快照，卡列表为空；字段缺失时也不能把现卡当历史。
- **离线记录**（`coc7.archive-v1`）：`GET /scenarios/{id}/archive` 返回 ZIP。解压后打开 `index.html`，图片在 `images/`，缺件见 `missing.txt`。频道沿用查看权限，调查中不导私聊，结团后 KP 可导出全部私聊，玩家只导出本人对话。轻量文本仍用 `/export`。
- **查找历史**（`coc7.history-v1`）：`GET /characters/page` 和 `GET /scenarios/page` 返回 `{items,nextCursor}`（位于 `data`），按创建时间、ID 倒序。`limit` 默认 30，最大 100；`q` 匹配姓名或标题、所有者或 KP 名、完整 ID。保留筛选条件，将 `nextCursor` 原样作为 `cursor` 传入，直到返回 `null`。两者都支持 `scope=all|mine`；报名选卡另传 `scenarioId`，平台 GM 也只列本人的可用卡。剧本还支持 `scope=keeper|player` 与 `status=recruiting|active|completed`。
- **工作台**（`coc7.statistics-v1`）：`GET /statistics` 的 `characters` 为本人卡数，`hosted`、`played` 分别为已开场的主持、玩家桌数，`enrolled` 仅含招募中仍在席的玩家报名，`active` 和 `completed` 合计本人两种身份。`recent` 按创建时间与 ID 倒序展示至多六桌，含招募。仅曾报名后离席、仅有管理或旁观权限的桌不计入。

重连时，从最新一页沿 `before` 追溯到上次成功读取的消息，再合并本轮数据。保持频道条件不变，按 ID 去重；仍用 `/messages/updates` 查询已加载消息的撤回和燃运变化。

## 掷骰、发言和撤回

下表相对于 `/api/v1/coc7/scenarios/{id}`；所有接口均使用 Bearer 鉴权。调查须已开始，写操作须尚未结束。`operationId` 是客户端生成的 UUID；超时后保留原编号及原正文重试，不能换号重复投骰或扣资源。相同编号不同内容返回 409；原操作回执可能返回当前投影。

| 方法与路径 | 正文／用途 |
| --- | --- |
| POST `/dice` | `{operationId,count,sides,purpose}`；1～100 枚 D2～D1000。返回 `CocMessage`，`roll.kind=custom`，`results` 按投骰顺序排列，`total` 为总和。首次 201，重复回执 200。 |
| POST `/rolls/{messageId}/luck` | `{operationId,amount}`；1:1 扣本人调查员幸运并减少本人技能／属性／武器检定结果。返回更新后的消息。 |
| POST `/messages/{messageId}/retract` | `{operationId}`；本人可撤回自己的文字／图片，本剧本 KP 可管理公共文字／图片。返回保留原 ID、时间的“消息已撤回”占位。图片 URL 随即返回 404。 |
| POST `/messages/updates` | `{ids:[UUID...]}`，最多 500 个；只读查询已加载消息的变化，返回 `{items:[CocMessage...]}`。即使已滑入历史，也能收到撤回和燃运变更。 |
| POST `/messages` | 原接口新增可选 `npcId`，仅本剧本 KP 可使用本剧本 NPC。玩家默认使用角色姓名，账号 ID 仍保留作权限依据。 |
| POST `/images?npcId=UUID` | 原 multipart 上传接口的可选 NPC 身份，与文字权限一致。 |

私聊可将前四条路径加上 `/whispers/{peerId}` 前缀，返回 `Whisper`。私聊只有对话双方可读；KP 无法借此查看第三人的私聊。KP 仅能在自己参与的私聊中撤回双方文字。燃运公告只进入该私聊。调查结束后导出仍遵循 KP 可导出全部、玩家只导出自身对话。撤回原文及原图片不进入普通接口或导出。

燃运禁止用于理智、幸运、伤害、孤注一掷，不能制造 01 大成功，也不能改变天然大失败或火器故障。每项检定提交一次燃运，必须一次确认所需消耗。`roll.luck={operationId,amount,originalValue}` 保留原值，`growthEligible=false`；`tens/units/candidates` 是原骰证据，客户端不要用它们覆盖调整后的 `value`。不在燃运时恢复原成长标记。战斗检定必须在该调查员确认结果之前燃运。

## 战斗状态机

1. KP `GET /combat/options` 读取可选调查员／NPC、武器、缺失字段。`eligible=false` 附原因；缺失 DEX／CON／HP／上限／成功率／可执行伤害公式时不猜测。
2. KP `POST /combat/start`：`{operationId,mode,members,opening?,scene?}`。成员为 `{kind:investigator|npc,id,side,weapon,readyFirearm,attacks,armor?,defense,ammo}`；`ammo=[{slot,rounds,reserve}]`。不同 `side` 互为敌人。单一容量的新枪械默认满弹仓、零备弹，KP 应核对后开始；多规格弹匣与 NPC 体格见[枪械与战技](#枪械与战技)。弹药和故障会写回卡。每剧本至多一场活动战斗，同一人物不能同时参与多场活动战斗。
3. 成员 `GET /combat` 取得 `{combat:null|Combat}`；在某个场景内开始的战斗，对既不在场也未参战的玩家返回 `null`。`combatId` 是本场 UUID，`version` 随任何状态变化增加；只对本人和 KP 返回完整武器、应对技能等细目。
4. `POST /combat/commands`：所有命令携带 `{operationId,combatId,version,action,...}`。版本冲突返回 `COC_COMBAT_STALE`，先刷新并核对原请求回执。不要自动改版本重新执行未知结果的命令。

| action | 参数与权限 |
| --- | --- |
| `attack` | 当前角色本人或 KP；`target` 为 `investigator:UUID`／`npc:UUID`，`weapon` 槽位，`range=base|long|extreme|point_blank`，`bonus=-2..2`。单发射击先扣一发。 |
| `respond` | 防守方本人或 KP；`defense=dodge|fight_back|dive|none`，可选反击 `weapon`。支持高级战斗时，近战还可用 `maneuver` 反制。枪击只能找掩体或不应对。 |
| `confirm` | 攻防双方确认各自结果；KP 可代双方确认。双方确认后结算普通攻击，分组射击另由 KP 逐组裁定。找掩体时放弃下一次攻击。 |
| `reload` | 当前角色本人或 KP；`weapon`，从已配置备弹装填，耗用本次行动。 |
| `aid` | 当前角色本人或 KP；可急救任意阵营未死亡且 HP 未满的参战者，`target` 默认自己。每次伤势仅一次，成功且 HP>0 时恢复 1 HP。大失败和濒死稳定交 KP。 |
| `medicine` | 当前角色本人或 KP；目标同急救。以施救者的医学技能检定，结束本次行动，不占用急救次数。耗时与后果由 KP 裁定，不自动加减 HP 或改变状态。 |
| `pass` | 当前角色本人或 KP；可写 `reason`，结束本次行动。 |
| `mode` / `next` / `end` | KP；切换模式、推进（可用 `reason` 附行动记录）／继续自律、结束战斗。须先结算或接管未决攻击。 |
| `adjust` | KP；等待应对或确认时也能用。提交 `target`、战斗频道可见的非空 `reason`，`changes` 仅含要改的字段。 |
| `condition` | KP；`target,condition=normal|unconscious|dying|dead,reason`，确认重伤／昏迷等后果。 |
| `repair` | KP；`target,weapon?,reason`，确认当前或指定枪械已排除故障，写入公告。 |

支持 `coc7.combat-console-v1` 时，开战和战中都可选模式：

- `manual`（半自动）：KP 控制 NPC，系统结算。从 `auto` 接管时保留待处理攻击和骰面，NPC 的确认权交还 KP。
- `narrative`（纯口胡）：用 `GET /combat/options?mode=narrative` 允许没有可自动结算武器的角色参战。聊天和自由骰照常，只允许 KP 控制指令，不自动掷骰、扣血、行动或判胜。未决攻击转口胡前需提示：关闭战斗燃运，取消待结算伤害，不退回已有消耗，不推进行动。切回规则模式会恢复胜负检查，不会恢复该攻击。
- `adjust` 把 `hp`、仅 NPC 可改的 `hpMax`、`condition` 和 `major` 写回档案。HP 和状态分别裁定。`armor`、`dex`、`dodge`、`attacks` 仅本场有效，DEX 在下次排序时生效。调整后暂停 `auto`，保留待处理攻击，可用 `next` 继续自律。

跨阵营急救与医学需要 `coc7.combat-treatment-v1`。医学检定、急救大失败或对 0 HP 角色急救成功后，NPC 自律会暂停。KP 可在「KP 战斗控制台」中选择裁定对象、状态并填写原因，再按「继续自律」。自主行动的 NPC 仍只会为自己急救。

顺序使用 DEX 降序，已准备火器 +50；同值比较所选战斗技能，再同值用 KP 选人列表顺序。`opening` 为 `{attacker,target,awareness:aware|unaware,advantage:bonus|automatic}`；察觉与环境条件由 KP 先裁定。未察觉目标不能应对；近战可获 KP 确认的自动命中（仍保留大失败），枪击仍须检定；突袭者在第一轮正常顺序末位行动。

攻击进入 `pending.phase=response`，应对后为 `luck`。双方可对已出现的合规检定燃运再确认。调查员找掩体时，先确认掩体检定，才会出现攻击骰。近战闪避平级有利防守者，反击平级有利主动攻击者；双方失败均无伤害。连续近战应对按规则给予围攻奖励；怪物每轮攻击数由 KP 填写。火器找掩体成功给予攻击惩罚骰。伤害按成功等级、穿刺和护甲计算，写入伤害骰及 HP 公告。

### 枪械与战技

发现 `coc7.advanced-combat-v1` 后，可通过原有开战和战斗命令接口使用以下辅助。KP 仍可手裁，自律 NPC 不主动连射或使用战技。

- **部署与射程**：在 `/combat/start` 中可为已知体格的 NPC 补填 `build`，调查员使用卡上数据。槽位有 `capacities` 时，从中选择 `capacity`，在成员的 `ammo` 中填实际余弹 `rounds` 和备弹 `reserve`。未确认时只有该槽位须手裁，不默认取最大值或补满。武器有 `segments` 时，`attack` 除 `range` 外还要传从 0 开始的 `segment`。例如 `4D6/2D6/1D6` 选 `segment: 1` 就用 `2D6`。由 KP 选段，客户端不根据距离猜测。
- **战术**：`action: "aim"` 记录敌方 `target` 与 `reason`，消耗本次行动。`tactics` 中的 `aim`、`quick_reload`、`cover`、`prone`、`build`、`melee` 仅作提醒，不自动叠加修正。实际装填用 `reload`，修正冲突及射入混战时的误伤由 KP 裁定。
- **声明连射**：在 `attack` 中明确填写 `fireMode` 和 `shots`（1～100，不超过余弹）。快速连射 `rapid` 默认每组 1 发，短点射 `burst` 默认 3 发，全自动 `full_auto` 默认 `max(3, floor(skill / 10))` 发。可用 `groupSize` 改组大小，总计最多 20 组。只有显式传 `progressive: true` 才依次追加 0、1、2 枚惩罚骰，后续各组封顶 2 枚。KP 核对武器能否使用该模式，不能单凭 `rate` 判定。标有 `volleyOnly` 的槽位不能按单发结算。
- **逐组结算**：出现 `pending.attackRoll` 后，KP 可直接提交 `action: "volley"`。请先留出燃运时间，玩家的确认不会结算该组。填写本组实射 `fired`、命中 `hits`、其中穿刺 `impales`（默认 0），不要填累计数。须满足 `0 ≤ 穿刺 ≤ 命中 ≤ 实射 ≤ 本组计划`。每发命中分别计算护甲，只扣实射弹药。未射满本组计划、`stop: true`、`jam: true` 或骰出故障都会停止后续各组。例如计划 6 发，每组 3 发，首组实射 3 发、第二组只射 1 发，共扣 4 发。继续前读取返回的 `pending.groupIndex`（从 0 开始）和累计实射 `pending.fired`。
- **近战战技**：`action: "maneuver"` 传近战槽位、`target` 和 `intent`：击倒 `knockdown`、擒抱 `restrain`、缴械 `disarm`、制造破绽 `advantage` 或自定 `custom`（须填 `reason`）。防守方可用 `respond` 加 `defense: "maneuver"` 反制。用对方体格减去战技使用者体格，差值非正不加罚，差 1 或 2 加相应枚数的惩罚骰。差值达 3 或任一方体格未知时返回 `409 COC_MANEUVER_BUILD`，改由 KP 手裁。战技胜出不附加普通武器伤害，不移除装备或转移所有权，后果由 KP 叙述。

### NPC 自律与台词（1.19.0）

`tables.features.autoCombat` 控制能否选择自律，关闭后仍可手操。下列行为是 **CoC7 模块的自动化策略**，不是原书新增规则，也不是其他模块的默认规则。平台只限制单次推进步数并提供台词辅助。

- NPC 按出场名单中的阵营顺序轮换选择可行动的敌对阵营，再在该阵营内优先选择当前 HP 较低者。同阵营、倒地或已失去行动能力的角色不作为目标；突袭优先遵守 KP 指定的目标。
- 有调查员参战时，最后一名调查员失去行动能力会结束自律战斗，不再让其他两方继续空转。纯 NPC 对战和手操不按此条件结束。已有待处理的应对或确认须先完成。单请求最多推进 40 步，达到上限由 KP 继续。
- 开启 `coc7.npc-combat-lines-v1` 时，KP 可在 **NPC 档案 → 查看／编辑 → NPC 自律台词** 填写五句台词，也可先选择 `GET /modules` 的 `npcLinePresets`。`POST /npcs`、`PATCH /npcs/{npcId}` 的 `combatLines` 可选；更新时省略整个对象保留原值，提交对象则整体替换。每句最多 200 字符，省略单项使用第一套预设，空串静音。开战时读取快照，修改从下一场生效。
- `opening` 开场，`halfHp` 首次从半血以上降至一半或更低，`down` 首次失去行动能力，均每场至多一次；直接倒地只发 `down`。`heal`、`attack` 在尝试治疗、发起攻击时触发。触发的单句以对应 NPC 的文本气泡发到战斗所在的频道（未指定场景时为全桌），玩家的战斗视图不含台词配置。

## 规则和自动化边界

依据用户提供的 **COC.CORE.121**（见[来源](../knowledge-base/coc7/README.md)），复核官方 [Combat](https://cthulhuwiki.chaosium.com/rules/combat.html) 与 [Game System](https://cthulhuwiki.chaosium.com/rules/game-system.html)。察觉与突袭、精确距离、环境加减骰、怪物特殊能力、重伤体质检定及死亡／濒死救治仍由 KP 裁定。弓弩、投掷、范围效果及其他 `manualOnly` 槽位交由手裁，不限制其他槽位或自由掷骰。

伤害语法限定 `NdM`、整数、`DB`、`半DB` 及加减法，最多六项，每项最多 20D100；不允许函数、脚本、括号或其他表达式。例如 `2D3+DB`、`1D6+2`。NPC 原有自由描述可保留，但进入自动战斗前必须可解析。

## 客户端更新与错误

CoC 使用 HTTP 轮询。重连后重新取房间、最新消息、战斗；对已加载 ID 分批查询 `/messages/updates`，按 `updatedAt` 合并，避免旧页覆盖燃运／撤回。`GET /combat` 没有活动历史时为 null；战斗结果更新可能先改变版本，再更新聊天投影，下一轮轮询补齐。不要将私聊或调查消息写入离线快照。

常见业务错误为 403 `COC_KEEPER`／`COC_COMBAT_CONTROL`／`COC_LUCK_OWNER`、409 `COC_OPERATION_CONFLICT`／`COC_COMBAT_STALE`／`COC_COMBAT_RULE`／`COC_LUCK_RULE`／`COC_LUCK_BALANCE`／`COC_LUCK_USED`／`COC_LUCK_CLOSED`／`COC_LUCK_PENDING`。统一错误包 `{error:{code,message,details?}}`，其余状态与完整清单见公开契约。请求格式非法为 400。

`npm run verify:csharp-client` 在隔离 MongoDB 中直接使用 C# HTTP 调用验证两套系统、聊天、建卡、报名、任务结束，以及自定义骰、重复回执、NPC 发言、公共／私人撤回、燃运扣点与战斗应对／确认。服务端另测权限、图片撤回、伤害语法、重启恢复与私聊隔离。原生客户端 0.4.0 已接入公共／私聊自定义骰、燃运、撤回、NPC 发言，以及部署（阵营、武器、已准备火器、护甲、NPC 攻击数与应对、弹药、突袭）、攻击／应对／确认、装填、急救、结束行动和 KP 模式／推进／状态／排障／结束控制。两种客户端使用相同公开接口；能力不足的旧服务器不显示相应入口。战斗指令保留显示时的版本，冲突交恢复中心核对，不自动改版本重投。
