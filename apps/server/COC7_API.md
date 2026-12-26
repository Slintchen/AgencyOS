# 直面深渊 · CoC7 API

新增自定义骰、燃运、撤回、NPC 发言和战斗轮的完整公开接口，见 [CoC7 调查功能说明](../../docs/coc7-play.zh-CN.md)与 [OpenAPI](../../contracts/openapi-v1.json)。

前缀 `/api/v1/coc7`。共享现有 Bearer 登录凭证，成功 `{data:...}`，错误 `{error:{code,message}}`。注册不能获得 GM 或主持权限。每个剧本由它的守密人主持；平台 GM 只在自己主持的剧本是守密人，其他未结团剧本可旁观或作为调查员报名，见 [API.md 的身份与主持授权](API.md#身份与主持授权)。集合独立：`coc7Characters`、`coc7Scenarios`、`coc7Messages`、`coc7GenerationBatches`、`coc7ImportPreviews`、`coc7Npcs`。本模块不读写 TA 角色、任务与资源。

**契约 1.56.0**：[地图规则建议与分身份复盘](../../docs/client-development.zh-CN.md#studio-suggestions)。已结算的调查仅结团时的 KP 和在席玩家可见，含未绑定工作室的桌。封存后不再允许旁观；读章时 KP 也只得最终公开章及进度版本，不含 `release`。

## 人物卡

| 方法及路径 | 行为 |
| --- | --- |
| GET `/catalog` | 八项属性、64 项技能及专长初始值、366 个职业（`occ-N` 即表格职业序号 N：2–115 规则书职业，116–367 扩展职业，带出处 `book`，需 KP 同意的带 `kpConsent:true`）、建卡约定与来源；`statDescriptions` 为各属性区间评价（`bands[].max` 含上限，高于 `beyondHumanAbove` 用 `beyondHumanTemplate`） |
| GET `/characters` | 玩家本人多张卡；GM 全部卡，最多 500 张 |
| GET `/characters/:id` | 本人或 GM 读取完整卡 |
| POST `/generation-batches` | 无参数，返回 `id,sets:[{stats,total}],luck,expiresAt`，五组选一，有效七天 |
| POST `/characters` | `{batchId,choice:0..4,method:'random'|'point_buy',stats?,profile}`。随机卡忽略客户端属性，幸运始终取本人生成记录 |
| PATCH `/characters/:id` | `{version,profile}`；CAS 冲突409；玩家报名至结束局外锁定，退出／封存后解锁；GM可修改，开场预约期间所有人暂不能改 |
| POST `/sheet-preview` | `{profile,stats,cardId?}`，只读计算 `assets,weapons`；已有卡从服务端读取属性与 KP 成长 |
| PATCH `/characters/:id/resources` | 仅 GM：`{version,operationId?,scenarioId?,hp,mp,san,luck,reason}`，上限检查、调整历史与公开公告 |
| POST `/characters/:id/growth` | 当前剧本 KP：`{version,operationId,scenarioId,skillId,mode:'check'|'direct',amount?,experienceConfirmed?,reason}` |
| POST `/imports` | multipart 字段 `file`，.xlsx，最大 4 MB；返回本人一小时有效的预览、识别出的 `template` 名称、警告、`missing`（表格缺少的数值）与 `skillChecks`（技能检查）。查询参数 `allowMissing=true` 时缺值列入 `missing` 供补填；不带时缺少必填数值即 400 `COC_XLSX_VALUE`、未识别职业暂用会计师。支持的模板与读取规则见 [Excel 人物卡支持列表](../../docs/coc7-xlsx-support.md) |
| PATCH `/imports/:id` | 本人：`{values:{STR..EDU?,age?,luck?,hp?,mp?,san?,occupationId?}}`，只能补填 `missing` 所列项，`null` 清除；超出该项 `min`／`max` 或不在 `missing` 中时 400 `COC_IMPORT_FIELD`。返回应用补填值、重新检查技能后的预览 |
| POST `/imports/:id/confirm` | `{name,method:'random'|'point_buy',trustDeclaration:true,values?}`，从服务端预览确认；`values` 同上，只补填缺失项，不能替换表格已有数值。必填项未补齐时 400 `COC_IMPORT_MISSING`；同一预览重试返回同一卡。建卡后 `importAudit` 记录补填／按属性计算的数值与导入时的技能检查 |

`profile` 包含 `name,age(15..89),gender,era,residence,birthplace,occupationId,occupationTitle(职业名称，选填，至多60字),occupationSkills:[技能ID](至多8项),skills:[{id,specialty,occupation,personal,growth}],backstory,possessions`。新建卡 growth 必须为零，base 不可自行指定。职业／兴趣点分别限制于职业公式和 INT×2。克苏鲁神话不能买初始点，信用评级只用职业点。年龄改点、职业任选项与导入成长由守密人核对。

`occupationTitle` 是调查员实际的背景职业（如表格职业格的“星空智慧圣女”），`occupationId` 只决定技能点与本职技能模板。调查员返回 `occupationDisplay`：职业名称非空时为职业名称，否则为职业名；显示职业时应使用它。

职业目录新增 `template:{version,fixed,choices,free,source,note?}`。`fixed` 是自动勾选且不可取消的技能／专长，`choices` 是限定候选的名额，`free` 为额外任意技能名额。新卡由服务端补固定项并标 `profile.occupationTemplateVersion:coc7-occupations-v1`；客户端不能通过删除版本字段绕过已有卡的模板约束。旧卡、导入卡按原分配读取，旧卡可明确应用新模板或更换职业后升级，避免静默改写技能点。卡另返回 `editAccess:{enrolled,scenarioIds}`，供桌面端同样展示锁定状态。

人物返回含 `stats,method,provenance,total,initialLuck,profile,skills（计算成功率）,resources,derived（各上限／体格／伤害加值／移动力）,budget,version`。来源为 `server_random|manual|xlsx_self_declared`。同一生成记录只产生一个固定 ID 的人物卡，支持重试；未声明的技能使用基础值。

`profile` 新增：`backpack:{items:[null|{name,quantity,icon}]（恰好10格）,weapons:[null|{typeId,name,skillId?,custom?}]（恰好6格）}`，首格必须为 `unarmed`。`background:{rows:[{key,value,marked}]（八项固定顺序）,story}`；`wealth:{era:'auto'|'1920s'|'modern'|'custom',currency,description,customTiers:[{cash,assets,spending}]（六档）}`。目录另给 `weaponTypes,backgroundRows,lifestyles`。武器查表字段包括类型、技能、伤害、射程、攻击次数、装弹量、故障值与穿刺。返回卡另含计算后的 `assets,weapons`；成功率读取对应技能，伤害保留原式及代入 DB 的表达式，不自动扣血。

### 自定义武器与剧本平衡

武器槽可使用目录中的 `typeId`，也可用 `typeId:'custom'` 创建全新武器。可选 `custom` 为完整对象：`{skill,damage,range,attacks,ammo,malfunction,impale}`。前六项必须是去除首尾空白后的非空文本：`damage` 最多100字符，其余最多80字符；`impale` 必须为布尔值，未知字段拒绝。`typeId:'custom'` 必须同时提交 `custom`；使用目录 ID 时，附带 `custom` 会覆盖该槽的七项属性，不修改目录或其他角色。删除模板槽的 `custom` 即恢复目录属性。第一个槽仍必须保留 `unarmed`，总槽数仍为六个。

例如，降低左轮手枪伤害可在角色卡背包中选择现有手枪模板并启用“自定义属性”，或新建以下武器槽：

```json
{
  "typeId": "custom",
  "name": "剧本平衡版左轮手枪",
  "custom": {
    "skill": "手枪",
    "damage": "2d3+db",
    "range": "15码",
    "attacks": "1",
    "ammo": "6",
    "malfunction": "100",
    "impale": true
  }
}
```

该对象放入 `profile.backpack.weapons` 的第二至第六槽，通过原建卡／改卡请求保存；更新已有卡仍提交 `{version,profile}`，不直接修改响应中的计算结果 `weapons`。其他槽与角色资料需一并保留。以上数值仅为平台自定义示例，不是官方武器规则。

返回的计算武器含 `customized:boolean`；模板覆写保留原模板类型与来源并标记为自定义，全新武器的来源为 `platform:custom`。`skill` 按角色实际技能名称／专长匹配，`skillId` 如指定，必须属于该匹配集合；成功率、困难与极难值由服务端计算，不能在 `custom` 中填写成功率。没有已分配专长时可读取目录中对应专长的基础值；完全无法匹配时返回 `success:null`，不替玩家虚构数值。

伤害保留为文本，`damageFormula` 将大小写不敏感的 `DB`／`半DB` 代入当前人物伤害加值，因此 `2d3+db` 可正常显示。此功能不执行任意表达式，也不新增自动掷伤害或扣血。报名后的玩家局外编辑锁定、GM 改卡及招募期旧审核失效规则照常适用；自定义属性须由本团 KP 审核。

### 旧卡、成长与属性生成

旧卡读取时补空槽和背景，旧物品文字保留，最多十行映射为物品。v1.9.5 移动端表格按固定单元格读取：B53–B57 自定义武器名、D53–D57 类型、D61–D68 背景与 G61–G68 标记、H61 详述、B71–B80 物品、Y33 资产描述与自定义货币表缓存。其他模板（规则空白卡 18.11.1、CY23 Plus Final、洛版 v10 及含 `.st` 指令的未登记模板）由 `import-sheet.ts` 通用读取：属性、幸运和 HP／MP／SAN 来自已计算的 `.st` 指令；技能分项来自“技能名称／初始／成长／职业／兴趣／成功率”表头，缺少技能表时只按 `.st` 最终值导入，超出初始值的部分记为成长；身份、背景、物品和武器按标签与表头查找。未知武器类型保留在物品原文供核对。属性可为 1–999，超过 99 时预览警告、KP 审卡标红。空白或超范围的数值不拒绝整张卡，而列为 `missing`（`import-fill.ts`）；技能检查（`import-check.ts`）对照职业公式、INT×2、职业信用评级范围、本职技能与平台新建卡规则，只提示不阻止导入，结果保存在 `importAudit` 中供 KP 审卡。只读取公式缓存，不执行公式、宏或外部链接。详见[支持列表](../../docs/coc7-xlsx-support.md)。

KP 新增成长单独保存在服务端 `growth`，不写入玩家可编辑的技能分项。`check` 必须确认该技能本次尚未使用的成长机会；D100 大于当前值或大于 95 时加 D10；信用评级／克苏鲁神话禁止成长骰。`direct` 需 amount=1..99；普通技能可超过100（实现上限999），信用评级／神话最多99。普通技能首次从90以下成长至90以上自动加2D6 SAN，受99−神话限制。机会是否符合幕间阶段与使用标记由 KP 核定。

状态与成长须附原因，在指定的进行中剧本公开公告；状态未指定 scenarioId 时向该 KP 主持且使用该卡的所有进行中剧本公告。指定剧本必须由操作者主持且卡为当前参加者。客户端每次操作生成 UUID，重试复用；同编号不同内容409，重复请求不重骰、不重复加点。卡变更与待发公告原子保存，启动时补投中断公告。内部幂等与待发字段不下发。

生成批次另返回 `generationRule:coc7-core-3d6-v1`。STR/CON/DEX/APP/POW=3D6×5，SIZ/INT/EDU=(2D6+6)×5；幸运单独 3D6×5。新购点范围 15–90、五点档。未保存的旧版批次返回 `COC_BATCH_OUTDATED`，要求重生成；旧卡保留原值，`generationRule:legacy-uniform-5-90`。既有已保存批次重试仍返回同一卡。

## 剧本

| 方法及路径 | 行为 |
| --- | --- |
| GET `/scenarios` | 最近 300 项可见剧本，私密笔记只给本剧本守密人和未结团时从未参加过的平台 GM |
| POST `/scenarios` | 平台 GM，或持 CoC7“发起一张”授权的人发布，发布者成为守密人；多 GM 模式下所有已登录用户都能发布。可选 `password`（4–64 字）设为私人剧本 |
| GET `/scenarios/:id` | 按身份投影详情 |
| PATCH `/scenarios/:id` | 发布守密人修改招募中的剧本，附 version，新规则不能使已报名卡失效 |
| POST `/scenarios/:id/join` | `{characterId,password?}`，本人卡，每人一席，原子检查人数／状态；平台 GM 也可报名别人的剧本，守密人不能报名自己的剧本。私人剧本（`private: true`）需要正确的 `password`，否则 `403 COC_ROOM_PASSWORD`；修改剧本时 `password: null` 改回公开，不传则保持不变，密码从不返回 |
| POST `/scenarios/:id/leave` | 开场前本人退出 |
| POST `/scenarios/:id/reviews/:userId` | 本剧本 KP 审核 `{characterId,cardVersion,decision:'approved'|'changes_requested',note?}`；退回须写意见 |
| POST `/scenarios/:id/start` | KP 手动开场，至少一人，重查资格且全员当前版本审核通过 |
| POST `/scenarios/:id/end` | 发布守密人封存，之后只读 |

字段 `title,summary,keeperNotes,era,scheduledAt,capacity(1..30),pointBuy,pointCap,recommendation`。scheduledAt 为最长 80 字日程说明，recommendation 为属性／技能／人物建议。启用购点时 pointCap 必填 40..720；关闭存 null。购点上限只约束购点卡，随机卡不限合计，导入依玩家声明。状态 `recruiting → active → completed`。

新增 `startMode:'scheduled'|'when_full'|'unscheduled'|'legacy'`，scheduled 必填带时区 ISO `scheduledFor`。Web 时间选择器明确 UTC+8，存 ISO 时刻；scheduledAt 兼容旧版文本。人满／到时都不会自动开场。参与者返回 `currentCardVersion,review:{status:'pending'|'approved'|'changes_requested',cardVersion?,note?,reviewedAt?}`；意见仅给本人及本剧本 KP，另有 `canStart`。改卡（含背包／背景／状态）使招募期旧审核失效。进行中成长和状态不追溯撤销开场审核。开场前按已审核版本预约角色卡，阻止改卡竞态，失败释放本次预约，重启清理中断预约。

## 房间

| 方法及路径 | 行为 |
| --- | --- |
| GET `/scenarios/:id/room` | 本剧本守密人／参与者进入，玩家仅见本人卡。仅封存前允许平台 GM 只读旁观房间、聊天记录、图片和导出；封存后可有按身份返回的 `studioRecap` |
| POST `/scenarios/:id/characters/:characterId/backpack` | 调查中的物品展示／使用及 KP 交付、遗失或损坏，见下文 |
| GET `/scenarios/:id/messages?before=<消息ID>` | 最近 100 项正序，hasMore，支持向前分页 |
| POST `/scenarios/:id/messages` | `{content,presentation?:'bubble'|'narration'}`，最多6000字，仅进行中可写；玩家固定气泡，KP默认叙事横框；可附 `scene`（见下） |
| POST `/scenarios/:id/rolls` | `{characterId?,kind:'skill'|'attribute'|'sanity'|'luck',key,difficulty:'regular'|'hard'|'extreme',bonus:-2..2,purpose}` |
| POST `/scenarios/:id/images` | multipart图片，最大1MB；验证PNG/JPEG/GIF/WebP文件头；可附query `presentation`，权限同文字消息 |
| GET `/scenarios/:id/images/:messageId` | 仅本房间成员读取保护图片 |
| GET `/scenarios/:id/export` | 纯文本导出，含检定明细；最多 20000 条，图片保留引用说明 |

**场景与阵营频道**（契约 1.25.0）。守密人在调查沙盘设置中打开 `sceneChat` 后，消息、`/rolls`、`/dice`、NPC 检定的正文和 `/images` 的 query 可附 `scene` 或 `faction` 之一，省略即全桌；`/combat/start` 只接受 `scene`。`GET /scenarios/:id/messages` 可用 `channel=table`、`scene={id}` 或 `faction={名称}` 筛选。`GET /tables/:id/channels`（用剧本 ID）列出当前可用频道，阵营频道在玩家分属两个以上阵营时才开放。玩家只读到现在所在场景或所属阵营里、说出时自己也在其中的内容，翻页、图片、更新、导出和燃运都按此规则。状态、成长、背包记录自动发到该调查员所在场景。在场景内开始的战斗对其他场景且未参战的玩家返回 `null`。私聊不受影响。

本模块的所有掷骰（检定、奖励／惩罚骰、伤害、自定义骰、成长、理智恢复、属性生成）都由平台掷骰服务完成并记录，见 [API.md 的掷骰服务](API.md#掷骰服务)。奖励骰和惩罚骰是模块额外掷的十位 d10，d10 掷出 10 读作数字 0。调查进行中，参与者和本剧本守密人也可以用平台的 `POST /dice/rolls` 自由掷骰（`tableId` 为剧本 id）；可见性为 `table` 的自由骰同时出现在剧本聊天中，沿用自定义骰结构（`roll.kind` 为 `custom`，`results` 按顺序列出全部骰面，`total` 为总和），另含 `diceRollId`、`terms`（`kept` 标出计入总和的骰子）、`modifier`、`purpose`；骰子面数不一时 `sides` 为 0。自由骰与封存在同一次写入中检查剧本状态，封存后不会再写入；封存时若仍有自由骰正在写入，返回 `409 COC_END_PENDING`，重试即可。已经开始的燃运（已扣幸运、尚未写完）用同一操作编号重试即可完成，封存后也可以；封存后的新燃运返回 `409 COC_ROOM_CLOSED`。

### 调查私聊

私聊保存在独立的 `coc7Whispers` 集合，已读游标保存在 `coc7WhisperReads`。只有本剧本的两名对话者能在页面/API读取该会话；KP在调查期间不能通过私聊API旁观玩家之间的对话。公共列表、分页游标、图片路径都不会返回私聊。招募期不可用，调查结束后双方仍可读，禁止新发文字或掷骰。

| 方法及路径（同 `/scenarios/:id` 前缀） | 参数与返回 |
| --- | --- |
| GET `/whispers/peers` | 除本人外的本剧本KP与调查员，`[{userId,name,role,characterName?,unread}]` |
| GET `/whispers/:peerId/messages?before=<UUID>` | 仅本人和该对象的消息，`{items,hasMore}`；每页100条 |
| POST `/whispers/:peerId/messages` | `{content,operationId:UUID}`，私聊文字，最多6000字 |
| POST `/whispers/:peerId/rolls` | 公共百分骰参数加 `operationId:UUID`；服务端读取保存卡，玩家只用本人，KP可选本次参与卡 |
| POST `/whispers/:peerId/read` | `{messageId:UUID}`，只接受属于该会话的消息，已读位置只能前进 |

私聊结果返回 `id,userId,senderId,recipientId,author,authorRole,kind,content,roll?,createdAt,presentation:'bubble',channel:'whisper'`。请求编号复用时不重复发消息或重掷；同编号换内容或对象返回409。私聊目前只提供文字与掷骰。

**用户确认的导出权限**：调查未结束时导出不含私聊；调查结束后KP可导出全部私聊，玩家只能导出自己参与的私聊。私聊与公共记录按时间排列，逐条标明发送方与接收方，保留掷骰明细；NPC暗骰仍遵循原权限，不因私聊导出放宽。

公共消息另有服务端确定的 `authorRole,presentation`；客户端不能冒充KP角色或以玩家身份发送叙事横框。历史消息按本剧本KP身份兼容显示，系统公告与掷骰卡保留原展示。

### 背景音乐

| 方法及路径（同 `/scenarios/:id` 前缀） | 行为 |
| --- | --- |
| GET `/music` | 本剧本成员读取 `{version,tracks,currentId,playing,loop,position,startedAt,serverTime,provider,providerConfigured,sourceRevision}` |
| PATCH `/music` | 本剧本KP `{version,operationId,action:'add'|'remove'|'select'|'play'|'pause'|'loop',input?,title?,trackId?,loop?}` |
| GET `/music/tracks/:trackId/source` | 本剧本成员取得队列内歌曲的临时音源；不接受任意URL |

`tracks` 为 `{id:UUID,songId,title}`，最多30首；input只接受网易云歌曲ID或官方歌曲链接。`coc7Music` 持久保存共享状态，UUID和版本防重复／覆盖；封存后只读且对外投影 `playing:false`。音量和加入聆听属于客户端本机设置，不会改变其他成员。浏览器要求用户主动加入后才播放。

`COC7_NETEASE_API_URL` 可连接本机部署的API Enhanced。默认匿名；守密人可选择提供本人的网易云Cookie，验证登录后按账号已有权限请求标准完整音源。使用已验证账号时允许有授权的VIP音源，不再仅因付费标记拒绝；非200、空源或仅试听仍拒绝，不传解锁参数。未配置服务时明确使用网易云公开外链回退，不支持Cookie登录，也不冒充开源API。音源仅允许网易云域名并升级HTTPS。部署和实测曲目见 [音乐说明](../../docs/coc7-music.md)。

音乐账号为GM全局接口，不使用剧本前缀，且只管理当前GM本人的凭证：

| 方法及完整路径 | 行为 |
| --- | --- |
| GET `/api/v1/coc7/music/account` | `{configured,loggedIn,hasStored,account?:{nickname,vipType},checkedAt?,reason?}`，绝不回显Cookie；`hasStored` 表示是否仍有加密凭证，缺少密钥／服务配置时仍可为true |
| PUT `/api/v1/coc7/music/account` | `{cookie:string}`，非空单行Cookie值（`name=value; name=value`），最多16000字符；验证后AES-256-GCM加密存入MongoDB，失败不替换原有效凭证 |
| DELETE `/api/v1/coc7/music/account` | 删除本人的本地凭证，幂等；缺少密钥／服务配置时仍可删除，返回 `hasStored:false`；不注销原网易云其他端登录 |

必须配置固定音乐服务及 `COC7_MUSIC_COOKIE_KEY`（base64编码32个随机字节）才可保存Cookie；缺配置时不能登录，但不影响匿名音乐。Cookie只由平台服务端以POST JSON发送至固定音乐服务，绕过上游缓存，不放URL、响应、公共队列、日志或导出；玩家和其他GM不能读取。源请求使用剧本所属Keeper的账号，不能按请求者切换账号。`sourceRevision` 为不含凭证的音源代数，登录、替换、退出或失效时变化；客户端缓存键需包含它。密钥更换／丢失需重新登录。完整说明：[English](../../docs/music-cookie.md)／[中文](../../docs/music-cookie.zh-CN.md)。

背包请求 `{version,operationId:UUID,action:'show'|'use'|'add'|'remove',slot:0..9,quantity?,consumable?,item?:{name,quantity,icon},reason?,lossKind?:'lost'|'damaged'}`。仅当前参与者本人或本剧本 KP 可以展示／使用；仅本剧本 KP 可增加、移除。使用必须明确是否消耗品及数量；非消耗品只记使用，消耗品扣减，减至零清空。add 必须填写 item 与原因，只能放空格或叠加同名同外观物品；remove 必须填数量、遗失／损坏与原因，不允许数量不足或覆盖其他物品。所有动作只接受进行中的调查，新动作在封存后拒绝；同UUID重试可取回已应用结果，不重复扣除或公告。变更与待发消息同卡原子保存，重启补投。展示、使用、获得、遗失、损坏均成为公开系统消息并可导出。

报名先预约角色卡再占名额，和资料修改按卡版本互斥，失败只释放自己的预约。退出／结束释放对应场景的锁，若该卡仍参加其他未结束调查，局外锁定继续。启动时修复中断报名并为既有报名补锁。守密人修改资料会让招募期旧审核失效；玩家需要退出招募后改卡再报名，或请守密人修改。

## NPC 简卡与导入

以下接口全部仅限**本剧本的守密人**（发布者，或经授权接手的人），玩家和其他 GM 返回 403；封存前其他平台 GM 可以旁观读取 NPC 列表。NPC 不占玩家名额，也不能作为调查员卡报名。

| 方法及路径 | 行为 |
| --- | --- |
| GET `/scenarios/:id/npcs` | 本剧本 NPC 列表 |
| POST `/scenarios/:id/npcs` | 姓名必填，其余可省，创建简卡 |
| PATCH `/scenarios/:id/npcs/:npcId` | 完整简卡字段加 version，版本冲突 409；可清空未知状态项 |
| POST `/scenarios/:id/npcs/import-text` | `{text}`，最多 24000 字，返回 `{draft,warnings}`，不自动保存 |
| POST `/scenarios/:id/npcs/import-image` | multipart `file`，PNG/JPEG，4 MB，离线 OCR 后返回 draft、warnings、ocr；无引擎或失败返回 503，文本导入仍可用 |
| POST `/scenarios/:id/npcs/:npcId/rolls` | 仅调查中可用，支持暗骰／公开检定及伤害 |

NPC 字段：`name,description,notes,stats:{STR?,CON?,SIZ?,DEX?,APP?,INT?,POW?,EDU?},hp?,hpMax?,san?,mp?,armor,move,build,damageBonus,skills:[{id?,name,value}],weapons:[{id?,name,skill,value?,damage,notes}],sourceText`。属性和技能允许 0–999 以容纳非人类，HP/MP 0–9999，SAN 0–99；空缺不是零。技能／武器 id 缺省由服务端生成，更新保留原 id。

NPC rolls 参数：`{kind:'attribute'|'skill'|'weapon'|'sanity'|'damage',key,difficulty?,bonus?,purpose,audience?:'keeper'|'table'}`。key 为属性名或技能／武器 ID。默认 audience=keeper；缺失目标值不猜测，返回 400。武器命中优先 value，否则按 skill 名匹配 NPC 技能。

百分骰沿用 roll 对象，附 npcId。伤害返回 `{kind:'damage',expression,total,details:[{term,dice}],npcId,characterName,label,purpose}`。伤害表达式只支持至多六项加减，每项 1–20 枚 D2–D100 或常数；DB 必须已填写。复杂文字保留给人工处理，不截断成看似有效的伤害。

消息增加 `visibility:'keeper'|'table'`，NPC 默认 keeper。服务端在玩家读取、before 游标与 TXT 导出时排除 keeper 消息；不能通过客户端隐藏代替过滤。普通调查员消息没有 visibility 时仍为全桌。NPC 卡始终不下发给玩家，即使某一次检定公开。

Windows 离线 OCR 使用系统已安装语言模型，临时图片处理后删除；其他系统无该引擎时明确回退文本方式。不向外部 OCR 服务上传文件。建议上传已裁剪 NPC 区块、最长边不超过 2600 像素，像素总量上限 2000 万。

玩家的调查员取其报名卡，忽略请求中其他人的 characterId；守密人可选本剧本参加者。目标值读取服务器人物卡。理智／幸运只能通常难度、无奖励或惩罚骰。结果含全部十位骰、共用个位、候选组合、等级、是否达到所需难度、人物、技能／属性和目的。客户端不能指定结果。

检定不自动扣 SAN／HP／幸运，不完整自动裁决战斗、疯狂、对抗、孤注一掷，由守密人裁定后调整状态。成长仅在 KP 主动发起时结算。Web 加入剧本的桌频道（Socket.IO `table:join({tableId})`，契约 1.9.0 起，能力 `tables.push-v1`、`coc7.push-v1`），收到 `coc7:changed {tableId, topic}` 后重新读取对应的 REST 视图（`chat` 聊天、`room` 房间与人物卡、`scenario` 剧本、`whispers` 私聊、`combat` 战斗、`music` BGM、`npcs` NPC），收到 `coc7:scenarios {tableId}` 后刷新剧本列表或详情；通知不含内容，只发给有权读取的人：守密人专属的消息和 NPC 只发给能看秘密的人（本剧本守密人、从未在本剧本当过玩家的平台 GM），私聊只发给双方。Socket 断开或服务端不支持时，Web 照旧按房间 4.5 秒、剧本详情 4 秒、列表 12 秒轮询；推送可用时每分钟兜底读取一次。不连接 Socket 的客户端照旧轮询。

来源、建卡约定与原表映射见 [知识库](../../knowledge-base/coc7/README.md)。
