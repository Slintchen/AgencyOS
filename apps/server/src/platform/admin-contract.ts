import { z } from "zod";
import { registerSchema } from "./accounts.js";
import { registrationPolicyResponse, registrationPolicyUpdate } from "./registration-contract.js";
import { arr, bool, date, en, int, nullable, obj, str, uuid, type Schema } from "../sdk/schema.js";
import type { RouteContract } from "../sdk/index.js";

const confirmation = z.string().min(1).max(128);
export const createGm = registerSchema
  .omit({ code: true, humanToken: true })
  .extend({ currentPassword: confirmation })
  .strict();
export const resetAccount = z
  .object({
    currentPassword: confirmation,
    temporaryPassword: z.string().min(10).max(128).optional(),
  })
  .strict();
export const policyUpdate = z.object({ policy: z.enum(["default", "peers", "gm"]) }).strict();
export const mailUpdate = z
  .object({
    currentPassword: confirmation,
    host: z
      .string()
      .trim()
      .toLowerCase()
      .max(253)
      .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/),
    port: z.number().int().min(1).max(65535),
    secure: z.boolean(),
    from: z.email().max(254),
    username: z
      .string()
      .trim()
      .min(1)
      .max(254)
      .regex(/^[^\r\n\0]+$/),
    password: z.string().min(1).max(512).optional(),
    enabled: z.boolean(),
  })
  .strict();
