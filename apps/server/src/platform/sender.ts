import { randomBytes, randomUUID, createHmac, createCipheriv, createDecipheriv } from "node:crypto";
import { connect } from "node:tls";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";
import nodemailer from "nodemailer";
import type { Db } from "mongodb";
import type { z } from "zod";
import type { mailUpdate } from "./admin-contract.js";
import { ApiError } from "./errors.js";

type Input = z.infer<typeof mailUpdate>;
type Config = Omit<Input, "password" | "currentPassword">;
type Stored = Config & { _id: string; secret: string; registrationEpoch?: string };
export type MailDelivery = (
  options: Config & { password: string },
  message: { to: string; subject: string; text: string; html?: string },
) => Promise<void>;

// Keep the encryption key outside MongoDB, the checkout and release directories.
async function mailKey(create: boolean) {
  const folder = join(homedir(), ".agencyos");
  const file = process.env.AGENCY_SMTP_KEY_FILE || join(folder, "smtp.key");
  if (!create) return readFile(file);
  if (!process.env.AGENCY_SMTP_KEY_FILE) await mkdir(folder, { recursive: true, mode: 0o700 });
  try {
    await writeFile(file, randomBytes(32), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const key = await readFile(file);
  if (key.length !== 32) throw new Error("Bad key");
  return key;
}
export async function registrationKey() {
  const key = await mailKey(false);
  if (key.length !== 32) throw new Error("Bad key");
  return createHmac("sha256", key).update("agencyos:registration:v1").digest();
}
const binding = (c: Config) => Buffer.from(JSON.stringify([c.host, c.port, c.secure, c.username]));
async function seal(c: Config, password: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", await mailKey(true), iv);
  cipher.setAAD(binding(c));
  const data = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}
async function unseal(c: Stored) {
  const data = Buffer.from(c.secret, "base64");
  const decipher = createDecipheriv("aes-256-gcm", await mailKey(false), data.subarray(0, 12));
  decipher.setAAD(binding(c));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
}
// Only the operator can pin a local transport. The GM cannot select a socket path,
// disable TLS on it or override the certificate name.
async function smtpSocket(path: string, servername: string) {
  const socket = connect({ path, servername, rejectUnauthorized: true, minVersion: "TLSv1.2" });
  socket.setTimeout(8000, () => socket.destroy(new Error("SMTP connect timeout")));
  await once(socket, "secureConnect");
  socket.setTimeout(0);
  return socket;
}
const send: MailDelivery = async (c, message) => {
  const path =
    c.host === process.env.AGENCY_SMTP_SOCKET_HOST && c.secure && c.port === 465
      ? process.env.AGENCY_SMTP_SOCKET
      : undefined;
  const endpoints = path ? [] : await lookup(c.host, { all: true });
  if (
    !path &&
    (!endpoints.length || endpoints.some((e) => ipaddr.process(e.address).range() !== "unicast"))
  )
    throw new Error("Not a public SMTP host");
  const transport = nodemailer.createTransport({
    host: path ? c.host : endpoints[0].address,
    ...(path ? { connection: await smtpSocket(path, c.host), secured: true } : {}),
    port: c.port,
    secure: c.secure,
    requireTLS: !c.secure,
    tls: { servername: c.host, rejectUnauthorized: true, minVersion: "TLSv1.2" },
    auth: { user: c.username, pass: c.password },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  try {
    const result = await transport.sendMail({ from: c.from, ...message });
    if (!result.accepted.length) throw new Error("Rejected");
  } finally {
    transport.close();
  }
};
export function createSender(db: Db, deliver: MailDelivery = send) {
  const settings = db.collection<Stored>("platformSettings");
  const current = () => settings.findOne({ _id: "smtp" });
  const view = (c: Stored | null) =>
    c && {
      host: c.host,
      port: c.port,
      secure: c.secure,
      from: c.from,
      username: c.username,
      enabled: c.enabled,
      hasPassword: !!c.secret,
    };
  async function save({ currentPassword: _confirmation, password, ...config }: Input) {
    const previous = await current();
    if (!password && (!previous || !binding(config).equals(binding(previous))))
      throw new ApiError(
        400,
        "SMTP_PASSWORD_REQUIRED",
        "首次配置或变更 SMTP 连接时请填写邮箱授权码。",
      );
    let secret: string;
    try {
      secret = password ? await seal(config, password) : previous!.secret;
    } catch {
      throw new ApiError(
        503,
        "SMTP_KEY_UNAVAILABLE",
        "无法使用本机的邮件加密密钥，请检查服务账号的存储权限。",
      );
    }
    const doc = { _id: "smtp", ...config, secret };
    const saved = await settings.updateOne(
      { _id: "smtp", ...(config.enabled ? {} : { registrationEpoch: { $exists: false } }) },
      { $set: { ...config, secret } },
      { upsert: !previous },
    );
    if (!saved.matchedCount && !saved.upsertedCount)
      throw new ApiError(409, "SMTP_REQUIRED", "请先关闭注册邮箱验证。");
    return view(doc)!;
  }
  async function setVerification(enabled: boolean) {
    if (enabled) {
      const smtp = await current();
      if (!smtp?.enabled || !smtp.secret)
        throw new ApiError(409, "SMTP_REQUIRED", "请先启用发信邮箱。");
      try {
        await unseal(smtp);
      } catch {
        throw new ApiError(503, "SMTP_KEY_UNAVAILABLE", "无法读取发信配置。");
      }
      const result = await settings.updateOne(
        { _id: "smtp", enabled: true, secret: smtp.secret },
        { $set: { registrationEpoch: smtp.registrationEpoch ?? randomUUID() } },
      );
      if (!result.matchedCount)
        throw new ApiError(409, "SMTP_REQUIRED", "发信配置已变更，请刷新后重试。");
    } else await settings.updateOne({ _id: "smtp" }, { $unset: { registrationEpoch: "" } });
  }
  async function sendMessage(c: Stored, to: string, subject: string, text: string, html?: string) {
    try {
      const { _id, secret: _secret, registrationEpoch: _epoch, ...config } = c;
      await deliver(
        { ...config, password: await unseal(c) },
        { to, subject, text, ...(html === undefined ? {} : { html }) },
      );
    } catch {
      throw new ApiError(
        503,
        "SMTP_FAILED",
        "邮件发送失败。请核对 SMTP 地址、加密方式、授权码及收件地址。",
      );
    }
  }
  return { current, view, save, sendMessage, setVerification };
}
