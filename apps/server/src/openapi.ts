import { completeContract } from "./contract.js";
import { z } from "zod";
import { sendMailSchema } from "./mail.js";
import { announcementSchema } from "./announcements.js";
import { notificationDeliveredSchema } from "./notifications.js";
import { freeRollSchema } from "./platform/dice/index.js";
import { grantSchema, grantStates } from "./platform/grants.js";
import {
  registerSchema,
  loginSchema,
  missionSchema,
  missionPatchSchema,
  characterPatchSchema,
  reportSchema,
  finalizeSchema,
  qualityIds,
  adjustRollSchema,
  rollSchema,
} from "./domain.js";
import { portraitMaxBytes } from "./coc7/portrait.js";
import { bundledModules } from "./modules.js";
import { offlineModules } from "./offline.js";
import { requestSchemasOf } from "./request-schemas.js";
import { responseSchemasFor } from "./response-schemas.js";
import {
  arr,
  bool,
  int,
  nullable,
  obj,
  ownsPath,
  ref,
  str,
  type AnyModule,
  type ModuleContract,
  type RouteContract,
  type Schema,
} from "./sdk/index.js";

const jsonSchema = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
const body = (schema: z.ZodType) => ({
  required: true,
  content: { "application/json": { schema: jsonSchema(schema) } },
});
const page = (items: Schema, extra: Record<string, Schema> = {}) =>
  obj({ items: arr(items), total: int, offset: int, limit: int, ...extra }, ["items"]);
