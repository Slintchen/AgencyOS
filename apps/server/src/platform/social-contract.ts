import { z } from "zod";
import type { RouteContract } from "../sdk/index.js";
import {
  arr,
  bool,
  date,
  en,
  int,
  nullable,
  obj,
  ref,
  str,
  uuid,
  type Schema,
} from "../sdk/schema.js";

const code = z.string().trim().min(1).max(64);
export const friendAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("request"), code }),
  z.strictObject({ action: z.literal("requestSeat"), userId: z.uuid(), tableId: z.uuid() }),
  z.strictObject({ action: z.literal("rotate") }),
  z.strictObject({ action: z.literal("settings"), accepting: z.boolean() }),
  z.strictObject({
    action: z.enum(["accept", "ignore", "withdraw", "remove", "block", "unblock"]),
    userId: z.uuid(),
  }),
]);
export type FriendAction = z.infer<typeof friendAction>;
export const invitation = z.strictObject({ userId: z.uuid() });
export const dismiss = z.strictObject({});
export const codeAction = z.strictObject({ action: z.enum(["rotate", "close"]) });
export const admissionSource = z.union([
  z.strictObject({ code }),
  z.strictObject({ invitationId: z.uuid() }),
]);
const person = ref("SocialPerson"),
  room = ref("SocialRoom"),
  item = ref("SocialInvitation");
const success = obj({ ok: bool }, ["ok"]);
const all = (fields: Record<string, Schema>) => obj(fields, Object.keys(fields));
export const socialSchemas: Record<string, Schema> = {
  SocialPerson: all({ id: uuid, displayName: str }),
  SocialRoom: obj(
    {
      id: uuid,
      module: str,
      title: str,
      ruleSet: str,
      visibility: en("public", "unlisted"),
      expiresAt: date,
      slots: int,
      schedule: str,
    },
    ["id", "module", "title", "visibility"],
  ),
  SocialInvitation: all({ id: uuid, room, from: person, to: person, expiresAt: date }),
  SocialState: all({
    code: str,
    accepting: bool,
    friends: arr(person),
    incoming: arr(person),
    outgoing: arr(person),
    blocked: arr(person),
    received: arr(item),
    sent: arr(item),
    hosting: arr(room),
  }),
  SocialPreview: obj(
    {
      room,
      admission: str,
      expiresAt: date,
      summary: str,
      private: bool,
      allowMulticlass: bool,
      pointBuy: bool,
      pointCap: nullable(int),
      recommendation: str,
    },
    ["room", "admission", "expiresAt", "summary", "private"],
  ),
};
export const socialOperations: RouteContract[] = [
  {
    method: "get",
    path: "/social",
    summary: "本人的好友、申请、可邀请的桌和有效邀请",
    response: ref("SocialState"),
  },
  {
    method: "post",
    path: "/friends",
    summary: "按好友码或同桌关系申请、处理好友关系和设置",
    schema: friendAction,
    response: success,
  },
  {
    method: "post",
    path: "/tables/{id}/invitations",
    summary: "当前主持邀请一位好友报名，不占用席位",
    schema: invitation,
    response: success,
  },
  {
    method: "post",
    path: "/table-invitations/{id}/dismiss",
    summary: "发送者撤回或接收者忽略指定邀请",
    schema: dismiss,
    response: success,
  },
  {
    method: "post",
    path: "/tables/{id}/invite-code",
    summary: "非公开桌主持生成、替换或关闭房间邀请码",
    schema: codeAction,
    response: obj({ code: str, expiresAt: date }),
  },
  {
    method: "post",
    path: "/table-admissions/preview",
    summary: "用本人邀请或房间邀请码获取招募预览和短时报名资格",
    schema: admissionSource,
    response: ref("SocialPreview"),
  },
];
