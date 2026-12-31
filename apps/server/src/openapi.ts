import { scenarioRoutes, scenarioSchemas } from "./platform/scenario-studio.js";
import { communicationsPath } from "./company-communications.js";
import { branchRoutes } from "./ta/branches.js";
import { bridgeContract } from "./platform/dice-bridge.js";
import { shelfRoutes } from "./platform/bookshelf.js";
import { adminRoutes } from "./platform/admin-contract.js";
import { socialOperations, socialSchemas } from "./platform/social-contract.js";
import { registrationPolicyResponse } from "./platform/registration-contract.js";
import { completeContract, contractFor, dataResponse, movedTo, operationOf } from "./contract.js";
import { z } from "zod";
import { sendMailSchema } from "./mail.js";
import { announcementSchema } from "./announcements.js";
import { notificationDeliveredSchema } from "./notifications.js";
import { freeRollSchema } from "./platform/dice/index.js";
import { musicNeteaseSchema } from "./platform/music/contract.js";
import { grantSchema, grantStates } from "./platform/grants.js";
import {
  loginSchema,
  passwordChangeSchema,
  profilePatchSchema,
  registerSchema,
} from "./platform/accounts.js";
import { browserSessionCookie } from "./platform/browser-session.js";
import { portraitMaxBytes } from "./coc7/portrait.js";
import { leaveSchema } from "./coc7/request-schemas.js";
import { bundledModules } from "./modules.js";
import { offlineModules } from "./offline.js";
import { themeMediaTypes } from "./platform/themes.js";
import { requestSchemasOf } from "./request-schemas.js";
import { responseSchemasFor } from "./response-schemas.js";
import {
  arr,
  bool,
  int,
  nullable,
  obj,
  ref,
  str,
  type AnyModule,
  type RouteContract,
  type Schema,
} from "./sdk/index.js";

const page = (items: Schema, extra: Record<string, Schema> = {}) =>
  obj({ items: arr(items), total: int, offset: int, limit: int, ...extra }, ["items"]);
const cocCursor = { type: "string", minLength: 1, maxLength: 512, pattern: "^[A-Za-z0-9_-]+$" };
const cocPageQueries = [
  { name: "q", in: "query", schema: { type: "string", maxLength: 100, pattern: "^[^\\u0000]*$" } },
  {
    name: "limit",
    in: "query",
    schema: { type: "integer", minimum: 1, maximum: 100, default: 30 },
  },
  {
    name: "cursor",
    in: "query",
    schema: cocCursor,
    description: "沿用相同筛选条件并传入上一页的 nextCursor；为 null 时已到末页。",
  },
];
const cocPage = (item: Schema) =>
  obj({ items: { ...arr(item), maxItems: 100 }, nextCursor: nullable(cocCursor) }, [
    "items",
    "nextCursor",
  ]);