const imageBytes = {
  description: "Authenticated image bytes; never JSON. Bearer header required.",
  content: Object.fromEntries(
    ["image/png", "image/jpeg", "image/webp", "image/gif"].map((m) => [
      m,
      { schema: { type: "string", format: "binary" } },
    ]),
  ),
};
const exported = (json?: Schema) => ({
  description:
    "Authenticated record export. CoC whispers: excluded until completion; after completion KP sees all, players only their own.",
  content: {
    "text/plain": { schema: str },
    ...(json ? { "application/json": { schema: json } } : {}),
  },
  headers: {
    "Content-Disposition": { schema: str },
    "X-Export-Truncated": { schema: str },
  },
});
const beforeCursor = {
  name: "before",
  in: "query",
  schema: { type: "string", format: "uuid" },
  description: "Oldest visible message ID; not a timestamp. Fixed page size 100.",
};
const presentation = {
  name: "presentation",
  in: "query",
  schema: { type: "string", enum: ["bubble", "narration"] },
};
const npcIdQuery = { name: "npcId", in: "query", schema: { type: "string", format: "uuid" } };
// The upload rule in completeContract replaces this body. It is declared because the published
// operation lists its request body before its operationId, unlike the other uploads.
const mediaBody = {
  required: true,
  content: {
    "multipart/form-data": {
      schema: {
        type: "object",
        required: ["file"],
        properties: { file: { type: "string", format: "binary" } },
      },
    },
  },
};
// The operations of contract v1 in their published order: the platform's and, until each module
// declares its own through its manifest, those of the two bundled modules. Every operation
// states its success response; nothing is inferred from its path.
const entries: RouteContract[] = [
  {
    path: "/coc7/scenarios/{id}/whispers/{peerId}/dice",
    method: "post",
    summary: "CoC7 private thread: custom dice, operation UUID deduplication",
    response: ref("Whisper"),
    status: ["201", "200"],
  },
  {
    path: "/coc7/scenarios/{id}/whispers/{peerId}/rolls/{messageId}/luck",
    method: "post",
    summary: "CoC7 private thread: spend Luck; only sender-owned card, private receipt",
    response: ref("Whisper"),
  },
  {
    path: "/coc7/scenarios/{id}/whispers/{peerId}/messages/{messageId}/retract",
    method: "post",
    summary: "CoC7 private thread: recall text; both parties only, no third-party KP access",
    response: ref("Whisper"),
  },
  {
    path: "/coc7/scenarios/{id}/whispers/{peerId}/messages/updates",
    method: "post",
    summary: "CoC7 private thread: read changed known IDs, restricted to this conversation",
    response: obj({ items: arr(ref("Whisper")) }, ["items"]),
  },
  {
    path: "/coc7/scenarios/{id}/dice",
    method: "post",
    summary: "CoC7：1～100 枚 D2～D1000，逐枚结果与总计，操作 UUID 幂等",
    response: ref("CocMessage"),
    status: ["201", "200"],
  },
  {
    path: "/coc7/scenarios/{id}/messages/updates",
    method: "post",
    summary: "CoC7：只读查询最多 500 条已加载消息的燃运／撤回更新，按成员权限过滤",
    response: obj({ items: arr(ref("CocMessage")) }, ["items"]),
  },
  {
    path: "/coc7/scenarios/{id}/messages/{messageId}/retract",
    method: "post",
    summary: "CoC7：本人或本剧本 KP 撤回文字／图片，保留占位，不撤销骰子与结算",
    response: ref("CocMessage"),
  },
  {
    path: "/coc7/scenarios/{id}/rolls/{messageId}/luck",
    method: "post",
    summary: "CoC7：本人按原书燃运，原值留档，原请求去重；战斗必须在本人确认前",
    response: ref("CocMessage"),
  },
  {
    path: "/coc7/scenarios/{id}/combat/options",
    method: "get",
    summary: "CoC7：仅本剧本 KP 读取可部署参战者、武器与缺失字段",
    response: obj({ actors: arr(ref("CombatOption")) }, ["actors"]),
  },
  {
    path: "/coc7/scenarios/{id}/combat",
    method: "get",
    summary: "CoC7：成员读取战斗投影，仅本人及 KP 取得武器与技能细目",
    response: obj({ combat: nullable(ref("Combat")) }, ["combat"]),
  },
  {
    path: "/coc7/scenarios/{id}/combat/start",
    method: "post",
    summary: "CoC7：KP 选择调查员、NPC、阵营、武器与突袭裁定并开始战斗",
    response: obj({ combat: nullable(ref("Combat")) }, ["combat"]),
  },
  {
    path: "/coc7/scenarios/{id}/combat/commands",
    method: "post",
    summary: "CoC7：按权限及回合执行攻击、应对、结果确认、装填、急救与 KP 控制；版本与 UUID 去重",
    response: obj({ combat: nullable(ref("Combat")) }, ["combat"]),
  },
  {
    path: "/coc7/scenarios/{id}/npcs",
    method: "get",
    summary: "CoC7：发布守密人读取本剧本私有 NPC，玩家与其他 GM 不可读",
    response: arr(ref("Npc")),
  },
  {
    path: "/coc7/scenarios/{id}/npcs",
    method: "post",
    summary: "CoC7：随时添加简版 NPC，只有姓名必填",
    response: ref("Npc"),
    status: ["201"],
  },
  {
    path: "/coc7/scenarios/{id}/npcs/{npcId}",
    method: "patch",
    summary: "CoC7：发布守密人更新 NPC，完整字段与 version 校验",
    response: ref("Npc"),
  },
  {
    path: "/coc7/scenarios/{id}/npcs/import-text",
    method: "post",
    summary: "CoC7：NPC 文本解析预览，不自动保存",
    response: ref("NpcPreview"),
  },
  {
    path: "/coc7/scenarios/{id}/npcs/import-image",
    method: "post",
    summary: "CoC7：本机离线 OCR 预览，multipart file，PNG/JPEG 4 MB",
    response: ref("NpcPreview"),
    upload: 4 * 1024 * 1024,
  },
  {
    path: "/coc7/scenarios/{id}/npcs/{npcId}/rolls",
    method: "post",
    summary: "CoC7：NPC 属性、技能、武器命中、理智或伤害，默认仅守密人可见",
    response: ref("CocMessage"),
    status: ["201"],
  },
  {
    path: "/coc7/catalog",
    method: "get",
    summary: "直面深渊：独立 CoC7 属性、技能、职业与建卡约定",
    response: ref("CocCatalog"),
  },
  {
    path: "/coc7/characters",
    method: "get",
    summary: "CoC7：玩家本人多角色；GM 全部调查员",
    response: arr(ref("CocCharacter")),
  },
  {
    path: "/coc7/characters",
    method: "post",
    summary: "CoC7：使用服务端五组属性或手动购点创建调查员；详见 COC7_API.md",
    response: ref("CocCharacter"),
    status: ["201", "200"],
  },
  {
    path: "/coc7/characters/{id}",
    method: "get",
    summary: "CoC7：本人或 GM 读取调查员",
    response: ref("CocCharacter"),
  },
  {
    path: "/coc7/characters/{id}",
    method: "patch",
    summary: "CoC7：报名至结束局外锁定，守密人可改卡并使旧审核失效，版本检查",
    response: ref("CocCharacter"),
  },
  {
    path: "/coc7/sheet-preview",
    method: "post",
    summary: "CoC7：只读预览资产公式与已装备武器的技能成功率",
    response: obj({ assets: ref("Assets"), weapons: arr(nullable(ref("Weapon"))) }, [
      "assets",
      "weapons",
    ]),
  },
  {
    path: "/coc7/characters/{id}/resources",
    method: "patch",
    summary: "CoC7：GM 更新状态并公开原因与增减，支持操作编号去重",
    response: ref("CocCharacter"),
  },
  {
    path: "/coc7/characters/{id}/growth",
    method: "post",
    summary: "CoC7：本剧本 KP 发起成长骰或直接加点，公开结算结果",
    response: ref("CocCharacter"),
  },
  {
    path: "/coc7/characters/{id}/portrait",
    method: "post",
    summary:
      "CoC7：本人或 GM 上传／更换调查员立绘；multipart file，4 MB 上限，PNG/JPEG/WebP/GIF。不改变人物卡 version，报名中也可更换",
    response: ref("CocCharacter"),
    status: ["201"],
    upload: portraitMaxBytes,
  },
  {
    path: "/coc7/characters/{id}/portrait",
    method: "get",
    summary: "CoC7：读取调查员立绘图片，权限与人物卡相同；没有立绘时 404",
    rawResponse: imageBytes,
  },
  {
    path: "/coc7/characters/{id}/portrait",
    method: "delete",
    summary: "CoC7：本人或 GM 移除调查员立绘，客户端改回默认剪影",
    response: ref("CocCharacter"),
  },
  {
    path: "/coc7/generation-batches",
    method: "post",
    summary: "CoC7：生成五组正式 3D6／2D6+6 属性，幸运单独生成",
    response: ref("GenerationBatch"),
    status: ["201"],
  },
  {
    path: "/coc7/imports",
    method: "post",
    summary:
      "CoC7：上传 XLSX 人物卡获得本人预览；multipart file，4 MB 上限。allowMissing=true 时表格缺少的数值列入 missing 供手动补填，否则缺值直接拒绝",
    parameters: [
      {
        name: "allowMissing",
        in: "query",
        description: "客户端能显示 missing 并补填时传 true",
        schema: { type: "string", enum: ["true", "false"] },
      },
    ],
    response: ref("ImportPreview"),
    status: ["201"],
    upload: 4 * 1024 * 1024,
  },
  {
    path: "/coc7/imports/{id}",
    method: "patch",
    summary:
      "CoC7：补填导入预览中表格缺少的数值（仅限 missing 所列项，null 清除），返回重新核对技能后的预览",
    response: ref("ImportPreview"),
  },
  {
    path: "/coc7/imports/{id}/confirm",
    method: "post",
    summary:
      "CoC7：确认人物卡导入与玩家随机／购点来源声明；可同时提交补填值，必填缺失项未补齐时拒绝",
    response: ref("CocCharacter"),
    status: ["201"],
  },
  {
    path: "/coc7/scenarios",
    method: "get",
    summary: "CoC7：剧本列表，私密笔记仅发布守密人可读",
    response: arr(ref("Scenario")),
  },
  {
    path: "/coc7/scenarios",
    method: "post",
    summary: "CoC7：守密人发布剧本及购点上限、加点建议",
    response: ref("Scenario"),
    status: ["201"],
  },
  {
    path: "/coc7/scenarios/{id}",
    method: "get",
    summary: "CoC7：剧本详情",
    response: ref("Scenario"),
  },
  {
    path: "/coc7/scenarios/{id}",
    method: "patch",
    summary: "CoC7：发布守密人修改招募中的剧本",
    response: ref("Scenario"),
  },
  {
    path: "/coc7/scenarios/{id}/join",
    method: "post",
    summary: "CoC7：玩家使用本人调查员报名，检查随机来源、购点与容量",
    response: ref("Scenario"),
  },
  {
    path: "/coc7/scenarios/{id}/leave",
    method: "post",
    summary: "CoC7：玩家开场前退出报名",
    response: ref("Scenario"),
  },
  {
    path: "/coc7/scenarios/{id}/reviews/{userId}",
    method: "post",
    summary: "CoC7：本剧本 KP 审核当前参加者的指定版本角色卡",
    response: ref("Scenario"),
  },
  {
    path: "/coc7/scenarios/{id}/start",
    method: "post",
    summary: "CoC7：全员当前版本角色卡审核通过后 KP 手动开场",
    response: ref("Scenario"),
  },
  {
    path: "/coc7/scenarios/{id}/end",
    method: "post",
    summary: "CoC7：发布守密人封存调查",
    response: ref("Scenario"),
  },
  {
    path: "/coc7/scenarios/{id}/room",
    method: "get",
    summary: "CoC7：仅房间成员进入，玩家只取得本人卡",
    response: ref("CocRoom"),
  },
  {
    path: "/coc7/scenarios/{id}/characters/{characterId}/backpack",
    method: "post",
    summary: "CoC7：调查中展示或使用本人背包物品，KP增添或登记遗失损坏；版本和操作UUID去重",
    response: ref("CocCharacter"),
  },
  {
    path: "/coc7/scenarios/{id}/messages",
    method: "get",
    summary: "CoC7：成员读取调查记录，before 消息 ID 向前分页",
    response: obj({ items: arr(ref("CocMessage")), hasMore: bool }, ["items", "hasMore"]),
    parameters: [beforeCursor],
  },
  {
    path: "/coc7/scenarios/{id}/messages",
    method: "post",
    summary: "CoC7：房间文字通讯",
    response: ref("CocMessage"),
    status: ["201"],
    parameters: [beforeCursor],
  },
  {
    path: "/coc7/scenarios/{id}/whispers/peers",
    method: "get",
    summary: "CoC7：调查私聊对象及本人的未读计数",
    response: arr(obj({ userId: str, name: str, characterName: str, role: str, unread: int })),
  },
  {
    path: "/coc7/scenarios/{id}/whispers/{peerId}/messages",
    method: "get",
    summary: "CoC7：仅对话双方读取私聊，before分页",
    response: obj({ items: arr(ref("Whisper")), hasMore: bool }, ["items", "hasMore"]),
    parameters: [beforeCursor],
  },
  {
    path: "/coc7/scenarios/{id}/whispers/{peerId}/messages",
    method: "post",
    summary: "CoC7：发送独立私聊文字，操作UUID去重",
    response: ref("Whisper"),
    status: ["201"],
    parameters: [beforeCursor],
  },
  {
    path: "/coc7/scenarios/{id}/whispers/{peerId}/rolls",
    method: "post",
    summary: "CoC7：私聊百分骰，读取本人/所选参与卡，重试不重掷",
    response: ref("Whisper"),
    status: ["201"],
  },
  {
    path: "/coc7/scenarios/{id}/whispers/{peerId}/read",
    method: "post",
    summary: "CoC7：标记本人私聊消息已读，校验消息所属会话",
    response: obj({ read: bool }, ["read"]),
  },
  {
    path: "/coc7/scenarios/{id}/music",
    method: "get",
    summary: "CoC7：本次调查的背景音乐队列、播放状态与服务器时间",
    response: ref("Music"),
  },
  {
    path: "/coc7/scenarios/{id}/music",
    method: "patch",
    summary: "CoC7：本剧本KP增删选曲、播放暂停及循环，版本和操作UUID去重",
    response: ref("Music"),
  },
  {
    path: "/coc7/scenarios/{id}/music/tracks/{trackId}/source",
    method: "get",
    summary: "CoC7：参与者按当前KP音乐账号权限取得队列曲目的临时音源，限定网易云域名",
    response: ref("MusicSource"),
  },
  {
    path: "/coc7/music/account",
    method: "get",
    summary: "CoC7：仅GM读取自己的网易云登录状态，不返回Cookie",
    response: ref("MusicAccount"),
  },
  {
    path: "/coc7/music/account",
    method: "put",
    summary: "CoC7：仅GM验证并加密保存自己的网易云Cookie，按账号权限播放",
    schema: z.object({ cookie: z.string().min(1).max(16000) }).strict(),
    response: ref("MusicAccount"),
  },
  {
    path: "/coc7/music/account",
    method: "delete",
    summary: "CoC7：仅GM移除本平台保存的本人网易云凭证，不影响其他设备登录",
    response: ref("MusicAccount"),
  },
  {
    path: "/coc7/scenarios/{id}/rolls",
    method: "post",
    summary: "CoC7：技能／属性／理智／幸运百分骰，服务端读取目标值",
    response: ref("CocMessage"),
    status: ["201"],
  },
  {
    path: "/coc7/scenarios/{id}/images",
    method: "post",
    summary: "CoC7：房间图片上传，1 MB 上限",
    response: ref("CocMessage"),
    status: ["201"],
    upload: 1024 * 1024,
    parameters: [presentation, npcIdQuery],
  },
  {
    path: "/coc7/scenarios/{id}/images/{messageId}",
    method: "get",
    summary: "CoC7：房间成员读取受保护图片",
    rawResponse: imageBytes,
  },
  {
    path: "/coc7/scenarios/{id}/export",
    method: "get",
    summary: "CoC7：成员导出纯文本记录及掷骰明细",
    rawResponse: exported(),
  },
  {
    path: "/archives",
    method: "get",
    summary: "按账号权限列出或模糊搜索档案；员工公开资料与本人授权，GM 全部资料",
    parameters: [
      { name: "q", in: "query", schema: { type: "string", maxLength: 100 } },
      { name: "category", in: "query", schema: { type: "string" } },
      { name: "offset", in: "query", schema: { type: "integer", minimum: 0 } },
      { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 50 } },
    ],
    response: page(ref("ArchivePreview"), {
      categories: arr(obj({ id: str, label: str })),
      source: ref("JsonValue"),
      query: str,
    }),
  },
  {
    path: "/archives/search",
    method: "get",
    summary: "外勤规则速查：在已授权范围内检索最佳匹配段落，最多 20 项",
    parameters: [
      { name: "q", in: "query", schema: { type: "string", maxLength: 100 } },
      { name: "category", in: "query", schema: { type: "string" } },
      { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 20 } },
    ],
    response: page(ref("ArchivePreview"), {
      categories: arr(obj({ id: str, label: str })),
      source: ref("JsonValue"),
      query: str,
    }),
  },
  {
    path: "/archives/{id}",
    method: "get",
    summary: "读取档案正文及独立来源信息；GM 可读全部，员工仅限公开／本人已授权",
    response: ref("Archive"),
  },
  {
    path: "/dashboard",
    method: "get",
    summary: "按当前员工／总经理身份聚合工作台，预览最多 5 条，计数不受预览上限影响",
    description:
      "只读、private no-store；员工只收到本人角色摘要、参与任务及报告待办，可领取任务不含内部备注。GM 汇总全部任务、待审报告及可结算任务；邮件始终仅查询本人收件箱。详见 API.md。",
    response: ref("Dashboard"),
  },
  {
    path: "/auth/quotes",
    method: "get",
    summary: "公开机构语录目录和轮播配置，Web／桌面端共享",
    public: true,
    response: ref("QuoteCatalog"),
  },
  {
    path: "/auth/quotes/random",
    method: "get",
    summary: "公开随机语录，可排除上一条，响应不缓存",
    public: true,
    parameters: [
      {
        name: "exclude",
        in: "query",
        description: "上一条语录 ID，避免相邻重复",
        schema: { type: "string", maxLength: 64 },
      },
    ],
    response: ref("RandomQuote"),
  },
  {
    path: "/documents",
    method: "get",
    summary: "员工本人的已解锁文档目录及成长轨道门槛；锁定文档不含标题",
    response: ref("DocumentAccess"),
  },
  {
    path: "/documents/{code}",
    method: "get",
    summary: "按代码鉴权读取完整文档，聚合本代码的全部来源片段；未解锁返回 403",
    response: ref("Document"),
  },
  {
    path: "/gm/characters/{id}/documents",
    method: "get",
    summary: "GM 查看指定员工的文档授权和成长门槛",
    response: ref("DocumentAccess"),
  },
  {
    path: "/announcements",
    method: "get",
    summary: "公告归档，重要公告置顶，其内按发布时间倒序",
    parameters: [
      { name: "offset", in: "query", schema: { type: "integer", minimum: 0 } },
      { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 50 } },
    ],
    response: page(ref("Announcement")),
  },
  {
    path: "/announcements",
    method: "post",
    summary: "GM 发布一般或重要公告，operationId 支持幂等重试",
    schema: announcementSchema,
    response: ref("Announcement"),
    status: ["201", "200"],
  },
  {
    path: "/announcements/pending",
    method: "get",
    summary: "当前员工尚未确认的重要公告，最多 50 条",
    response: obj({ items: arr(ref("Announcement")) }, ["items"]),
  },
  {
    path: "/announcements/{id}/acknowledge",
    method: "post",
    summary: "当前员工确认已了解；按账号持久化，重复确认幂等",
    response: obj({ acknowledged: bool, announcementId: str }, ["acknowledged", "announcementId"]),
  },
  {
    path: "/health",
    method: "get",
    summary: "数据库连通性及 API 就绪状态",
    public: true,
    response: ref("Health"),
  },
  {
    path: "/catalog",
    method: "get",
    summary: "玩家公开 ARC 目录",
    public: true,
    response: ref("Catalog"),
  },
  {
    path: "/auth/register",
    method: "post",
    summary: "员工入职，仅创建玩家账号和唯一角色卡",
    public: true,
    schema: registerSchema,
    response: ref("Session"),
    status: ["201"],
  },
  {
    path: "/auth/login",
    method: "post",
    summary: "员工或总经理登录，取得 Bearer 会话",
    public: true,
    schema: loginSchema,
    response: ref("Session"),
  },
  {
    path: "/auth/me",
    method: "get",
    summary: "当前登录账号，及本人正在生效的主持授权与可以发起新桌的规则模块",
    response: ref("Me"),
  },
  {
    path: "/grants",
    method: "post",
    summary: "平台 GM：授权某位用户主持一张已有的桌，或允许他在某个模块发起一张新桌",
    description:
      "tableId 为空表示“发起一张”：用一次即用掉，可设到期时间，用掉之前可以撤销。指定 tableId 表示把这张桌交给他主持：授予即算用掉，原主持人不再主持；授权持续到这张桌结束，不能撤销也不会到期。被授权者只在这张桌上是总经理或守密人，授权生效期间可读该模块只给总经理或守密人看的规则资料（读过的内容收不回来）。以玩家身份参加过这张桌的人不能被授权主持它。operationId 可选，重放同一请求返回原授权。",
    schema: grantSchema,
    response: ref("Grant"),
    status: ["201", "200"],
  },
  {
    path: "/grants",
    method: "get",
    summary: "平台 GM：列出主持授权（最多 500 条，新的在前），可按用户、模块和状态筛选",
    parameters: [
      { name: "userId", in: "query", schema: { type: "string", format: "uuid" } },
      { name: "module", in: "query", schema: { type: "string" } },
      { name: "state", in: "query", schema: { type: "string", enum: [...grantStates] } },
    ],
    response: arr(ref("Grant")),
  },
  {
    path: "/grants/{id}",
    method: "delete",
    summary: "平台 GM：撤销一项尚未用掉的“发起一张”授权，立即生效；已用于某张桌的授权不能撤销",
    response: ref("Grant"),
  },
  {
    path: "/mail/contacts",
    method: "get",
    summary: "内部通讯录：仅账号 ID、显示名与身份，不公开登录邮箱",
    response: arr(ref("Contact")),
  },
  {
    path: "/mail",
    method: "get",
    summary: "本人收件箱或已发送邮件，含未读数量",
    parameters: [
      { name: "box", in: "query", schema: { type: "string", enum: ["inbox", "sent"] } },
      { name: "offset", in: "query", schema: { type: "integer", minimum: 0 } },
      { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 50 } },
    ],
    response: page(ref("Mail"), { unreadCount: int }),
  },
  {
    path: "/mail",
    method: "post",
    summary: "发送内部邮件；全体员工群发仅限 GM，operationId 防止重试重复发送",
    schema: sendMailSchema,
    response: ref("Mail"),
    status: ["201", "200"],
  },
  {
    path: "/mail/{id}",
    method: "get",
    summary: "仅发件人与收件人可以读取邮件；GM 无旁观权限",
    response: ref("Mail"),
  },
  {
    path: "/mail/{id}/read",
    method: "patch",
    summary: "当前收件人标为已读，互不影响",
    response: ref("Mail"),
  },
  {
    path: "/notifications/pending",
    method: "get",
    summary: "本人尚未展示的新邮件与公告通知，按发生时间从早到晚，供上线后依次提示",
    parameters: [
      { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 50 } },
    ],
    response: obj({ items: arr(ref("Notification")), total: int }, ["items", "total"]),
  },
  {
    path: "/notifications/delivered",
    method: "post",
    summary: "报告通知已向本人展示；只影响本人的通知，重复报告幂等",
    schema: notificationDeliveredSchema,
    response: obj({ delivered: int }, ["delivered"]),
  },
  {
    path: "/dice/rolls",
    method: "post",
    summary:
      "自由掷骰：只能在本人参与、已经开始的桌上掷，并计入该桌记录；由桌所属的规则模块决定是否开放",
    description:
      "表达式支持 XdN、khK/klK、整数常量和加减，例如 6d4、1d100、1d6+1d4+2、2d20kh1；每项最多 100 颗，面数 2–1000，最多 10 项。平台只返回骰面与总和，不判断成败。tableId 目前是任务或剧本的 id。模块不开放自由掷骰时返回 403 DICE_FREE_ROLLS_DISABLED。没有操作编号：不要自动重试，否则会重新掷骰。",
    schema: freeRollSchema,
    response: ref("DiceRoll"),
    status: ["201"],
  },
  {
    path: "/dice/rolls/{id}",
    method: "get",
    summary: "按可见性读取一条掷骰记录及其追加的调整条目，供核对；无权查看时与不存在一样返回 404",
    response: ref("DiceRoll"),
  },
  {
    path: "/auth/logout",
    method: "post",
    summary: "撤销当前会话并断开实时连接",
    response: obj({ loggedOut: bool }, ["loggedOut"]),
  },
  {
    path: "/characters/me",
    method: "get",
    summary: "读取当前玩家唯一角色卡",
    response: ref("Character"),
  },
  {
    path: "/characters/me",
    method: "patch",
    summary: "更新当前玩家角色卡；保留总经理字段，version CAS",
    schema: characterPatchSchema,
    response: ref("Character"),
  },
  {
    path: "/characters/me/qa/spend",
    method: "post",
    summary: "玩家原子消耗 QA；operationId 支持幂等重试",
    schema: z.object({
      quality: z.enum(qualityIds),
      amount: z.number().int().min(1).max(9),
      reason: z.string().min(1).max(300),
      operationId: z.string().uuid().optional(),
    }),
    response: ref("QaSpend"),
  },
  {
    path: "/gm/characters",
    method: "get",
    summary: "总经理：读取所有玩家档案书架",
    response: arr(ref("Character")),
  },
  {
    path: "/gm/characters/{id}",
    method: "get",
    summary: "总经理：读取指定档案",
    response: ref("Character"),
  },
  {
    path: "/gm/characters/{id}",
    method: "patch",
    summary: "总经理：修改指定档案及资源，version CAS",
    schema: characterPatchSchema,
    response: ref("Character"),
  },
  {
    path: "/missions",
    method: "get",
    summary: "任务栏；普通玩家响应不包含总经理笔记或其他人的报告",
    response: arr(ref("Mission")),
  },
  {
    path: "/missions",
    method: "post",
    summary: "总经理：发布任务",
    schema: missionSchema,
    response: ref("Mission"),
    status: ["201"],
  },
  {
    path: "/missions/{id}",
    method: "get",
    summary: "任务详情，按角色投影私密字段",
    response: ref("Mission"),
  },
  {
    path: "/missions/{id}",
    method: "patch",
    summary: "总经理：修改未开始任务",
    schema: missionPatchSchema,
    response: ref("Mission"),
  },
  {
    path: "/missions/{id}/join",
    method: "post",
    summary: "领取任务，原子检查人数与任务状态",
    response: ref("Mission"),
  },
  {
    path: "/missions/{id}/leave",
    method: "post",
    summary: "开始前退出任务",
    response: ref("Mission"),
  },
  {
    path: "/missions/{id}/start",
    method: "post",
    summary: "总经理：开始任务，幂等创建唯一外勤房间",
    response: ref("Mission"),
  },
  {
    path: "/missions/{id}/complete",
    method: "post",
    summary: "总经理：结束外勤，锁定聊天并开始收报告",
    response: ref("Mission"),
  },
  {
    path: "/missions/{id}/reports",
    method: "get",
    summary: "玩家仅看自己的报告；总经理看全员",
    response: arr(ref("Report")),
  },
  {
    path: "/missions/{id}/reports/me",
    method: "put",
    summary: "当前参与玩家提交或更新唯一任务报告",
    schema: reportSchema,
    response: ref("Report"),
  },
  {
    path: "/missions/{id}/reports/{playerId}/review",
    method: "patch",
    summary: "总经理：审核指定参与者报告",
    schema: z.object({
      status: z.enum(["approved", "changes_requested"]),
      note: z.string().max(5000).optional(),
    }),
    response: ref("Report"),
  },
  {
    path: "/missions/{id}/finalize",
    method: "post",
    summary: "本任务总经理：统一结果与报告质量，一次结算全员并归档",
    schema: finalizeSchema,
    description:
      "全员已提交且审核通过后才能锁定计划。报告变化会导致 409。重复请求或服务器中断后重试不会重复发奖。平台 GM 主持时立即结算（200）；临时总经理提交的结算返回 202，任务仍为 awaiting_reports，settlementApproval.status 为 pending，平台 GM 确认后才发奖归档。",
    response: ref("Mission"),
    status: ["200", "202"],
  },
  {
    path: "/missions/{id}/settlement/approve",
    method: "post",
    summary: "平台 GM：确认临时总经理提交的结算，发放嘉奖、处分与成长并归档；重试不会重复发奖",
    response: ref("Mission"),
  },
  {
    path: "/missions/{id}/settlement/reject",
    method: "post",
    summary: "平台 GM：退回临时总经理提交的结算并说明原因，任务回到待结算，可修改后重新提交",
    schema: z.object({ note: z.string().min(1).max(2000) }),
    response: ref("Mission"),
  },
  {
    path: "/rooms/{id}",
    method: "get",
    summary: "读取当前成员有权进入的外勤界面",
    response: ref("Room"),
  },
  {
    path: "/rooms/{id}/chaos",
    method: "patch",
    summary: "总经理：调整混沌池，向外勤频道记录变动量与理由",
    schema: z.object({
      value: z.number().int().min(0).max(999999),
      reason: z.string().min(1).max(300),
    }),
    response: ref("Mission"),
  },
  {
    path: "/rooms/{id}/messages",
    method: "get",
    summary: "分页读取聊天、骰与系统消息",
    parameters: [
      { name: "before", in: "query", schema: { type: "string" } },
      {
        name: "limit",
        in: "query",
        schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
      },
    ],
    response: ref("MessagePage"),
  },
  {
    path: "/rooms/{id}/messages",
    method: "post",
    summary: "在进行中的外勤发送文字或已上传图片",
    schema: z.union([
      z.object({ kind: z.literal("text"), text: z.string().min(1).max(5000) }),
      z.object({
        kind: z.literal("image"),
        mediaId: z.string().uuid(),
        text: z.string().max(1000).optional(),
      }),
    ]),
    response: ref("Message"),
    status: ["201"],
  },
  {
    path: "/rooms/{id}/rolls",
    method: "post",
    summary: "服务端安全随机 6d4，记录原始结果与基础力竭",
    schema: rollSchema,
    description:
      "异常能力用途必须选择本人的 abilityId 并填写非空 label；相关素质从当前角色卡读取，可附 quality 进行变更校验。记录保存能力名称、素质和用途快照。现实改写请求须选择 quality；直接冲突不使用素质。相关素质零 QA、角色额外力竭和本次确认力竭会计入。",
    response: ref("Message"),
    status: ["201"],
  },
  {
    path: "/rooms/{id}/rolls/{rollId}/adjust",
    method: "post",
    summary: "掷骰特工消耗 1 点相关素质 QA，将一枚非 3 骰改为 3",
    schema: adjustRollSchema,
    description:
      "dieIndex 从顶部顺时针，从 0 开始。只允许进行中的外勤和本人普通掷骰。重复提交已调整的骰位会返回当前结果。",
    response: ref("Message"),
  },
  {
    path: "/rooms/{id}/export",
    method: "get",
    summary: "流式导出文本或 JSON 聊天记录（含骰与媒体 ID）",
    parameters: [
      {
        name: "format",
        in: "query",
        schema: { type: "string", enum: ["txt", "json"], default: "txt" },
      },
    ],
    rawResponse: exported(
      obj(
        {
          mission: obj({ id: str, code: str, name: str }, ["id", "code", "name"]),
          messages: arr(ref("Message")),
        },
        ["mission", "messages"],
      ),
    ),
  },
  {
    path: "/media",
    method: "post",
    summary: "上传立绘或房间图片至 MongoDB GridFS；最大 8MB",
    parameters: [
      {
        name: "purpose",
        in: "query",
        schema: { type: "string", enum: ["portrait", "chat"], default: "portrait" },
      },
      { name: "roomId", in: "query", schema: { type: "string", format: "uuid" } },
      {
        name: "ownerId",
        in: "query",
        description: "总经理代其他玩家上传立绘时使用",
        schema: { type: "string", format: "uuid" },
      },
    ],
    response: ref("Media"),
    status: ["201"],
    upload: 8 * 1024 * 1024,
    requestBody: mediaBody,
  },
  {
    path: "/media/{id}",
    method: "get",
    summary: "经鉴权读取图片，无缓存，禁止越权访问立绘",
    rawResponse: imageBytes,
  },
  {
    path: "/characters/me/work-life/mark",
    method: "post",
    summary: "员工花费幕间时间，顺序标记并划去另外两轨末格",
    schema: z
      .object({
        track: z.enum(["competency", "reality", "anomaly"]),
        position: z.number().int().min(1).max(30),
        version: z.number().int().min(0),
        operationId: z.string().uuid(),
      })
      .strict(),
    response: ref("Character"),
  },
  {
    path: "/gm/characters/{id}/work-life/time",
    method: "post",
    summary: "总经理分配员工当前可花幕间时间",
    schema: z
      .object({
        version: z.number().int().min(0),
        availableTime: z.number().int().min(0).max(30),
        operationId: z.string().uuid(),
      })
      .strict(),
    response: ref("Character"),
  },
  {
    path: "/documents/{code}/peek",
    method: "post",
    summary: "员工明确确认后偷看指定 Playwall 文档，执行累计奖惩，不授予权限",
    schema: z
      .object({ operationId: z.string().uuid(), expectedCount: z.number().int().min(0) })
      .strict(),
    description:
      "仅 Playwall 文档。第1次谴责，第2次扣1嘉奖，第3次起处分为2^(次数-3)。operationId幂等；expectedCount不符时409，需重新确认。",
    response: ref("Document"),
  },
];
/**
 * The public contract for a server running `modules`: the operations above, plus each module's
 * own routes and response schemas. A module's routes must lie under its route prefixes.
 */