export const accountsQuery = z
  .object({
    q: z.string().trim().max(100).default(""),
    role: z.enum(["gm", "player"]).optional(),
    offset: z.coerce.number().int().min(0).max(10000000).default(0),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict();
export const sdkConfirm = z
  .object({
    previewId: z.uuid(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    trustServerCode: z.literal(true),
    trustWeb: z.literal(true).optional(),
    upgradeFrom: z
      .string()
      .max(32)
      .regex(/^\d+\.\d+\.\d+$/)
      .optional(),
    currentPassword: confirmation,
  })
  .strict();
export const sharingSchema = z.object({ sharing: z.boolean() }).strict();
export const cloudPolicy = z
  .object({ enabled: z.boolean(), quotaMiB: z.number().int().min(1).max(10240).optional() })
  .strict();
export const cloudWrite = z
  .object({
    revision: z.number().int().min(0).max(2147483646),
    payload: z
      .string()
      .min(1)
      .max(12 * 1024 * 1024),
  })
  .strict();
export const adminRequests = {
  "PUT /admin/cloud-storage": cloudPolicy,
  "PUT /cloud/{kind}": cloudWrite,
  "PUT /admin/character-packs/sharing": sharingSchema,
  "POST /admin/modules/confirm": sdkConfirm,
  "POST /admin/gms": createGm,
  "POST /admin/users/{id}/password": resetAccount,
  "PUT /admin/hosting/{id}": policyUpdate,
  "PUT /admin/registration-policy": registrationPolicyUpdate,
  "PUT /admin/smtp": mailUpdate,
};
const all = (fields: Record<string, Schema>) => obj(fields, Object.keys(fields));
const user = all({
  id: uuid,
  displayName: str,
  email: str,
  role: en("player", "gm"),
  createdAt: date,
  temporaryPasswordUntil: nullable(date),
});
const smtp = all({
  host: str,
  port: int,
  from: str,
  username: str,
  secure: bool,
  enabled: bool,
  hasPassword: bool,
});
const policy = all({
  id: str,
  name: str,
  policy: en("default", "peers", "gm"),
  enabled: bool,
  installed: bool,
});
const charPack = all({
  format: en("AgencyOS", "RPG Maker"),
  id: str,
  name: str,
  author: str,
  license: str,
  redistributable: bool,
  art: en("pixel", "painted"),
  size: int,
  sha256: str,
});
export const adminRoutes: RouteContract[] = [
  {
    method: "put",
    path: "/admin/cloud-storage",
    summary: "平台 GM 启停剧本书架云存储，设置每人配额（MiB，默认 50）",
    response: all({ enabled: bool, quotaMiB: int }),
  },
  {
    method: "get",
    path: "/cloud/{kind}",
    summary: "读取本人 studio 或 map 工程快照，未启用时不返回数据",
    response: all({
      enabled: bool,
      revision: int,
      payload: nullable(str),
      updatedAt: nullable(date),
    }),
  },
  {
    method: "put",
    path: "/cloud/{kind}",
    summary: "旧版快照已停止写入，请通过书架上传完整剧本",
    response: all({ revision: int, updatedAt: date }),
  },
  {
    method: "get",
    path: "/character-packs",
    summary: "角色素材包目录（含内置 AgencyOS-64px）与分享开关（默认关闭）；个人包不经服务器",
    response: all({ sharing: bool, items: arr(charPack) }),
  },
  {
    method: "get",
    path: "/character-packs/{id}",
    summary: "按需读取内置或平台 GM 发布的角色素材包",
    rawResponse: {
      description: "ZIP with root manifest.json and PNG layers",
      content: { "application/zip": { schema: { type: "string", format: "binary" } } },
    },
  },
  {
    method: "post",
    path: "/admin/character-packs",
    summary: "平台 GM：发布角色素材包",
    description:
      "根目录 manifest.json，最多 512 项 / 展开 24 MiB。仅发布校验后重编码的 PNG 与声明。ID 重复或使用内置 ID agencyos-64px 均返回 409。",
    upload: 8388608,
    status: ["201"],
    response: charPack,
  },
  {
    method: "delete",
    path: "/admin/character-packs/{id}",
    summary: "平台 GM：下架已发布的素材包，不改变既有棋子；不能下架内置包",
    response: all({ deleted: bool }),
  },
  {
    method: "put",
    path: "/admin/character-packs/sharing",
    summary: "平台 GM：允许客户端导出可再分发的角色素材包分享卡",
    response: all({ sharing: bool }),
  },
  {
    path: "/admin/settings",
    method: "get",
    summary: "平台 GM：开桌策略和脱敏发信设置",
    response: all({
      cloudEnabled: bool,
      cloudQuotaMiB: int,
      hosting: arr(policy),
      smtp: nullable(smtp),
      sdkModules: arr(
        obj(
          {
            id: str,
            name: str,
            version: str,
            sha256: str,
            state: en("pending", "loading", "running", "failed"),
            previousVersion: str,
          },
          ["id", "name", "version", "sha256", "state"],
        ),
      ),
    }),
  },
  {
    path: "/admin/hosting/{id}",
    method: "put",
    summary: "平台 GM：逐模块设置开桌权限，gm 禁止凭单次授权新开桌，不影响已有桌",
    response: policy,
  },
  {
    path: "/admin/users",
    method: "get",
    summary: "平台 GM：按昵称、邮箱、玩家 ID 和身份分页查找账号",
    parameters: Object.entries({ q: str, role: en("gm", "player"), offset: int, limit: int }).map(
      ([name, schema]) => ({ name, in: "query", schema }),
    ),
    response: all({ items: arr(user), total: int, offset: int, limit: int }),
  },
  {
    path: "/admin/gms",
    method: "post",
    summary: "平台 GM：验证本人密码并建立新的平台 GM 账号",
    response: user,
    status: ["201"],
  },
  {
    path: "/admin/users/{id}/password",
    method: "post",
    summary: "平台 GM：核验本人密码，为其他用户重置 30 分钟有效的临时密码，注销其旧会话",
    description:
      "开启 SMTP 时自动生成并发送，失败不修改密码；未启用时必须提供 temporaryPassword。登录时用 newPassword 换取正式密码。",
    response: all({ delivery: en("manual", "email"), expiresAt: date }),
  },
  {
    path: "/admin/registration-stats",
    method: "get",
    summary: "平台 GM：读取注册策略、今日统计、每日限额与最近一次发信结果",
    response: all({
      policy: registrationPolicyResponse,
      sentToday: int,
      registeredToday: int,
      limitedToday: int,
      failedToday: int,
      dailyLimit: int,
      lastDelivery: nullable(en("sent", "failed")),
      lastDeliveryAt: nullable(date),
    }),
  },
  {
    path: "/admin/registration-policy",
    method: "put",
    summary: "平台 GM：验证本人密码并启停注册邮箱验证",
    description: "开启前须启用 SMTP，否则返回 409 SMTP_REQUIRED。",
    response: registrationPolicyResponse,
  },
  {
    path: "/admin/smtp",
    method: "put",
    summary: "平台 GM：保存发信设置，变更服务器或账号须重新提供授权码",
    response: smtp,
  },
  {
    path: "/admin/smtp/test",
    method: "post",
    summary: "平台 GM：向自己的账号邮箱发送测试邮件",
    response: all({ sent: bool }),
  },
  {
    path: "/admin/modules",
    method: "post",
    summary: "平台 GM：安装声明式模块（201）或只检查完整 SDK 包（202），此时不执行代码",
    description:
      "ZIP 最大 8 MiB、展开后最多 24 MiB 和 256 项。根目录 module.json 最大 256 KiB；完整 SDK 包须指定 entry。web:true 启用公开的 web/ 网页，addWeb:true 表示为同版运行包补装。upgradeFrom 为待升级的运行版本，要求新版同 ID、名称、SDK 和入口，不能去掉已有网页。须明确展示升级、服务端及同源网页风险并征得同意。",
    upload: 8388608,
    status: ["201", "202"],
    response: {
      oneOf: [
        { ...all({ id: str, name: str, version: str }), additionalProperties: false },
        obj(
          {
            format: int,
            id: str,
            name: str,
            version: str,
            sdk: str,
            entry: str,
            previewId: uuid,
            sha256: str,
            expiresAt: date,
            fileCount: int,
            requiresTrust: { const: true },
            web: { const: true },
            addWeb: { const: true },
            upgradeFrom: str,
          },
          [
            "format",
            "id",
            "name",
            "version",
            "sdk",
            "entry",
            "previewId",
            "sha256",
            "expiresAt",
            "fileCount",
            "requiresTrust",
          ],
        ),
      ],
    },
  },
  {
    path: "/admin/modules/confirm",
    method: "post",
    summary: "平台 GM：核对摘要、确认信任服务端代码并验证本人密码，安装后重载 API",
    description:
      "代码与 API 同权限。含网页时另需 trustWeb:true。升级另需原样回传 upgradeFrom，保存前备份旧包，不备份业务数据。确认绑定当前会话和 ZIP 指纹，五分钟内仅一次。202 表示已保存，启用结果见管理设置及模块列表。",
    status: ["202"],
    response: all({ id: str, reloading: bool }),
  },
  {
    path: "/admin/modules/previews/{id}",
    method: "delete",
    summary: "取消当前会话中未确认的 SDK 包",
    response: all({ cancelled: bool }),
  },
  {
    path: "/admin/modules/failed/{id}",
    method: "delete",
    summary: "移除未成功启动的 SDK 包或恢复升级前的包，不删除桌和模块数据",
    description:
      "失败包有 previousVersion 时必须以 restoreFor 指定失败包 SHA-256，恢复旧包并等待 API 重载；不会回滚业务数据。",
    parameters: [{ name: "restoreFor", in: "query", schema: str }],
    response: obj({ removed: bool, restoredVersion: str }, ["removed"]),
  },
];