const imageBytes = {
  description: "Authenticated image bytes; never JSON. Bearer header required.",
  content: Object.fromEntries(
    ["image/png", "image/jpeg", "image/webp", "image/gif"].map((m) => [
      m,
      { schema: { type: "string", format: "binary" } },
    ]),
  ),
};
const themeFileBytes = {
  description:
    "A theme file as it is in the theme's folder: a stylesheet, an image or a font. Never JSON.",
  content: Object.fromEntries(
    themeMediaTypes.map((m) => [m, { schema: { type: "string", format: "binary" } }]),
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
const sceneQuery = {
  name: "scene",
  in: "query",
  schema: { type: "string", maxLength: 96 },
};
const factionQuery = {
  name: "faction",
  in: "query",
  schema: { type: "string", maxLength: 24 },
};
/** Narrow a history to one channel: the whole table's, one scene's or one faction's. */
const channelQueries = [
  { name: "channel", in: "query", schema: { type: "string", enum: ["table"] } },
  sceneQuery,
  factionQuery,
];
const channelField =
  "可选 scene 是沙盘场景的 id，faction 是棋子的阵营名，二者最多带一个（都带时 400 CHANNEL_AMBIGUOUS）：发到该场景或阵营的频道，都不带时发到全桌。桌没有打开场景聊天时 409 SCENE_CHAT_OFF；玩家没有可见棋子在该场景时 403 SCENE_CHAT_FORBIDDEN，不属于该阵营时 403 FACTION_CHAT_FORBIDDEN；场景不存在时 404 SCENE_NOT_FOUND；阵营没有玩家或其他阵营没有玩家时 409 FACTION_CHAT_OFF。被拒绝的消息不会改发全桌。需要能力 tables.scene-chat-v1。";
const npcIdQuery = { name: "npcId", in: "query", schema: { type: "string", format: "uuid" } };
const pushRollDescription =
  "需要 coc7.push-roll-v1。仅限本人未达难度且未燃运的技能或属性检定，不含战斗和标准对抗。本人 request，本桌 KP approve 或 reject；批准后由本人 roll，或由 KP 批准时传 rollNow: true 代掷。开骰返回继承原受众的子消息，否则返回原消息。重试复用 operationId 和原请求；孤注骰不能再孤注或燃运。";
const sanityWrite =
  "需要 coc7.sanity-v1。重试复用 operationId 和原请求。400 COC_SANITY_INPUT，403 COC_SANITY_FORBIDDEN，404 COC_SANITY_NOT_FOUND，409 COC_OPERATION_CONFLICT 或 COC_SANITY_CONFLICT。";
const handbookAccess =
  "需要 coc7.scenario-studio-v1、coc7.studio-handbook-v1 和本桌 hasScenario。仅访问本桌固定发布版，响应 private, no-store。无权访问（含旁观 GM）403 STUDIO_ACCESS，缺桌或未绑定 404 STUDIO_NOT_FOUND。";
const tableVisibility =
  "visibility 默认 public（公开，可设密码）。unlisted 为非公开，不允许密码、不在公共列表出现、不允许旁观或移交。创建后不能更改范围。非公开需先确认服务器具备 social.invitations-v1；不支持时禁止降级为公开创建。";
const tableAdmission =
  "非公开桌首次报名须携带 POST /table-admissions/preview 返回的 admission，提交时重新核验；预览不占座也不授予桌内访问权。公开密码桌即使受邀也需密码。需要能力 social.invitations-v1 才能使用 admission。";
const handbookWrite =
  handbookAccess +
  "仅现任 KP 在开场后、结团前发起新操作；须预览并确认（confirm: true）。version 来自 GET /tables/{id}/scenario，不是场次版本。三个动作共用本桌 operationId；丢响应或 409 COC_BUSY 时用原号原参重试，成功与重放均 200 返回原结果 ID，换动作或异参 409 COC_OPERATION_CONFLICT。" +
  "字段不合规 400 VALIDATION_ERROR；资源不属当前章或类型不符 404 STUDIO_NOT_FOUND；409 COC_ROOM_CLOSED、STUDIO_PROGRESS、STUDIO_CHAPTER 或 STUDIO_MODULE。手册记录合计超过 2 MiB 时 413 COC_STUDIO_SIZE，不截断。";
const sanitySettlement =
  "仅本桌 KP。按卡版本结算，可用 rollMessageId 指定已有检定。实际损失计入本游戏日；同一原骰不可重复结算（409 COC_SANITY_SETTLED）。" +
  sanityWrite;
const batchWrite =
  "仅进行中的本桌 KP。逐卡返回 done、conflict、pending 或 skipped，不保证全批原子成功。重试复用 operationId 和原请求。续办时传新 operationId、resumeOf（原批次号）及冲突卡的最新版本，cards 为空仅恢复 pending。400 COC_BATCH_TARGETS，403 COC_KEEPER，409 COC_OPERATION_CONFLICT、COC_DAY_BUSY 或 COC_STALE。";
const mythosAccess =
  "需要 coc7.mythos-v1。400 COC_MYTHOS_INPUT，403 COC_MYTHOS_FORBIDDEN，404 COC_MYTHOS_NOT_FOUND。";
const mythosWrite =
  mythosAccess +
  "重试复用 operationId 和原请求。409 COC_MYTHOS_CONFLICT 或 COC_OPERATION_CONFLICT。";
const castingCost =
  "MP 不足时以 HP 等额补差须 confirmOverflow。合计扣除后 HP 恰好归零须 confirmZero；超过余额拒绝，请 KP 调整实付或手裁。";
const musicAccess =
  "需要能力 tables.music-v1、运行中的模块和 tables.features.music=true。无当前席位（含旁观 GM）403 TABLE_MUSIC_SEAT，桌不存在 404 TABLE_NOT_FOUND，未启用 404 TABLE_MUSIC_UNSUPPORTED，桌状态不允许 409 TABLE_STATUS，服务不可用 503 TABLE_MUSIC_UNAVAILABLE。";
const musicHost = musicAccess + "仅进行中的本桌主持人（否则 403 TABLE_HOST_REQUIRED）。";
const musicWrite =
  musicHost +
  "使用音乐 version（非桌版本），丢响应时只用原 operationId 和原请求重试；同号异参 409 TABLE_MUSIC_CONFLICT，版本过期 409 TABLE_MUSIC_STALE。成功只返回版本，推送迟到时补读一次摘要。";
const musicResponse = (name: string) => ({
  ...dataResponse(ref(name)),
  headers: { "Cache-Control": { schema: { type: "string", const: "private, no-store" } } },
});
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
  ...adminRoutes,
  ...socialOperations,
  ...shelfRoutes,
  ...branchRoutes,
  ...bridgeContract.routes!,
  ...scenarioRoutes,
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
    path: "/coc7/scenarios/{id}/whispers/{peerId}/rolls/{messageId}/push",
    method: "post",
    summary: "CoC7：在原私聊中申请、审批或执行孤注一掷",
    description: pushRollDescription + "仅限玩家发给本桌 KP 的检定，玩家之间的私聊不可用。",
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
    description: channelField,
    response: ref("CocMessage"),
    status: ["201", "200"],
  },
  {
    path: "/coc7/scenarios/{id}/opposed-links",
    method: "post",
    summary: "CoC7：本桌 KP 关联两条已有骰，向原频道发布可选的对抗裁定",
    description:
      "仅限同一频道的公开非战斗技能、属性检定或单枚 D100。value 须匹配当前点数，不传临时目标值。原骰不变，不自动开战；重试复用 operationId 和原请求。",
    response: ref("CocMessage"),
    status: ["201", "200"],
  },
  {
    path: "/coc7/scenarios/{id}/opposed",
    method: "get",
    summary: "CoC7：读取本桌可见的标准对抗与近期结果",
    description: "需要 coc7.opposed-rolls-v1。仅返回有权查看的频道和对抗信息，未揭示的暗骰不公开。",
    response: obj({ items: arr(ref("CocOpposed")) }, ["items"]),
  },
  {
    path: "/coc7/scenarios/{id}/opposed",
    method: "post",
    summary: "CoC7：本桌 KP 或参与对抗的调查员发起标准对抗",
    description:
      "需要 coc7.opposed-rolls-v1。独立于事后关联和战斗。玩家须包含本人，NPC、环境和暗骰由 KP 控制。重试复用 operationId 和原请求。" +
      channelField,
    response: ref("CocOpposed"),
    status: ["201", "200"],
  },
  {
    path: "/coc7/scenarios/{id}/opposed/{opId}/commands",
    method: "post",
    summary: "CoC7：标准对抗掷骰、确认及 KP 裁定",
    description:
      "需要 coc7.opposed-rolls-v1。使用当前 version，重试复用 operationId 和原请求。roll、confirm 指定一方；tie_break、reveal、cancel、rule 仅限 KP。可燃运的本人公开检定使用原消息的燃运接口。",
    response: ref("CocOpposed"),
  },
  {
    path: "/coc7/scenarios/{id}/messages/updates",
    method: "post",
    summary: "CoC7：只读查询最多 500 条已加载消息的燃运、孤注及撤回更新，按成员权限过滤",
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
    summary: "CoC7：本人按原书燃运，原值留档，原请求去重；战斗和标准对抗须在本人确认前",
    response: ref("CocMessage"),
  },
  {
    path: "/coc7/scenarios/{id}/rolls/{messageId}/push",
    method: "post",
    summary: "CoC7：在原频道申请、审批或执行孤注一掷",
    description: pushRollDescription,
    response: ref("CocMessage"),
  },
  {
    path: "/coc7/scenarios/{id}/sanity",
    method: "get",
    summary: "CoC7：查看本桌理智、当日损失和疯狂状态",
    description:
      "需要 coc7.sanity-v1。本桌 KP 或在席调查员本人可读，包括结团后。403 COC_SANITY_FORBIDDEN，404 COC_SANITY_NOT_FOUND。",
    response: ref("CocSanity"),
  },
  {
    path: "/coc7/scenarios/{id}/sanity/prompts",
    method: "post",
    summary: "CoC7：本桌 KP 向在席调查员发出理智检定提示",
    description: "通过频道或私聊发出提示，不自动扣除理智。" + sanityWrite,
    response: ref("CocSanityPrompt"),
  },
  {
    path: "/coc7/scenarios/{id}/sanity/settle",
    method: "post",
    summary: "CoC7：结算理智损失并提示后续裁定",
    description: sanitySettlement,
    response: ref("CocSanityResult"),
  },
  {
    path: "/coc7/scenarios/{id}/whispers/{peerId}/sanity/settle",
    method: "post",
    summary: "CoC7：在指定私聊内结算理智损失",
    description: sanitySettlement,
    response: ref("CocSanityResult"),
  },
  {
    path: "/coc7/scenarios/{id}/characters/{cid}/madness",
    method: "post",
    summary: "CoC7：本桌 KP 裁定调查员的疯狂状态与发作",
    description: "状态按游戏内进度记录，不随现实时间自动推进。" + sanityWrite,
    response: ref("CocSanityResult"),
  },
  {
    path: "/coc7/scenarios/{id}/characters/{cid}/reality-check",
    method: "post",
    summary: "CoC7：调查员本人或本桌 KP 发起现实检定",
    description: "生成私聊骰，不直接扣点。" + sanityWrite,
    response: ref("CocSanityResult"),
  },
  {
    path: "/coc7/scenarios/{id}/sanity/new-day",
    method: "post",
    summary: "CoC7：按在席卡推进本桌游戏日并重设理智基线",
    description: "需要 coc7.sanity-v1。首次提交当前 gameDay 和全员卡版本。" + batchWrite,
    response: ref("CocIntermissionBatch"),
  },
  {
    path: "/coc7/scenarios/{id}/experience",
    method: "get",
    summary: "CoC7：查看本桌技能成长标记和可见来源",
    description:
      "需要 coc7.experience-v1。本桌 KP 或参与者可读；可见标记不代表可见所有来源。结团后仅读取授权快照，缺少快照时返回空 cards，不回查当前角色卡。",
    response: ref("CocExperience"),
  },
  {
    path: "/coc7/characters/{id}/experience-marks",
    method: "patch",
    summary: "CoC7：本桌 KP 确认、补记、撤销技能成长标记或推进周期",
    description:
      "需要 coc7.experience-v1。仅进行中的本桌 KP。指定 scenarioId 和卡版本，重试复用 operationId 和原请求。400 COC_GROWTH_SKILL，409 COC_OPERATION_CONFLICT、COC_STALE、COC_EXPERIENCE_SOURCE 或 COC_EXPERIENCE_SETTLED。",
    response: ref("CocExperience"),
  },
  {
    path: "/coc7/scenarios/{id}/intermission",
    method: "get",
    summary: "CoC7：本桌 KP 查看当前游戏日和未完成批次",
    description:
      "coc7.experience-v1 和 coc7.sanity-v1 共用。仅进行中的本桌 KP 可读；action 为 growth 或 new-day。403 COC_KEEPER，409 COC_ROOM_CLOSED。",
    response: ref("CocIntermission"),
  },
  {
    path: "/coc7/scenarios/{id}/intermission/growth",
    method: "post",
    summary: "CoC7：幕间按所选卡与技能结算成长",
    description:
      "需要 coc7.experience-v1。首次提交各卡版本和选中的 skillIds。续办成长时可对冲突卡传 skip: true 放弃该卡本次结算。" +
      batchWrite,
    response: ref("CocIntermissionBatch"),
  },
  {
    path: "/coc7/scenarios/{id}/studio/suggestions",
    method: "get",
    summary: "CoC7：主持查看已执行步骤的待裁建议；在席调查员仅查看本人的邀请",
    description:
      "需要 coc7.studio-suggestions-v1。仅真实目击者可收到理智邀请。缺绑定 404 STUDIO_NOT_FOUND，旁观者 403 STUDIO_ACCESS。封存后列表为空。",
    response: ref("CocStudioSuggestions"),
  },
  {
    path: "/coc7/scenarios/{id}/studio/suggestions",
    method: "post",
    summary: "CoC7：本桌 KP 明确忽略、邀请或逐卡裁定建议",
    description:
      "需要 coc7.studio-suggestions-v1 和进行中的本桌 KP。按原操作号与原内容重试。邀请不扣 SAN；确认需关联真实理智骰。满包 409 COC_BACKPACK_OCCUPIED；封存 409 COC_ROOM_CLOSED；卡或席位变化 409 COC_STALE；同号异参 409 COC_OPERATION_CONFLICT。",
    response: ref("CocStudioDecision"),
  },
  {
    path: "/coc7/scenarios/{id}/studio/resources",
    method: "get",
    summary: "CoC7：读取本桌已发放的线索与主持人绑定的人物",
    description:
      handbookAccess +
      "只读，跨章保留，未获发线索时 clues 为空。KP 可见全部线索及 resourceId、私密项的 recipientIds 和人物绑定 npcs。已开场且仍在席的玩家仅见发放时本人及角色卡获准的快照，不含来源、其他收件人和绑定。",
    response: ref("CocStudioResources"),
  },
  {
    path: "/coc7/scenarios/{id}/studio/narrate",
    method: "post",
    summary: "CoC7：将当前章公开正文作为一条全桌旁白发送",
    description:
      "仅取当前章的公开正文，不接收正文或频道。普通全桌消息可被旁观和导出，返回 messageId；空白或超过 6000 字符时 409 COC_STUDIO_NARRATION。" +
      handbookWrite,
    response: ref("CocStudioNarrate"),
  },
  {
    path: "/coc7/scenarios/{id}/studio/clues",
    method: "post",
    summary: "CoC7：向全桌或指定在席玩家发放当前章线索",
    description:
      "按 resourceId 冻结名称与详情，返回独立的 clueId。table 不传 recipientIds；private 必传 1–30 个不同的在席玩家 UUID，席位无效整批拒绝（400 COC_STUDIO_RECIPIENTS）。不写聊天、私聊或线索板。仅全桌项可另行确认并以 clueId 单独上板，见 POST /tables/{id}/board/ops。" +
      handbookWrite,
    response: ref("CocStudioClue"),
  },
  {
    path: "/coc7/scenarios/{id}/studio/npcs",
    method: "post",
    summary: "CoC7：将当前章人物关联本桌 NPC，或新建后关联",
    description:
      "link 指定本桌 npcId（不存在或外桌 404 COC_NPC）；create 提交姓名和可选说明，去首尾空白后分别限 1–80、0–6000 字符，旁观 GM 可读，不自动复制人物详情。按 resourceId 跨章沿用同一 npcId，不重置 NPC；改绑其他 NPC 时 409 COC_STUDIO_NPC_BOUND。" +
      handbookWrite,
    response: ref("CocStudioNpc"),
  },
  {
    path: "/coc7/scenarios/{id}/chase",
    method: "get",
    summary: "CoC7：查看本桌最近一次追逐",
    description: "需要 coc7.chase-v1。仅本桌守密人与参与者，封存只读。没有追逐时 chase 为 null。",
    response: ref("CocChase"),
  },
  {
    path: "/coc7/scenarios/{id}/chase/options",
    method: "get",
    summary: "CoC7：读取追逐可选角色与可扣账弹匣",
    description: "需要 coc7.chase-v1。仅本桌 KP，角色版本用于确认 HP 和弹药。",
    response: ref("CocChaseOptions"),
  },
  {
    path: "/coc7/scenarios/{id}/chase/start",
    method: "post",
    summary: "CoC7：部署徒步、骑乘或载具追逐",
    description:
      "需要 coc7.chase-v1。仅本桌 KP。单元、角色名、节点和建议全桌可见。相同 operationId 重试返回当前状态。",
    response: ref("CocChase"),
  },
  {
    path: "/coc7/scenarios/{id}/chase/commands",
    method: "post",
    summary: "CoC7：推进或手动裁定追逐",
    description:
      "需要 coc7.chase-v1。按 chaseId、version 和 operationId 操作。玩家仅操作本人，建议不自动扣款；仅 KP 可单独确认 effect。400 COC_CHASE_INPUT，403 COC_CHASE_FORBIDDEN，404 COC_CHASE_NOT_FOUND，409 COC_CHASE_CONFLICT 或 COC_OPERATION_CONFLICT。",
    response: ref("CocChase"),
  },
  {
    path: "/coc7/characters/{id}/mythos",
    method: "get",
    summary: "CoC7：卡主查看已知法术与典籍",
    description: "仅卡主。局外不含任何桌的机密或进度，progress 为空。" + mythosAccess,
    response: ref("CocMythosSheet"),
  },
  {
    path: "/coc7/characters/{id}/mythos",
    method: "post",
    summary: "CoC7：卡主保存或移除自填条目",
    description:
      "仅卡主在局外按未锁定卡的 version 操作。save 时 entry.id 须与 entryId 相同。不可修改或移除已核验条目。" +
      mythosWrite,
    response: ref("CocMythosSheet"),
  },
  {
    path: "/coc7/scenarios/{id}/mythos",
    method: "get",
    summary: "CoC7：查看本桌法术与典籍进度",
    description:
      "本桌 KP 或调查员本人可读，不含 KP 机密。结团后只读授权快照；缺少快照时 cards 为空，不回查现卡。" +
      mythosAccess,
    response: ref("CocMythos"),
  },
  {
    path: "/coc7/scenarios/{id}/mythos/secrets",
    method: "get",
    summary: "CoC7：本桌 KP 查看神话机密",
    description: "仅本桌 KP。与角色卡分开读取，结团后不回查现卡。" + mythosAccess,
    response: ref("CocMythosSecrets"),
  },
  {
    path: "/coc7/scenarios/{id}/mythos/secrets",
    method: "post",
    summary: "CoC7：本桌 KP 保存真名、隐藏代价、反噬与暗注",
    description: "仅本桌 KP。按 characterId 和 entryId 保存，不依赖卡版本，不广播。" + mythosWrite,
    response: ref("CocMythosSecret"),
  },
  {
    path: "/coc7/scenarios/{id}/mythos/entries",
    method: "post",
    summary: "CoC7：授予或核验神话条目、申请施法或取消申请",
    description:
      "按卡版本操作。仅本桌 KP 可 grant，entry.id 须与 entryId 相同。调查员本人 request 不扣费、不锁卡；本人或 KP 可 cancel，仅撤销申请。" +
      mythosWrite,
    response: ref("CocMythosReceipt"),
  },
  {
    path: "/coc7/scenarios/{id}/mythos/cast",
    method: "post",
    summary: "CoC7：本桌 KP 结算调查员施法或施法孤注",
    description:
      "仅本桌 KP，按卡版本结算，不要求先申请。首次默认困难 POW，也可直接裁定。永久消耗 POW 须 confirmPow 且至少保留 1 点。首次失败后可用新 operationId 和 push: true 再付费尝试一次；孤注失败仍生效，有严重后果但不记掌握。" +
      castingCost +
      mythosWrite,
    response: ref("CocMythosReceipt"),
  },
  {
    path: "/coc7/scenarios/{id}/mythos/study",
    method: "post",
    summary: "CoC7：本桌 KP 结算典籍初读或通读",
    description:
      "仅本桌 KP，按卡版本核定 stage、gain 和 sanCost。神话值上限 99。区分实际理智损失 sanLoss 和上限下调导致的 capLoss。" +
      mythosWrite,
    response: ref("CocMythosReceipt"),
  },
  {
    path: "/coc7/scenarios/{id}/mythos/npc-cast",
    method: "post",
    summary: "CoC7：本桌 KP 结算 NPC 临时施法",
    description:
      "仅本桌 KP。使用 npcId 和 NPC 档案 version，先补齐所需资源。无需预先登记法术，不掷首次 POW。" +
      castingCost +
      mythosWrite,
    response: ref("CocMythosNpcCast"),
  },
  {
    path: "/coc7/scenarios/{id}/recovery",
    method: "post",
    summary: "CoC7：本桌 KP 在战斗外分别裁定意识和重伤，不改变 HP",
    description:
      "使用调查员或 NPC 的当前 version，重试复用 operationId。调查员记录发往所在场景，NPC 记录仅对可读秘密者可见。",
    response: obj({ changed: { const: true } }, ["changed"]),
  },
  {
    path: "/coc7/scenarios/{id}/combat/options",
    method: "get",
    summary: "CoC7：仅本剧本 KP 读取可部署参战者、武器与缺失字段",
    parameters: [
      {
        name: "mode",
        in: "query",
        schema: { type: "string", enum: ["narrative"] },
        description: "纯口胡允许没有可自动结算武器的角色参战。",
      },
    ],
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
    description:
      "coc7.advanced-combat-v1：可为 NPC 补充 build。多规格弹匣在成员 ammo 中逐槽选择 capacity、rounds 和 reserve。" +
      "mode=manual 为 KP 控制的半自动，narrative 为纯口胡（只由 KP 推进和结束）。mode=auto 需要本模块的 tables.features.autoCombat；关闭时返回 409 COC_AUTO_COMBAT_DISABLED。可选 scene 是战斗所在的场景：战斗记录和掷骰进入该场景频道，GET combat 对既不在该场景也没有参战的玩家返回 null。",
    response: obj({ combat: nullable(ref("Combat")) }, ["combat"]),
  },
  {
    path: "/coc7/scenarios/{id}/combat/commands",
    method: "post",
    summary:
      "CoC7：按权限及回合执行攻击、应对、结果确认、装填、急救、医学与 KP 控制；版本与 UUID 去重",
    description:
      "coc7.advanced-combat-v1：aim 记录瞄准，maneuver 声明战技，体格无法自动处理时 409 COC_MANEUVER_BUILD，仍可手裁。attack 可显式选 segment（从 0 起）、fireMode、shots（最多 100）、groupSize（总计最多 20 组）和 progressive（主动采纳累进惩罚）。仅 KP 可用 volley 逐组确认实际 fired、hits、impales、jam 或 stop。" +
      "仅 KP 可切换模式或用 adjust（target、changes、reason）调整属性。HP、NPC 的 hpMax、状态及重伤写回，其他属性仅本场有效；调整暂停自律。切到 narrative 将未决攻击转交 KP，不回滚已有消耗，不再自动结算。纯口胡只允许 KP 控制指令。关闭 tables.features.autoCombat 后仍可半自动和纯口胡，选择 auto 返回 409 COC_AUTO_COMBAT_DISABLED。自律单请求最多 40 步，暂停后由 KP 用 next 恢复。调查员找掩体时，pending.phase=luck、defense=dive 且尚无 attackRoll；防守方可先燃运，本人或 KP confirm 后才掷攻击骰。射手再确认，已自动确认的 NPC 除外。aid 和 medicine 可救治任意阵营的存活伤者，target 默认自己。医学只检定，不自动改变 HP；医学、急救大失败或零 HP 急救成功时暂停自律，交 KP 裁定。",
    response: obj({ combat: nullable(ref("Combat")) }, ["combat"]),
  },
  {
    path: "/coc7/scenarios/{id}/npcs",
    method: "get",
    summary: "CoC7：守密人及有权查看秘密的旁观者读取 NPC 档案；普通玩家不可读",
    response: arr(ref("Npc")),
  },
  {
    path: "/coc7/scenarios/{id}/npcs",
    method: "post",
    summary: "CoC7：随时添加简版 NPC，只有姓名必填",
    description:
      "combatLines 可分别填写 opening、halfHp、down、heal、attack（每项最多 200 字符，空串静音，省略单项使用默认预设）。仅在自律模式触发后向全桌发送该句。",
    response: ref("Npc"),
    status: ["201"],
  },
  {
    path: "/coc7/scenarios/{id}/npcs/{npcId}",
    method: "patch",
    summary: "CoC7：发布守密人更新 NPC，完整字段与 version 校验",
    description: "省略 combatLines 保留原设置；传对象整体替换。台词在开战时快照，修改下场生效。",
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
    description: channelField + " 可传 operationId；相同操作重放原结果，编号冲突返回 409。",
    response: ref("CocMessage"),
    status: ["201", "200"],
  },
  {
    path: "/coc7/catalog",
    method: "get",
    summary: "直面深渊：独立 CoC7 属性、技能、职业与建卡约定",
    response: ref("CocCatalog"),
  },
  {
    path: "/coc7/statistics",
    method: "get",
    summary: "CoC7：本人调查员、主持、参团和报名统计与最近六桌",
    description:
      "按本人全量数据统计。hosted 和 played 只计已开场的主持和玩家，enrolled 只计尚未开场的玩家，active 和 completed 同时计入主持与玩家。recent 含招募中的桌，按创建时间及 ID 倒序；不计已退出的报名或仅有管理权限的桌。",
    response: ref("CocStatistics"),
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
    path: "/coc7/characters/page",
    method: "get",
    summary: "CoC7：按创建时间及 ID 倒序分页检索调查员",
    description:
      "q 匹配调查员名、所有者名或精确 ID。仅平台 GM 的 all 可查询他人的调查员；指定 scenarioId 时仅返回本人可报名该剧本的卡。",
    parameters: [
      ...cocPageQueries,
      {
        name: "scope",
        in: "query",
        schema: { type: "string", enum: ["all", "mine"], default: "all" },
      },
      { name: "scenarioId", in: "query", schema: { type: "string", format: "uuid" } },
      {
        name: "X-Table-Admission",
        in: "header",
        schema: { type: "string", minLength: 1, maxLength: 256 },
        description:
          "非公开调查报名选卡时，与 scenarioId 一同使用。只传预览返回的 admission，不将凭证或邀请码放在 URL 中。需要 social.invitations-v1。",
      },
    ],
    response: cocPage(ref("CocCharacter")),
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
    rawResponse: {
      description:
        "The card after the growth, and the growth's own result beside it. The result is also announced in the chat of the scenario named in the request.",
      content: {
        "application/json": {
          schema: obj(
            {
              data: ref("CocCharacter"),
              growth: {
                ...ref("CocGrowth"),
                description:
                  "This request's result. Absent when the request repeats one already applied (same operationId): the card is returned as it is now.",
              },
            },
            ["data"],
          ),
        },
      },
    },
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
    summary: "CoC7：公开调查列表，私密笔记仅守密人可读",
    response: arr(ref("Scenario")),
  },
  {
    path: "/coc7/scenarios",
    method: "post",
    summary: "CoC7：守密人创建调查，可选本人工作室冻结版",
    description:
      tableVisibility +
      "不绑定仍可省略 operationId。绑定时需 coc7.scenario-studio-v1、studio.launch=module，提交本人的同模块 scenarioReleaseId 和 UUID operationId；核验通过才申请开桌授权。新建 201，同一创建者同号同参重试返回原桌当前视图 200；异参（含密码、发布号）409 COC_OPERATION_CONFLICT，409 COC_BUSY 时用原请求稍后重试。新调查请换号。绑定不自动开场，章节按身份从 GET /tables/{id}/scenario 读取。",
    response: ref("Scenario"),
    status: ["201", "200"],
  },
  {
    path: "/coc7/scenarios/page",
    method: "get",
    summary: "CoC7：按创建时间及 ID 倒序分页检索剧本",
    description:
      "q 匹配剧本标题、守密人名或精确 ID。all 只列公开调查。mine 包括本人主持或仍在席的桌（含非公开），keeper、player 按本人身份分别筛选。",
    parameters: [
      ...cocPageQueries,
      {
        name: "scope",
        in: "query",
        schema: { type: "string", enum: ["all", "mine", "keeper", "player"], default: "all" },
      },
      {
        name: "status",
        in: "query",
        schema: { type: "string", enum: ["recruiting", "active", "completed"] },
      },
    ],
    response: cocPage(ref("Scenario")),
  },
  {
    path: "/coc7/scenarios/{id}",
    method: "get",
    summary: "CoC7：剧本详情",
    description: "非公开调查仅守密人与当前参与者可读；仅持有邀请或邀请码不能读取详情。",
    response: ref("Scenario"),
  },
  {
    path: "/coc7/scenarios/{id}",
    method: "patch",
    summary: "CoC7：发布守密人修改招募中的剧本",
    description:
      "仅编辑招募。兼容旧客户端，忽略且不保存额外的 operationId 和 scenarioReleaseId，不按操作号重放。200 仅表示招募已更新，不能增加、更改或移除工作室绑定，也不改变章节进度。需要其他版本时请新建调查。",
    rawResponse: {
      ...dataResponse(ref("Scenario")),
      headers: {
        "Agency-Ignored-Fields": {
          description:
            "仅当请求包含 scenarioReleaseId（含 null）时返回，提示已忽略该字段，不回显其值。",
          schema: { type: "string", const: "scenarioReleaseId" },
        },
      },
    },
  },
  {
    path: "/coc7/scenarios/{id}/join",
    method: "post",
    summary: "CoC7：玩家使用本人调查员报名，检查随机来源、购点与容量",
    description:
      tableAdmission +
      "省略 copy 默认使用原卡。仅在 coc7.copy-enrollment-v1 下可用 copy:true，并提交来源卡 cardVersion 和 UUID operationId。同号同参重试；响应不明或 409 COC_BUSY 时保留请求，不能换号。读取 participants 中实际 characterId 和 copied 标志；副本需重新审核，退出不删除、不回写原卡。",
    response: ref("Scenario"),
  },
  {
    path: "/coc7/scenarios/{id}/leave",
    method: "post",
    summary: "CoC7：玩家开场前退出报名",
    description: "建议同时传剧本 version 和当前 characterId 以免误退新报名。兼容旧端无请求体。",
    requestBody: {
      required: false,
      content: { "application/json": { schema: z.toJSONSchema(leaveSchema, { io: "input" }) } },
    },
    response: ref("Scenario"),
  },
  {
    path: "/coc7/scenarios/{id}/resubmit",
    method: "post",
    summary: "CoC7：退改后以本人的独立副本保留席位并重新送审",
    description:
      "仅招募期间。传当前剧本 version、原报名卡 characterId 与 cardVersion 以及修改后的完整 profile。原卡和其他桌不变，当前席位改用副本并回到待审。",
    response: ref("Scenario"),
  },
  {
    path: "/coc7/scenarios/{id}/dismiss",
    method: "post",
    summary: "CoC7：本桌守密人按剧本版本、玩家和调查员清退指定报名",
    description: "仅招募期间，释放本桌席位与对应卡锁，不删除调查员；版本或报名已变时返回 409。",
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
    description: "解锁前冻结调查员快照，重复封存不重建快照。",
    response: ref("Scenario"),
  },
  {
    path: "/coc7/scenarios/{id}/room",
    method: "get",
    summary: "CoC7：读取房间与可见调查员，玩家只取得本人卡",
    description:
      "守密人和从未在本桌当过玩家的旁观平台 GM 可见全桌调查员。已结团的桌只返回封存时的调查员快照，旧桌无快照时 characters 为空。",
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
    description:
      "场景和阵营频道的消息和掷骰：能看秘密的人读到全部；玩家只读到发出时自己在该场景（有可见棋子）或该阵营、且现在仍在其中的，桌结束后读到自己当时在其中的全部。before 不在可读范围内时 400 COC_CURSOR。",
    response: obj({ items: arr(ref("CocMessage")), hasMore: bool }, ["items", "hasMore"]),
    parameters: [beforeCursor, ...channelQueries],
  },
  {
    path: "/coc7/scenarios/{id}/messages",
    method: "post",
    summary: "CoC7：房间文字通讯",
    description:
      channelField +
      " 支持 coc7.dice-bridge-v1 且本桌已绑定时，半角斜杠、点或反斜杠起始的文字指令转交骰娘（不含 NPC 台词和玩家私聊）。/bot .ra 侦查 仅私发骰娘，私信及私回带 botPrivate: true，仅发起者可见，不进入导出；不得同时指定频道或 NPC（400 DICE_BRIDGE_TARGET），指令前缀无效时 400 DICE_BRIDGE_PREFIX，未绑定时 409 DICE_BRIDGE_OFF，不会改发全桌。",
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
    summary: "CoC7：调查参与者按许可取得队列曲目的直连音源",
    description:
      "进行中的调查仍可查询暂停、未播放或非当前的队列项。已封存的调查拒绝取源（409 COC_MUSIC_CLOSED）。开启桌音乐后仍须有独立播放许可，不能借用主持人的个人登录；无许可返回 503 COC_MUSIC_UNAVAILABLE。",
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
    description: channelField + " 可传 operationId；相同操作重放原结果，编号冲突返回 409。",
    response: ref("CocMessage"),
    status: ["201", "200"],
  },
  {
    path: "/coc7/scenarios/{id}/images",
    method: "post",
    summary: "CoC7：房间图片上传，1 MB 上限",
    response: ref("CocMessage"),
    status: ["201"],
    upload: 1024 * 1024,
    description: channelField,
    parameters: [presentation, npcIdQuery, sceneQuery, factionQuery],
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
    path: "/coc7/scenarios/{id}/archive",
    method: "get",
    summary: "CoC7：下载可离线阅读的完整调查记录、图片和缺件清单",
    description:
      "仅导出可见记录及其附件。结团前不含私聊；结团后守密人和从未在本桌当过玩家的旁观平台 GM 可见全部私聊，其他人仅见本人参与的私聊。",
    rawResponse: {
      description: "ZIP attachment containing index.html, available images and missing.txt.",
      content: { "application/zip": { schema: { type: "string", format: "binary" } } },
      headers: { "Content-Disposition": { schema: str } },
    },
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
      categories: {
        ...arr(obj({ id: str, label: str, count: int })),
        description: "Categories with at least one match, and how many entries each has.",
      },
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
    path: "/themes",
    method: "get",
    summary: "公开：本服务器的平台主题（内置的和部署者安装的），客户端据此改变首页和模块大厅的外观",
    description:
      "不需要登录（首页在登录前就要用）。default 是用户还没选主题时显示的主题 id（部署者用 AGENCY_DEFAULT_THEME 设置，默认 standard）。themes 先列内置主题（bundled 为 true），再按 AGENCY_THEMES 的顺序列出安装的主题；加载失败或清单无效的主题不列出，原因写在服务器日志里。每个主题改变首页（home）、模块大厅（hall）或两者：layout 是平台画的版式（首页 agency 是平台自己的首页，sections 是按顺序排列的区块；大厅 grid、dossier、board），其余字段是文字、配色（palette，夜间模式另用 darkPalette 覆盖）、字体族和版式参数。主题没有的部分保持用户原来的选择。stylesheet 和图片字段是本服务器上的 URL（见 GET /themes/{id}/files/{name}）；stylesheet 只给官方 Web 客户端用，其他客户端忽略它。模块卡片在任何版式里都按模块自己声明的外观（GET /modules 的 card）绘制。客户端遇到不认识的 layout 或区块 type 时按内置的 standard 处理或跳过该区块。清单格式见 docs/themes.md。需要能力 themes.v1。",
    public: true,
    response: ref("ThemeList"),
  },
  {
    path: "/themes/{id}/files/{name}",
    method: "get",
    summary: "公开：主题文件夹里的一个文件（样式表、图片或字体），按扩展名给出类型，可缓存一天",
    description:
      "URL 由 GET /themes 给出，带 ?v= 主题版本。文件按原样返回，类型由扩展名决定（css、svg、png、jpg、webp、avif、gif、woff、woff2），带 X-Content-Type-Options: nosniff 和禁止脚本的 Content-Security-Policy。没有这个主题或文件时 404 THEME_FILE_NOT_FOUND。需要能力 themes.v1。",
    public: true,
    rawResponse: themeFileBytes,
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
    summary: "本公司总经理发布一般或重要公告，operationId 支持幂等重试",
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
    path: "/auth/registration-policy",
    method: "get",
    summary: "公开读取注册邮箱验证开关、验证码有效期和重发间隔",
    public: true,
    response: registrationPolicyResponse,
  },
  {
    path: "/auth/register/code",
    method: "post",
    summary: "请求发送注册邮箱验证码，返回再次请求前的等待秒数",
    description:
      "限流返回 429 REGISTRATION_RATE_LIMIT；服务不可用返回 503 REGISTRATION_UNAVAILABLE。humanToken 为预留字段，人机校验失败返回 400 HUMAN_VERIFICATION_FAILED。",
    public: true,
    response: obj({ sent: { const: true }, retryAfterSeconds: int }, ["sent", "retryAfterSeconds"]),
  },
  {
    path: "/auth/register",
    method: "post",
    summary: "员工入职，仅创建玩家账号和唯一角色卡",
    description:
      "邮箱验证开启时须提交六位数字字符串 code。缺少验证码返回 409 EMAIL_VERIFICATION_REQUIRED，验证码无效返回 400 REGISTRATION_CODE_INVALID。humanToken 为预留字段。",
    public: true,
    schema: registerSchema,
    response: ref("Session"),
    status: ["201"],
  },
  {
    path: "/auth/login",
    method: "post",
    summary: "员工或总经理登录，取得 Bearer 会话",
    description:
      "可选 keepSignedIn 使同源浏览器收到保持登录 Cookie。临时密码首次登录返回 409 TEMPORARY_PASSWORD，须同时提交 newPassword 设置正式密码；不能直接取得会话。",
    public: true,
    schema: loginSchema,
    response: ref("Session"),
  },
  {
    path: "/auth/restore",
    method: "post",
    summary: "从浏览器 Cookie 恢复保持登录的会话",
    description: "仅恢复事先选择保持登录的有效会话。业务接口继续使用返回的 Bearer 令牌。",
    public: true,
    parameters: [
      { in: "cookie", name: browserSessionCookie, required: true, schema: { type: "string" } },
    ],
    response: ref("Session"),
  },
  {
    path: "/auth/me",
    method: "get",
    summary: "当前登录账号，及本人正在生效的主持授权与可以发起新桌的规则模块",
    response: ref("Me"),
  },
  {
    path: "/auth/me",
    method: "patch",
    summary: "修改当前账号的昵称或个人签名",
    schema: profilePatchSchema,
    response: ref("AccountProfile"),
  },
  {
    path: "/auth/password",
    method: "post",
    summary: "验证当前密码并更新密码",
    description: "当前会话继续有效，其他会话立即失效，包括保持登录的浏览器会话。",
    schema: passwordChangeSchema,
    response: obj({ changed: { const: true } }, ["changed"]),
  },
  {
    path: "/grants",
    method: "post",
    summary: "平台 GM：授权某位用户主持一张已有的桌，或允许他在某个模块发起一张新桌",
    description:
      "tableId 为空表示“发起一张”：仅平台 GM 可开桌的模块拒绝发放（409 HOSTING_GM_ONLY），其他情况下用一次即用掉，可设到期时间，用掉之前可以撤销。指定 tableId 表示把这张桌交给他主持：授予即算用掉，原主持人不再主持；授权持续到这张桌结束，不能撤销也不会到期。被授权者只在这张桌上是总经理或守密人，授权生效期间可读该模块只给总经理或守密人看的规则资料（读过的内容收不回来）。以玩家身份参加过这张桌的人不能被授权主持它。operationId 可选，重放同一请求返回原授权。",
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
    summary: "本公司内部通讯录：仅账号 ID、显示名与身份，不公开登录邮箱",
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
    summary:
      "发送内部邮件；群发仅限本公司总经理，收件人仅限本公司员工，operationId 防止重试重复发送",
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
      "表达式支持 XdN、khK/klK、整数常量和加减，例如 6d4、1d100、1d6+1d4+2、2d20kh1；每项最多 100 颗，面数 2–1000，最多 10 项。平台只返回骰面与总和，不判断成败。tableId 目前是任务或剧本的 id。模块不开放自由掷骰时返回 403 DICE_FREE_ROLLS_DISABLED。没有操作编号：不要自动重试，否则会重新掷骰。" +
      channelField,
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
    path: "/modules",
    method: "get",
    summary:
      "本服务器的规则模块：运行中、启动失败或被拒绝加载（附原因），以及能力、桌流程、自由掷骰、多 GM 模式和客户端入口",
    description:
      "需要登录。按注册表顺序列出内置模块、部署配置和管理界面安装的模块，再列出被拒绝加载的安装模块。state：running 运行中；failed 启动失败（reason.code MODULE_START_FAILED）；refused 被拒绝（MODULE_LOAD_FAILED 无法导入、MODULE_INVALID 清单无效、MODULE_SDK_UNSUPPORTED 需要的 SDK 版本本服务器不能运行、MODULE_CONFLICT 与平台或其他模块的 id、路由前缀或能力冲突）。npcLinePresets 是公开的 NPC 台词预设，不含私有 NPC 配置。tables.features 给出聊天和掷骰记录（chat）、规则书（rulebooks）、线索板（board）、NPC 自律（autoCombat）开关，独立于桌流程；战棋（tacticalMap）独立启用，场景聊天（sceneChat）表示该模块的桌可以在沙盘设置里打开场景和阵营频道，桌音乐（music）须显式启用并要求能力 tables.music-v1，通用桌也默认关闭。只用运行中的模块。tables.openHosting.policy 是系统设置指定的开桌策略（peers 或 gm，省略表示沿用默认）。tables.generic 为 true 的模块使用平台的通用桌流程（/tables），不认识它的客户端用通用界面进入；entry.web 是官方 Web 客户端里模块自己的页面。被拒绝的模块只给出它导出的 id、名称和版本，其他字段为空。需要能力 modules.v1。",
    response: ref("ModuleList"),
  },
  {
    path: "/tables",
    method: "get",
    summary: "通用桌列表：使用平台桌流程、正在运行的规则模块的桌，新的在前，最多 200 张",
    description:
      "默认只列公开桌；private 只表示加入需要密码。scope=mine 仅列本人主持或当前参加的桌（含非公开），需 social.invitations-v1。access 是调用者与这张桌的关系：host 主持；member 正在参加；played 参加过（含已退出）；secrets 能看秘密；viewer 能读记录。只有公开桌允许平台 GM 旁观，曾是该桌玩家的 GM 不能看秘密。需要能力 tables.generic-v1。",
    parameters: [
      { name: "module", in: "query", schema: { type: "string" } },
      {
        name: "scope",
        in: "query",
        schema: { type: "string", enum: ["all", "mine"], default: "all" },
      },
      {
        name: "status",
        in: "query",
        schema: { type: "string", enum: ["recruiting", "active", "ended"] },
      },
    ],
    response: arr(ref("Table")),
  },
  {
    path: "/tables",
    method: "post",
    summary: "发起一张通用桌：以 GET /auth/me 的 canLaunch 为准，公开桌可设密码",
    description:
      tableVisibility +
      "若 GET /modules 的玩家卡种声明 ruleSet，须指定其中一个规则版，开桌后固定；其他模块不得传入（400 TABLE_RULE_SET，能力 tables.rule-sets-v1）。" +
      "仅当平台和模块分别声明 tables.multiclass-v1、<id>.multiclass-v1 时可选填 allowMulticlass 布尔值，开桌后固定，默认不允许兼职；其他模块请省略（400 TABLE_RULE_SET）。" +
      "可选 diceBotId 指定本人骰娘或平台骰娘，省略使用内置掷骰；需启用聊天与骰娘桥。可选 scenarioReleaseId 指定自己的同模块只读发布版，需 tables.scenario-studio-v1 和模块的 <id>.scenario-studio-v1。每桌独立从第一章开始。module 必须是使用平台通用桌流程且正在运行的规则模块（否则 400 TABLE_MODULE 或 503 TABLE_UNAVAILABLE）。发起者成为这张桌的主持人；需要授权的人用掉一项授权，否则 403 TABLE_LAUNCH_FORBIDDEN。password 4–64 字，只存哈希、从不返回。operationId 可选：同一发起者重放同一请求返回原来的桌（200）；同时到达的副本等第一份完成后返回同一张桌（等待超过约 5 秒返回 409 TABLE_BUSY）；内容不同（包括另一个密码）返回 409 TABLE_OPERATION_CONFLICT。",
    response: ref("Table"),
    status: ["201", "200"],
  },
  {
    path: "/tables/{id}",
    method: "get",
    summary: "读取一张通用桌；非公开桌仅主持人与当前参与者可读",
    response: ref("Table"),
  },
  {
    path: "/tables/{id}/join",
    method: "post",
    summary: "招募中报名为玩家；模块可以拒绝；主持人不能报名自己的桌",
    description:
      tableAdmission +
      "角色卡种的 ruleSet 必须匹配桌的规则版（400 TABLE_RULE_MISMATCH），不能在报名时指定或修改版本。" +
      "支持兼职规则的模块中，兼职卡只能加入已开启 allowMulticlass 的桌（400 TABLE_RULE_MISMATCH）。" +
      "可加 sheetId：带到这张桌的角色卡（GET /modules 里 seat 不为 none 的那种卡，必须是本人的；seat 为 required 时必填，缺少 400 TABLE_SHEET_REQUIRED，不合要求 400 TABLE_SHEET_INVALID，已作为 NPC 坐在这张桌上（例如以前主持时放上的）409 TABLE_SHEET_SEATED）。已经是玩家时原样返回。错误：409 TABLE_HOST_CANNOT_JOIN、409 TABLE_NOT_RECRUITING、403 TABLE_PASSWORD，以及模块自己的拒绝（错误码由模块定义）。平台 GM 也可以作为玩家报名，之后就看不到这张桌的秘密。",
    response: ref("Table"),
  },
  {
    path: "/tables/{id}/leave",
    method: "post",
    summary: "招募中退出；没有报名时原样返回，开始后不能退出（409 TABLE_STATUS）",
    description:
      "带来的角色卡随之离开这张桌。对这张卡正在进行的修改或动作先完成（最多等约 10 秒，否则 409 TABLE_BUSY）。",
    response: ref("Table"),
  },
  {
    path: "/tables/{id}/start",
    method: "post",
    summary: "主持人开始招募中的桌（403 TABLE_HOST_REQUIRED，409 TABLE_STATUS）",
    response: ref("Table"),
  },
  {
    path: "/tables/{id}/end",
    method: "post",
    summary: "主持人结束招募中或进行中的桌；已经接受的自由掷骰先记入记录",
    description:
      "已经接受的发言先公开，进行中的角色卡修改和动作先完成（最多等约 10 秒，否则 409 TABLE_BUSY）；结束后卡不再算在这张桌上。结束时，规则模块把桌上的每张卡（玩家带来的和主持人放上的 NPC）按当时的样子留一份，之后结束时的主持人可以通过 GET /tables/{id}/sheets 读取（能力 sheets.snapshots-v1）。",
    response: ref("Table"),
  },
  {
    path: "/tables/{id}/messages",
    method: "get",
    summary:
      "桌内聊天：文字、系统消息和本桌的掷骰按时间合在一起，旧的在前，按掷骰的可见性过滤；主持人、玩家和旁观的平台 GM 可读",
    description:
      "需要 tables.features.chat；未启用的桌返回 404 TABLE_CHAT_UNSUPPORTED。掷骰的可见性：table 能读这张桌记录的人；hosts 能看秘密的人（主持人和从未在本桌当过玩家的平台 GM）；private 只有掷骰者本人；本人总能看到自己的掷骰。before 是上一页最早一条的 id，limit 1–100（默认 50），more 表示还有更早的。按 createdAt、再按 id 排序。需要能力 tables.chat-v1。场景和阵营频道的消息和掷骰：能看秘密的人读到全部；玩家只读到发出时自己在该场景（有可见棋子）或该阵营、且现在仍在其中的，桌结束后读到自己当时在其中的全部。before 不在可读范围内时 400 TABLE_CURSOR。",
    parameters: [
      { name: "before", in: "query", schema: { type: "string", format: "uuid" } },
      { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
      ...channelQueries,
    ],
    response: obj({ items: arr(ref("TableMessage")), more: bool }, ["items", "more"]),
  },
  {
    path: "/tables/{id}/messages",
    method: "post",
    summary: "主持人或玩家在桌上发言（桌结束前）；operationId 可选，重放返回原消息",
    description:
      "自管桌在发布前复查模块的当前桌状态和座位。通用桌上，同一次写入要求桌未结束、发言人仍是主持人或玩家，之后才进入聊天并推送；被结束、退出或换主持人赶上的发言返回 409 TABLE_ENDED 或 403 TABLE_CHAT_FORBIDDEN，不会被读到。通用桌结束会先公开已接受的发言，结束后不会再出现玩家的新消息。同一 operationId 的副本返回第一份的消息，桌结束后仍能读这张桌的人也可以重放。" +
      channelField,
    response: ref("TableMessage"),
    status: ["201", "200"],
  },
  {
    path: "/tables/{id}/rolls",
    method: "get",
    summary: "本桌掷骰记录，旧的在前，可见性规则与桌内聊天和 GET /dice/rolls/{id} 相同",
    description:
      "需要 tables.features.chat。before 是上一页最早一条的 id，limit 1–100（默认 50），more 表示还有更早的。需要能力 tables.chat-v1。场景和阵营频道的消息和掷骰：能看秘密的人读到全部；玩家只读到发出时自己在该场景（有可见棋子）或该阵营、且现在仍在其中的，桌结束后读到自己当时在其中的全部。",
    parameters: [
      { name: "before", in: "query", schema: { type: "string", format: "uuid" } },
      { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
      ...channelQueries,
    ],
    response: obj({ items: arr(ref("DiceRoll")), more: bool }, ["items", "more"]),
  },
  {
    path: "/tables/{id}/sheets",
    method: "get",
    summary:
      "通用桌上的角色卡：玩家带来的和主持人放上的 NPC；主持人、玩家和旁观的平台 GM 可读，每人只看到自己能看的字段",
    description:
      "先是玩家带来的卡（报名顺序），再是 NPC（放上的顺序）。已经结束的桌：结束时的主持人（平台 GM、有授权的临时主持人、多 GM 模式下发起它的玩家）读到结束时留下的卡（snapshot 不为空，editable 和 tables 为空，之后的修改不影响它们；字段按读者在那时能看的过滤）；其他人读到空列表；在服务器能留卡之前就结束的桌对所有人都是空列表。结束时没能留下（例如数据库出错）的卡在读取时补留；补留又失败时 503 SHEET_UNAVAILABLE，稍后重试（不会因此读到空列表）。不能读这张桌的人 403 TABLE_READ_FORBIDDEN；其他模块的桌 404 TABLE_NOT_FOUND。需要能力 sheets.v1，NPC 需要 sheets.npc-seats-v1，结束后的卡需要 sheets.snapshots-v1。",
    response: arr(ref("Sheet")),
  },
  {
    path: "/tables/{id}/sheets",
    method: "post",
    summary: "主持人把自己的一张角色卡作为 NPC 放到桌上（桌结束前）；已经在桌上时原样返回",
    description:
      "NPC 卡种的 ruleSet 必须匹配桌的规则版（400 TABLE_RULE_MISMATCH）。" +
      "兼职限制与玩家入座相同（400 TABLE_RULE_MISMATCH）。" +
      "请求体为 {sheetId}：本人的、GET /modules 里 hostSeat 为 true 的那种卡（否则 400 TABLE_NPC_INVALID）。只有这张桌的主持人可以（403 TABLE_HOST_REQUIRED）。这张卡已经是这张桌的 NPC 时原样返回（桌结束后也是）；否则桌已结束 409 TABLE_STATUS，这张卡已作为玩家的卡坐在这张桌上 409 TABLE_SHEET_SEATED，每张桌最多 50 张 NPC（409 TABLE_NPC_LIMIT）。同一张卡可以同时坐在几张桌上，但在一张桌上只坐一处。NPC 的字段按 see 过滤：能看秘密的人看到 owner 和 hosts 字段，玩家只看到 table 字段。主持人可以改 NPC 的 host 字段、执行 run 为 host 或 both 的动作；卡主人在主持这张桌时也能执行 owner 动作。返回这张桌（npcs 里有这张卡）。需要能力 sheets.npc-seats-v1。",
    response: ref("Table"),
  },
  {
    path: "/tables/{id}/sheets/{sheetId}",
    method: "delete",
    summary: "主持人把一张 NPC 从桌上拿下（桌结束前）；不在桌上时原样返回",
    description:
      "这张桌的任何主持人都可以（403 TABLE_HOST_REQUIRED）。这张卡不是这张桌的 NPC 时原样返回（桌结束后也是）；否则桌已结束 409 TABLE_STATUS。对这张卡正在进行的修改和动作先完成（最多等约 10 秒，否则 409 TABLE_BUSY）。卡本身不受影响，仍属于它的主人。玩家带来的卡不能这样拿下（原样返回）。返回这张桌。需要能力 sheets.npc-seats-v1。",
    response: ref("Table"),
  },
  {
    path: "/tables/{id}/rulebooks",
    method: "get",
    summary:
      "桌内规则书（PDF 和 Markdown），先加的在前；主持人、玩家和旁观的平台 GM 可读；桌结束时服务器默认删除它们",
    description:
      "不含内容：每本给出 sha256（内容的 SHA-256）和 contentUrl（这一版内容的地址，带 ?v=sha256，响应不会再变）。客户端按 sha256 把内容存在本地，列表里的 sha256 不变就不用再下载；变了（主持人换了文件或改了文档）就按新的 contentUrl 取，旧的本地副本可以删掉。不能读这张桌的人 403 TABLE_READ_FORBIDDEN；未启用 tables.features.rulebooks 的桌 404 TABLE_RULEBOOKS_UNSUPPORTED。每张桌的规则书合计最多 100 MB（size 之和）。桌结束时服务器删除这张桌的规则书和文件（列表变空，桌频道收到 table:rulebooks）；部署设置保留时（GET /modules 的 tables.rulebooksKept 为 true）桌结束后仍可读。规则书增删改时桌频道收到 table:rulebooks，之后重新取列表。需要能力 tables.rulebooks-v1。",
    response: arr(ref("Rulebook")),
  },
  {
    path: "/tables/{id}/rulebooks/pdf",
    method: "post",
    summary: "主持人上传一本 PDF 规则书（桌结束前）；multipart file，50 MB 上限，按文件头识别 PDF",
    description:
      "title 可选，1–80 字，缺省时用文件名（去掉 .pdf）。只有这张桌的主持人可以（403 TABLE_HOST_REQUIRED），桌已结束 409 TABLE_STATUS，每张桌最多 10 本（409 RULEBOOK_LIMIT，同时上传也不会超出），合计最多 100 MB（409 RULEBOOK_STORAGE_FULL：桌上已满，或这份文件放不下，读到超出处即答）。不是 PDF 415 RULEBOOK_TYPE，超过 50 MB 413 RULEBOOK_TOO_LARGE，没有文件 400 RULEBOOK_FILE。没有操作编号：不要自动重试，先重新取列表。需要能力 tables.rulebooks-v1。",
    parameters: [
      {
        name: "title",
        in: "query",
        schema: { type: "string", maxLength: 80 },
        description: "规则书的标题；缺省用文件名。",
      },
    ],
    response: ref("Rulebook"),
    status: ["201"],
    upload: 50 * 1024 * 1024,
  },
  {
    path: "/tables/{id}/rulebooks/markdown",
    method: "post",
    summary: "主持人写一篇 Markdown 规则书（桌结束前）；正文最大 200 KB（UTF-8）",
    description:
      "请求体 {title, markdown}：title 1–80 字；markdown 按 UTF-8 不超过 200 KB（413 RULEBOOK_MARKDOWN_TOO_LARGE），换行统一为 \\n 后计算 sha256。客户端渲染时不得执行其中的 HTML：官方 Web 客户端按 CommonMark + GFM 显示，原始 HTML 当作文字，链接只放行 http、https、mailto，图片只放行 https。权限、数量和总量上限同上传 PDF。需要能力 tables.rulebooks-v1。",
    response: ref("Rulebook"),
    status: ["201"],
  },
  {
    path: "/tables/{id}/rulebooks/{rulebookId}",
    method: "patch",
    summary: "主持人改规则书的标题，或改 Markdown 规则书的正文（桌结束前）",
    description:
      "请求体 {title?, markdown?, version?}，title 和 markdown 至少一个。markdown 只用于 Markdown 规则书（PDF 400 RULEBOOK_KIND，换文件用 PUT …/file）。version 可选：与当前版本不同 409 RULEBOOK_VERSION。改了正文 sha256 随之改变；新正文使这张桌超过 100 MB 时 409 RULEBOOK_STORAGE_FULL。需要能力 tables.rulebooks-v1。",
    response: ref("Rulebook"),
  },
  {
    path: "/tables/{id}/rulebooks/{rulebookId}",
    method: "delete",
    summary: "主持人删除一本规则书；桌结束后也可以",
    description:
      "只有这张桌的主持人可以（403 TABLE_HOST_REQUIRED）；没有这本 404 RULEBOOK_NOT_FOUND。需要能力 tables.rulebooks-v1。",
    response: obj({ deleted: bool }, ["deleted"]),
  },
  {
    path: "/tables/{id}/rulebooks/{rulebookId}/file",
    method: "put",
    summary:
      "主持人换掉 PDF 规则书的文件（桌结束前）；multipart file，50 MB 上限；sha256 和 contentUrl 随之改变",
    description:
      "只用于 PDF 规则书（Markdown 400 RULEBOOK_KIND）。权限、文件检查和总量上限同上传（新文件代替旧文件计入总量）。上传期间桌已结束或不再是主持人时不换（409 TABLE_STATUS / 403 TABLE_HOST_REQUIRED）。旧文件删除，旧的 contentUrl 之后答 409 RULEBOOK_STALE。需要能力 tables.rulebooks-v1。",
    response: ref("Rulebook"),
    upload: 50 * 1024 * 1024,
  },
  {
    path: "/tables/{id}/rulebooks/{rulebookId}/content",
    method: "get",
    summary: "规则书的内容：PDF 或 Markdown 原文；带 ?v=sha256 时响应不会再变，可以一直缓存",
    description:
      "权限同 GET /tables/{id}/rulebooks。v 是列表给的 sha256：与当前内容一致时 Cache-Control: private, max-age=31536000, immutable；不一致 409 RULEBOOK_STALE（重新取列表）。不带 v 时返回当前内容，Cache-Control: private, no-cache。ETag 是带引号的 sha256，If-None-Match 相同时 304。带 X-Content-Type-Options: nosniff 和 Content-Security-Policy: sandbox。需要能力 tables.rulebooks-v1。",
    parameters: [
      {
        name: "v",
        in: "query",
        schema: { type: "string", pattern: "^[0-9a-f]{64}$" },
        description: "列表给出的 sha256。",
      },
    ],
    rawResponse: {
      description: "The rulebook's content; never JSON. Bearer header required.",
      content: {
        "application/pdf": { schema: { type: "string", format: "binary" } },
        "text/markdown": { schema: { type: "string" } },
      },
      headers: {
        ETag: { schema: { type: "string" } },
        "Cache-Control": { schema: { type: "string" } },
      },
    },
  },
  {
    path: "/tokens",
    method: "get",
    summary: "本账号的沙盘棋子目录：生成的棋子（最多 50 个）和上传的精灵图（最多 10 个），新的在前",
    description:
      "items 不含上传图片的内容：上传的棋子给出 sha256 和 imageUrl（这一版图片的地址，带 ?v=sha256，响应不会再变），客户端按 sha256 保存，列表里的 sha256 不变就不用再下载。生成的棋子给出 recipe（角色生成器的配方），客户端按配方绘制。counts 是两类各已保存的数量，limits 是上限（两类互不占用）。只能读自己的目录。需要能力 tokens.library-v1。",
    response: ref("TokenLibrary"),
  },
  {
    path: "/tokens",
    method: "post",
    summary: "把一个棋子存进自己的目录：生成器的配方或上传的 PNG 精灵图",
    description:
      "请求体 {kind, name, sprite}：kind 为 generated 时 sprite 是配方（lpc1:… 或 mini1:…，配方无效 400 TOKEN_SPRITE）；为 uploaded 时 sprite 是 data:image/png;base64 的 PNG，尺寸须为 96×160 或 192×320（每帧 32 或 64 像素，三列五行：正面、向左、向右、背面，第五行中间是倒地帧；否则 400 TOKEN_SPRITE），最大 300 KB（413 TOKEN_TOO_LARGE）。name 1–40 字。生成的最多 50 个、上传的最多 10 个，互不占用，满了 409 TOKEN_LIMIT（同时保存也不会超出）。存下的 sprite 可以直接用于战棋的 design 操作。需要能力 tokens.library-v1。",
    response: ref("TokenItem"),
    status: ["201"],
  },
  {
    path: "/tokens/{tokenId}",
    method: "patch",
    summary: "改目录里一个棋子的名字，或换它的配方或精灵图",
    description:
      "请求体 {name?, sprite?, version?}，name 和 sprite 至少一个。sprite 须与棋子的种类一致（生成的换配方，上传的换 PNG，否则 400 TOKEN_KIND），检查同新建。version 可选：与当前版本不同 409 TOKEN_VERSION。换了 PNG 后 sha256 和 imageUrl 随之改变，旧的 imageUrl 之后答 409 TOKEN_STALE。不是自己的或不存在 404 TOKEN_NOT_FOUND。需要能力 tokens.library-v1。",
    response: ref("TokenItem"),
  },
  {
    path: "/tokens/{tokenId}",
    method: "delete",
    summary: "从自己的目录删掉一个棋子；已用在战棋里的形象不受影响",
    description:
      "不是自己的或不存在 404 TOKEN_NOT_FOUND。战棋里的棋子形象是保存时的副本，删掉目录里的棋子不会改变它。需要能力 tokens.library-v1。",
    response: obj({ deleted: bool }, ["deleted"]),
  },
  {
    path: "/tokens/{tokenId}/image",
    method: "get",
    summary: "上传棋子的 PNG 精灵图；带 ?v=sha256 时响应不会再变，可以一直缓存",
    description:
      "只能读自己的目录；生成的棋子没有图片（404 TOKEN_NOT_FOUND）。v 是列表给的 sha256：与当前图片一致时 Cache-Control: private, max-age=31536000, immutable；不一致 409 TOKEN_STALE（重新取列表）。不带 v 时返回当前图片，Cache-Control: private, no-cache。ETag 是带引号的 sha256，If-None-Match 相同时 304。需要能力 tokens.library-v1。",
    parameters: [
      {
        name: "v",
        in: "query",
        schema: { type: "string", pattern: "^[0-9a-f]{64}$" },
        description: "列表给出的 sha256。",
      },
    ],
    rawResponse: {
      description: "The token's PNG sprite sheet; never JSON. Bearer header required.",
      content: { "image/png": { schema: { type: "string", format: "binary" } } },
      headers: {
        ETag: { schema: { type: "string" } },
        "Cache-Control": { schema: { type: "string" } },
      },
    },
  },
  {
    path: "/tables/{id}/tactical",
    method: "get",
    summary: "按本桌身份、所在场景和视野读取战棋",
    description:
      "需要 tables.tactical-v1 和模块 tables.features.tacticalMap。主持读取全部场景，玩家只读取其所控制棋子所在场景。招募期间不向玩家发送地图。table:tactical 通知及重连后重新读取。",
    response: ref("TacticalView"),
  },
  {
    path: "/tables/{id}/chapter-maps",
    method: "get",
    summary: "现任主持预览本章可部署或恢复的地图和原桌手工图",
    description:
      "需 tables.chapter-maps-v1 和模块 <id>.chapter-maps-v1。仅已绑定、开场且仍在进行中的桌；progress 是阅读章版本，version 是活动图版本，revision 是事件版本。只列当前章含模板的资源，null 表示原桌。slots 为待指定的本桌玩家卡位。",
    response: ref("ChapterMaps"),
  },
  {
    path: "/tables/{id}/chapter-maps",
    method: "post",
    summary: "主持确认保存活动图、暂停未完演出，再切入目标图",
    description:
      "保持阅读章不动。使用预览的三个版本、resourceId、每个待绑定位置对应的不同玩家卡及 confirm:true。原图按桌、冻结版、章和资源独立保存；折返不重播，需手动续播。战斗期间不可切换。409 或结果不明先重新预览，不能自动重发。",
    response: ref("ChapterMaps"),
  },
  {
    path: "/tables/{id}/tactical-setup",
    method: "put",
    summary: "招募中一次安装地图、事件、变量和本桌玩家角色位",
    description:
      "需要 tables.tactical-setup-v1 和模块 tables.features.tacticalMap，仅招募中主持可用。显式确认后提交本桌地图 version、事件 revision、bindings，及二选一的 setup 或本桌只读剧本当前章的地图 resourceId（需要 tables.scenario-resources-v1 和模块的 <id>.scenario-studio-v1）。每个角色位绑定一张不同的本桌玩家卡，不传账号。校验通过后一次替换场景、部署、探索、事件和变量，启用沙盘并返回主持视图；版本冲突 409 TACTICAL_VERSION 或 TACTICAL_EVENT_VERSION，须先重读。不会修改源稿或角色卡。",
    response: ref("TacticalView"),
  },
  {
    path: "/tables/{id}/tactical-variables",
    method: "get",
    summary: "读取本桌主持人可见的地图与全局变量",
    description:
      "需要 tables.tactical-events-v1 和模块 tables.features.tacticalMap。仅主持人可读，返回变量定义、初始值、持久化运行值、沙盘回合数与按桌 UTC 偏移计算的当前时间。玩家接口不包含变量表。",
    response: ref("TacticalVariables"),
  },
  {
    path: "/tables/{id}/tactical-variables",
    method: "put",
    summary: "设置招募阶段的本桌变量定义与时区偏移",
    description:
      "仅本桌主持人可在招募阶段设置。revision 与事件定义共享。修改后变量运行值从新定义的初始值重置，事件开始触发后配置锁定。",
    response: ref("TacticalVariables"),
  },
  {
    path: "/tables/{id}/tactical-events",
    method: "get",
    summary: "按本桌身份读取已触发事件与步骤进度",
    description:
      "需要 tables.tactical-events-v1 和模块 tables.features.tacticalMap。主持读取定义、变量与进度。玩家须同时满足触发时的受众白名单与当前成员、场景及阵营限制，只从 currentStep 读取当前对白；steps 保留为空数组，不重放已结束或跳过的台词。重连时重读本接口及 tactical，不重放动画。",
    response: ref("TacticalEvents"),
  },
  {
    path: "/tables/{id}/tactical-events",
    method: "put",
    summary: "设置招募阶段的本桌事件定义",
    description:
      "仅本桌主持人可在招募阶段设置，revision 使用 GET 读取的值；有事件触发后配置锁定。触发条件为 manual、teleport、enter_scene、enter_zone 和沙盘 round。变量定义通过独立的 tactical-variables 接口维护。manage.exhaust=true 仅在模块 policy.exhaust=true 且非自由回合时可用，清零当轮沙盘移动额度，不修改角色卡。",
    response: ref("TacticalEvents"),
  },
  {
    path: "/tables/{id}/tactical-events/preview",
    method: "post",
    summary: "在内存副本中预演一次沙盘操作与事件匹配",
    description:
      "仅本桌主持人可用。按当前 version 应用一次战棋操作并计算触发结果，返回预演视图，不保存地图或事件状态，也不执行模块真实状态动作。",
    response: ref("TacticalEventPreview"),
  },
  {
    path: "/tables/{id}/tactical-events/{eventId}/trigger",
    method: "post",
    summary: "由主持人手动触发事件条件",
    description:
      "仅进行中的本桌主持人可触发定义为 manual 的条件。相同事件条件重复提交不会重复触发。真实状态动作使用稳定幂等键交由规则模块执行。",
    response: ref("TacticalEvents"),
  },
  {
    path: "/tables/{id}/tactical-events/{eventId}/control",
    method: "post",
    summary: "暂停、恢复、推进或跳过事件演出",
    description:
      "仅进行中的本桌主持人可控制。使用当前 revision；pause 暂停，resume 继续，advance 推进当前对白，skip 跳过演出，仍按序结算待执行的沙盘、变量与规则模块状态动作。",
    response: ref("TacticalEvents"),
  },
  {
    path: "/tables/{id}/channels",
    method: "get",
    summary:
      "本桌现在能用的场景和阵营频道：主持人看到全部场景、有玩家的阵营和各自的玩家，玩家只看到自己所在的",
    description:
      "沙盘设置里打开场景聊天（settings.sceneChat，默认关闭）且桌正在进行时 sceneChat 为 true，可以在发言、掷骰和角色卡动作里带 scene。此时若玩家分属至少两个阵营，factionChat 也为 true，可以带 faction；只有一个阵营有玩家时没有阵营频道。玩家的阵营是自己角色的棋子所属的阵营（棋子被隐藏也算），只操控他人交给的棋子时按那些棋子算。不能读这张桌的人 403 TABLE_READ_FORBIDDEN；没有沙盘的桌返回 false 和空列表；开关关闭后 scenes 仍列出现在能读的场景，但不能往里发，factions 为空。收到 table:tactical、（重新）加入桌频道后重新读取：玩家的场景或阵营变化后，丢掉手里已不可读的消息，再读取记录。需要能力 tables.scene-chat-v1。",
    rawResponse: {
      ...dataResponse(ref("SceneChannels")),
      headers: {
        "X-Channel-Scope": {
          description: "当前章图的可选频道范围标记。变化或消失时清除旧频道缓存。",
          schema: { type: "string" },
        },
      },
    },
  },
  {
    path: "/tables/{id}/tactical",
    method: "post",
    summary: "提交一次战棋操作",
    description:
      "提交 version 和 action，返回操作后的个人视图。过期版本返回 409 TACTICAL_VERSION，重新读取后再操作。结束后只读。棋子外观（publish 的 pawns[].sprite 和 design 的 sprite）可以是生成器配方 lpc1:…、mini1:…，或内置素材包 AgencyOS-64px 的配方 pack1:agencyos-64px:…（需要能力 tables.pack-pawns-v1），design 还可以提交 PNG 精灵图。pack1 配方写错或用了其他素材包时 409 TACTICAL_RULE，写法见 docs/tactical-map.zh-CN.md。",
    response: ref("TacticalView"),
  },
  {
    path: "/tables/{id}/board",
    method: "get",
    summary:
      "桌内线索板：不带 since 时是整块板；带 since 时是那之后的变化。主持人、玩家和旁观的平台 GM 可读，桌结束后也可读",
    description:
      "返回 BoardChange。seq 是这块板最后一次变化的编号（从 1 起，每次变化加一；还没画过时为 0）。不带 since、since 早于最近一次清空、或大于当前 seq 时 reset 为 true，objects 是板上全部对象（先丢掉手里的）。否则 reset 为 false，objects 是编号大于 since 的变化写下的对象（现在的样子），deleted 是那之后删掉的对象 id。坐标范围 -1000 到 1000（x 向右、y 向下），默认视图以 (0,0) 为中心。不能读这张桌的人 403 TABLE_READ_FORBIDDEN；未启用 tables.features.board 的桌 404 TABLE_BOARD_UNSUPPORTED。需要能力 tables.board-v1。",
    parameters: [
      {
        name: "since",
        in: "query",
        schema: { type: "integer", minimum: 0 },
        description: "你手里的 seq：只要那之后的变化。",
      },
    ],
    response: ref("BoardChange"),
  },
  {
    path: "/tables/{id}/board/ops",
    method: "post",
    summary:
      "在线索板上画、改、擦、删：一批操作（put 放上或整个替换、patch 改几个字段、erase 擦掉一部分、delete 删除、restore 放回删掉的对象）按顺序应用，得到下一个编号",
    description:
      "请求体 {ops}，1–200 个操作。put {op:'put', object}：object 是一个完整的对象（id 为 UUID，kind 为 stroke、rect、arrow、text、card、link），没有就放上，有就整个替换。线索卡标题单行最多 80 字符，正文最多 1000 字符。" +
      "仅 put 可在 object 外加 onlyIfAbsent:true（需 tables.board-put-once-v1）：只新增，不覆盖或复活。已存在的同 ID 拒绝 BOARD_OBJECT_EXISTS，已删或成功只新增后又清空的 ID 拒绝 BOARD_OBJECT_NOT_FOUND，优先于板满。丢响应时重读板并检查，不自动重发或 restore。" +
      "patch {op:'patch', id, set}：改几个字段（x、y、w、h、dx、dy、text、size、title、body、color、width、fill、erase），改后的对象仍须合乎它的种类；erase {op:'erase', id, paths}：橡皮擦过的地方，把 paths（每条 {w, p}：橡皮宽度和相对对象 (x, y) 的 [dx, dy] 点）加到笔迹、方框、箭头或文字的 erase 上，客户端按圆头圆角、宽 w 的线遮住其下的部分，随对象移动；线索卡和红线不能擦（BOARD_KIND），只能整个删除；每个对象最多 64 条、合计 2000 个点（BOARD_ERASE_LIMIT）；patch 的 erase 给出全部路径（撤销用，空列表表示不再擦）；delete {op:'delete', id}：删除，已经不在的当作已删；restore {op:'restore', object}：把删掉的对象按 object 放回（撤销用），作者不变，只有它的作者和主持人可以；对还在的对象等同普通 put，从没有过（或已清空）的 BOARD_OBJECT_NOT_FOUND。删除线索卡时连在它上面的红线一起删除（不论谁拉的）。" +
      "主持人和玩家可以画（旁观的平台 GM 403 BOARD_WRITE_FORBIDDEN）；桌结束后 409 TABLE_STATUS；主持人锁定线索板时只有主持人可以（409 BOARD_LOCKED）。不能应用的操作被跳过，HTTP 200 写在 rejected 里（index、id、code、message），其余照常应用：BOARD_NOT_OWNER（只能改删自己放的对象，主持人可以改删全部）、BOARD_OBJECT_NOT_FOUND（没有或已删除；删掉的对象 put 不能放回，用 restore）、BOARD_KIND（不能改变种类）、BOARD_INVALID（patch 后不合规）、BOARD_OUT_OF_RANGE（超出 -1000..1000）、BOARD_FULL（每块板最多 3000 个存活对象）、BOARD_LINK_TARGET（红线两端必须是两张不同的线索卡）、BOARD_ERASE_LIMIT（擦得太碎，请整个删除）。全部跳过时 seq 不变、objects 和 deleted 为空、不推送。应用了的变化推送 table:board 给整个桌频道。普通 put、patch、delete、restore 重复发送结果相同；erase 重发会把同样的路径再加一次（看起来不变，但占用上限）。约 5 秒拿不到线索板时 409 BOARD_BUSY（稍后重试）。需要能力 tables.board-v1。",
    response: ref("BoardOpsResult"),
  },
  {
    path: "/tables/{id}/board/lock",
    method: "put",
    summary: "主持人锁定或解锁线索板（桌结束前）：锁定时只有主持人可以修改",
    description:
      "请求体 {locked}。只有这张桌的主持人可以（403 TABLE_HOST_REQUIRED），桌已结束 409 TABLE_STATUS。算一次变化：seq 加一并推送 table:board（objects、deleted 为空）。需要能力 tables.board-v1。",
    response: ref("BoardChange"),
  },
  {
    path: "/tables/{id}/board",
    method: "delete",
    summary: "主持人清空线索板；桌结束后也可以",
    description:
      "删除板上的全部对象，算一次变化（reset 为 true）并推送 table:board；之前的编号之后再用 since 读取会得到 reset。已成功只新增的 ID 仍防止 onlyIfAbsent 重放，不计入板上对象数，不影响普通 put。只有这张桌的主持人可以（403 TABLE_HOST_REQUIRED）。需要能力 tables.board-v1。",
    response: ref("BoardChange"),
  },
  {
    path: "/tables/{id}/music",
    method: "get",
    summary: "桌音乐：当前播放摘要，不含队列或音源",
    description:
      musicAccess +
      "招募时不可读，结算或结束后只读停播摘要。先复核席位、桌状态和授权，再比较版本；仅版本相同返回 {unchanged:true,version}，否则返回与 table:music 相同的完整摘要。position 为秒，startedAt 为 UTC 起播锚点或 null。",
    parameters: [
      {
        name: "since",
        in: "query",
        schema: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
        description: "已持有的音乐 version，非 queueVersion。",
      },
    ],
    rawResponse: musicResponse("TableMusicState"),
  },
  {
    path: "/tables/{id}/music/queue",
    method: "get",
    summary: "桌音乐：主持人按需读取管理队列",
    description: musicHost + "仅展开时首次读取或 queueVersion 变化时刷新；曲目只含桌内 ID 和标题。",
    rawResponse: musicResponse("TableMusicQueue"),
  },
  {
    path: "/tables/{id}/music/netease",
    method: "post",
    summary: "桌音乐：主持人预览网易云单曲、歌单或搜索结果",
    description:
      musicHost +
      "另需能力 tables.music-netease-v1。input 去除首尾空白后，song、playlist 为 1～500 字，search 为 1～100 字。只读元数据，不返回音源或授予播放权。最多返回 100 首，truncated 表示结果被截断，duration 为秒或 null，inQueue 对应本次 queueVersion。" +
      "确认后 PATCH /tables/{id}/music，使用 action:import、1～30 个网易云歌曲字符串编号 ids、当前音乐 version（非 queueVersion）和 operationId。400 TABLE_MUSIC_REFERENCE；429 TABLE_MUSIC_RATE。",
    schema: musicNeteaseSchema,
    rawResponse: musicResponse("TableMusicNetease"),
  },
  {
    path: "/tables/{id}/music",
    method: "patch",
    summary: "桌音乐：添加、移除、选曲、播放、暂停或设置循环",
    description:
      musicWrite +
      "add 使用支持的曲目引用，不接收任意音源或请求头。library:数字编号需要 tables.music-library-v1 且曲目存在于管理员曲库。400 TABLE_MUSIC_REFERENCE、TABLE_MUSIC_CAP（最多 30 首）、TABLE_MUSIC_SELECTION 或 TABLE_MUSIC_LOOP；404 TABLE_MUSIC_TRACK；409 TABLE_MUSIC_DUPLICATE。",
    rawResponse: musicResponse("TableMusicReceipt"),
  },
  {
    path: "/tables/{id}/music/tracks/{trackId}/source",
    method: "get",
    summary: "桌音乐：为当前听众取得正在播放曲目的 HTTPS 直连地址（公开曲库地址不自动过期）",
    description:
      musicAccess +
      "仅进行中的当前播放项。返回前复核状态与独立许可；不代理音频，不转发他人账号权益。无许可 403 TABLE_MUSIC_DENIED，曲目不存在 404 TABLE_MUSIC_TRACK，已切歌或暂停 409 TABLE_MUSIC_CURRENT。每分钟最多 30 次，429 时退避。",
    rawResponse: musicResponse("TableMusicSource"),
  },
  {
    path: "/tables/{id}/music/binding",
    method: "get",
    summary: "桌音乐：查看本桌与本人账号的关联",
    description: musicHost + "只返回本人的关联；未关联时 provider 和 scope 均为 null。",
    rawResponse: musicResponse("TableMusicBinding"),
  },
  {
    path: "/tables/{id}/music/binding",
    method: "patch",
    summary: "桌音乐：明确关联或解除本桌与本人音乐账号的关系",
    description:
      musicWrite +
      "bind 仅允许本人已连接的提供方，范围 catalog 只用于曲目元数据，不授予整桌播放权。账号不可用 409 TABLE_MUSIC_ACCOUNT。unbind 无需提供方在线，不影响其他桌。",
    rawResponse: musicResponse("TableMusicReceipt"),
  },
  {
    path: "/me/music/accounts",
    method: "get",
    summary: "音乐账号：仅本人可见的提供方状态及关联桌 ID",
    description:
      "需要能力 tables.music-v1，无需主持资格。不返回凭据，不提供通用登录入口。cleanup-only 表示只能清理旧登录；第三方登录过期不影响平台会话。",
    rawResponse: musicResponse("MusicAccounts"),
  },
  {
    path: "/me/music/accounts/{provider}",
    method: "delete",
    summary: "音乐账号：撤销本人指定提供方的全部桌关联并移除本人登录",
    description:
      "需要能力 tables.music-v1，无需主持资格或上游在线。重复清理仍返回 {removed:true}。",
    rawResponse: musicResponse("MusicAccountRemoved"),
  },
  {
    path: "/sheets",
    method: "get",
    summary: "本人的角色卡，新的在前；module 只列这个模块的（不运行的模块的卡不列出）",
    description:
      "module 不是声明了角色卡的模块时 400 SHEET_MODULE，模块未运行时 503 SHEET_UNAVAILABLE。卡面怎么画见 GET /modules 的 sheets。卡由各自的规则模块保存（SDK 0.3.0 起）。需要能力 sheets.v1。",
    parameters: [{ name: "module", in: "query", schema: { type: "string" } }],
    response: arr(ref("Sheet")),
  },
  {
    path: "/sheets",
    method: "post",
    summary: "新建一张本人的角色卡：模块声明的一种卡，values 按声明的类型检查，其余取默认值",
    description:
      "kind 是 GET /modules 里该模块 sheets.kinds 的 id（否则 400 SHEET_KIND）。values 只能含这种卡存储的字段（计算值和未声明的字段 400 VALIDATION_ERROR），而且只能是卡主之后也能改的字段（edit 为 owner 或 both；主持人和模块的字段 403 SHEET_FIELD_FORBIDDEN，它们从默认值开始）；列表的行没有 id 时由服务器生成。计算值由模块算出（失败 500 SHEET_COMPUTE_FAILED）。每人每种卡最多 limit 张（409 SHEET_LIMIT，同时创建也不会超出）。operationId 可选：同一请求重放返回原来的卡（200），内容不同 409 SHEET_OPERATION_CONFLICT；编号在每个模块内各自唯一（契约 1.15.0 起，不同模块用同一个编号不再冲突）。",
    response: ref("Sheet"),
    status: ["201", "200"],
  },
  {
    path: "/sheets/{id}",
    method: "get",
    summary: "读取一张角色卡：卡的主人，或能读它所在的某张桌的人；看不到时与不存在一样返回 404",
    description:
      "values 只含读者能看的字段（see：table 主人和能读所在桌的人；owner 主人和能看所在桌秘密的人；hosts 只有能看秘密的人，即主持人和从未在那张桌当过玩家的平台 GM）；editable 是读者现在能改的存储字段；tables 是卡所在、尚未结束的通用桌（seat 说明卡是玩家带来的还是主持人放上的 NPC），actions 是读者现在能在那张桌上执行的动作；snapshot 为 null。卡所属的模块已安装但未运行时 503 SHEET_UNAVAILABLE；已不再安装的模块的卡 404 SHEET_NOT_FOUND。需要能力 sheets.v1。",
    response: ref("Sheet"),
  },
  {
    path: "/sheets/{id}",
    method: "patch",
    summary:
      "修改角色卡：主人改 edit 为 owner、both 的字段和名称；卡所在桌的主持人改 edit 为 host、both 的字段",
    description:
      "values 只含要改的字段，按类型检查；列表整体替换。不能改的字段 403 SHEET_FIELD_FORBIDDEN，看不到这张卡 404 SHEET_NOT_FOUND。version 可选：与卡当前版本不同 409 SHEET_VERSION。主持人的修改先在桌上登记（桌未结束、他仍主持、卡仍在桌上），桌的结束、该玩家退出、NPC 被拿下和换主持人都会等它完成。修改后重新计算计算值，并推送 sheet:changed。需要能力 sheets.v1。",
    response: ref("Sheet"),
  },
  {
    path: "/sheets/{id}/actions/{action}",
    method: "post",
    summary:
      "在卡所在的一张通用桌上执行卡上的动作：规则模块决定掷什么骰、结果意味着什么，掷骰与说明进入该桌聊天",
    description:
      "tableId 是卡所在、未结束的桌（否则 409 SHEET_NOT_AT_TABLE）。执行者是动作允许的人：卡的主人（以玩家身份坐在这张桌，或卡是 NPC 而主人主持这张桌）或这张桌的主持人（否则 403 SHEET_ACTION_FORBIDDEN）；activeOnly 的动作在桌开始前 409 SHEET_ACTION_INACTIVE。动作带 list 时 item 是该列表一行的 id（否则 400 SHEET_ACTION_ITEM）。params 按声明的类型检查，缺的取默认值。模块可以用自己的错误码拒绝；模块出错 500 SHEET_ACTION_FAILED。动作先在桌上登记，桌的结束等它完成，所以它的掷骰和消息都在结束之前。返回这次动作的掷骰和系统消息。没有操作编号：不要自动重试，否则会重新掷骰。需要能力 sheets.v1。" +
      channelField,
    response: ref("SheetActionResult"),
    status: ["201"],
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
    response: ref("Character"),
  },
  {
    path: "/characters/me/qa/spend",
    method: "post",
    summary: "玩家原子消耗 QA；operationId 支持幂等重试",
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
    response: ref("Report"),
  },
  {
    path: "/missions/{id}/reports/{playerId}/review",
    method: "patch",
    summary: "总经理：审核指定参与者报告",
    response: ref("Report"),
  },
  {
    path: "/missions/{id}/finalize",
    method: "post",
    summary: "本任务总经理：统一结果与报告质量，一次结算全员并归档",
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
    response: ref("Message"),
    status: ["201"],
  },
  {
    path: "/rooms/{id}/rolls",
    method: "post",
    summary: "服务端安全随机 6d4，记录原始结果与基础力竭",
    description:
      "异常能力用途必须选择本人的 abilityId 并填写非空 label；相关素质从当前角色卡读取，可附 quality 进行变更校验。记录保存能力名称、素质和用途快照。现实改写请求须选择 quality；直接冲突不使用素质。相关素质零 QA、角色额外力竭和本次确认力竭会计入。",
    response: ref("Message"),
    status: ["201"],
  },
  {
    path: "/rooms/{id}/rolls/{rollId}/adjust",
    method: "post",
    summary: "掷骰特工消耗 1 点相关素质 QA，将一枚非 3 骰改为 3",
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
    response: ref("Character"),
  },
  {
    path: "/gm/characters/{id}/work-life/time",
    method: "post",
    summary: "总经理分配员工当前可花幕间时间",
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
// The bundled modules' contracts add only request schemas so far; their operations are listed
// above. Other modules' operations are added by contractFor.
const contracts = await Promise.all(bundledModules.map(async (m) => (await m.contract?.()) ?? {}));
const requestSchemas = requestSchemasOf(contracts);
// Their Socket.IO events, each named {id}:… after its module.
const events: Record<string, Schema> = {};
bundledModules.forEach((module, i) => {
  for (const [name, schema] of Object.entries(contracts[i].events ?? {})) {
    if (!name.startsWith(module.id + ":") || Object.hasOwn(events, name))
      throw new Error(`Module ${module.id} declares the event ${name} twice or unprefixed`);
    events[name] = schema;
  }
});
// Triangle Agency's routes moved under /ta (contract 1.8.0). Each stays listed above at its
// old path, published deprecated until its sunset, and is published again at its new path
// after all the others, with the same declaration and request body.
const successors: RouteContract[] = [];
for (const route of entries) {
  const moved = movedTo(bundledModules, route.path);
  if (!moved) continue;
  successors.push({ ...route, path: moved.path });
  const old = route.method.toUpperCase() + " " + route.path;
  if (requestSchemas[old])
    requestSchemas[route.method.toUpperCase() + " " + moved.path] = requestSchemas[old];
}
const routes = new Map<string, RouteContract>();
for (const route of [...entries, ...successors]) {
  if (
    communicationsPath(route.path) ||
    (route.path.startsWith("/ta/") && !route.path.startsWith("/ta/branches"))
  )
    route.parameters = [
      ...(route.parameters ?? []),
      {
        name: "X-TA-Branch",
        in: "header",
        schema: str,
        description: "Company id. Omit for headquarters (hq). Membership required.",
      },
    ];
  const key = route.method.toUpperCase() + " " + route.path;
  if (routes.has(key)) throw new Error("Operation declared twice: " + key);
  routes.set(key, route);
}
const paths: Record<string, Record<string, unknown>> = {};
for (const route of entries)
  (paths[route.path] ??= {})[route.method] = operationOf(
    route,
    movedTo(bundledModules, route.path),
  );
for (const route of successors) (paths[route.path] ??= {})[route.method] = operationOf(route);

/** The published contract: the platform's and the bundled modules' operations. */
export const openapi = completeContract(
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
    requestSchemas,
    schemas: {
      ...responseSchemasFor(offlineModules(bundledModules)),
      ...bridgeContract.schemas,
      ...scenarioSchemas,
      ...socialSchemas,
    },
    offlineModules: offlineModules(bundledModules),
    events,
  },
);
/** The contract for a server running `modules` instead of the bundled ones. */
export const buildContract = (modules: readonly AnyModule[]) => contractFor(openapi, modules);