export async function buildContract(modules: readonly AnyModule[]) {
  const contracts: ModuleContract[] = await Promise.all(
    modules.map(async (m) => (await m.contract?.()) ?? {}),
  );
  const routes = new Map<string, RouteContract>();
  const declare = (route: RouteContract) => {
    const key = route.method.toUpperCase() + " " + route.path;
    if (routes.has(key)) throw new Error("Operation declared twice: " + key);
    routes.set(key, route);
  };
  entries.forEach(declare);
  const schemas = responseSchemasFor(offlineModules(modules));
  modules.forEach((m, i) => {
    for (const route of contracts[i].routes ?? []) {
      if (!ownsPath(m, route.path))
        throw new Error(`Module ${m.id} declares ${route.path} outside its route prefixes`);
      declare(route);
    }
    for (const [name, schema] of Object.entries(contracts[i].schemas ?? {})) {
      if (Object.hasOwn(schemas, name))
        throw new Error(`Module ${m.id} redeclares the response schema ${name}`);
      schemas[name] = schema;
    }
  });
  const paths: Record<string, Record<string, unknown>> = {};
  for (const entry of routes.values()) {
    const parameters = [...entry.path.matchAll(/\{(\w+)\}/g)].map((match) => ({
      name: match[1],
      in: "path",
      required: true,
      schema: { type: "string" },
    }));
    const operation: Record<string, unknown> = {
      summary: entry.summary,
      description: entry.description,
      security: entry.public ? [] : [{ bearerAuth: [] }],
      parameters: [...parameters, ...(entry.parameters ?? [])],
      responses: {},
    };
    if (entry.schema) operation.requestBody = body(entry.schema);
    if (entry.requestBody) operation.requestBody = entry.requestBody;
    (paths[entry.path] ??= {})[entry.method] = operation;
  }
  return completeContract(
    {
      openapi: "3.1.0",
      info: {
        title: "三角机构 AgencyOS API",
        version: "0.1.0",
        description:
          "三角机构专用服务端，Web 与未来桌面客户端共享 /api/v1。仅提供初始规则自动化，复杂裁定交由总经理。",
      },
      servers: [{ url: "/api/v1" }],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: "http",
            scheme: "bearer",
            description: "登录取得的 opaque token，仅哈希存于数据库。",
          },
        },
        schemas: {
          SuccessEnvelope: { type: "object", required: ["data"], properties: { data: {} } },
          ErrorEnvelope: {
            type: "object",
            required: ["error"],
            properties: {
              error: {
                type: "object",
                required: ["code", "message"],
                properties: {
                  code: { type: "string" },
                  message: { type: "string" },
                  details: { type: "array", items: { type: "object" } },
                },
              },
            },
          },
        },
        responses: {
          Error: {
            description: "请求、认证、权限或状态冲突错误",
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/ErrorEnvelope" } },
            },
          },
        },
      },
      paths,
      "x-socket-io": {
        path: "/socket.io",
        authentication: "auth: { token }",
        clientEvents: { "room:join": "{roomId}, ack -> {ok,error?}", "room:leave": "{roomId}" },
        serverEvents: {
          "message:created": "Message",
          "message:updated": "Message with committed QA adjustments",
          "mission:updated": "Mission; no GM notes or personal reports",
          "notification:created": "Notification; only to the recipient's own connections",
        },
      },
    },
    {
      routes,
      requestSchemas: requestSchemasOf(contracts),
      schemas,
      offlineModules: offlineModules(modules),
    },
  );
}

export const openapi = await buildContract(bundledModules);
