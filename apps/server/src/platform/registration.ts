import { createHmac, randomInt, randomUUID } from "node:crypto";
import type { Db } from "mongodb";
import { ApiError } from "./errors.js";
import { disabledHumanVerification as human } from "./human-verification.js";
import { registrationLimits, resendSeconds } from "./registration-limits.js";
import { registrationMail } from "./registration-mail.js";
import { registrationKey, createSender, type MailDelivery } from "./sender.js";

const codeTtlSeconds = 600;
type Code = {
  _id: string;
  epoch: string;
  nonce: string;
  digest: string;
  expiresAt: Date;
  failures: number;
};
const unavailable = () =>
  new ApiError(503, "REGISTRATION_UNAVAILABLE", "暂时无法发送或验证邮件，请稍后再试。");
const required = () =>
  new ApiError(
    409,
    "EMAIL_VERIFICATION_REQUIRED",
    "注册需要邮箱验证码，请刷新或更新客户端后再试。",
  );
async function identity(email: string) {
  const key = await registrationKey().catch(() => {
    throw unavailable();
  });
  const mac = (...fields: string[]) =>
    createHmac("sha256", key).update(JSON.stringify(fields)).digest("hex");
  return {
    id: mac("email", email),
    digest: (nonce: string, code: string) => mac("code", email, nonce, code),
  };
}
async function verifyHuman(action: "register" | "registration-code", ip: string, token?: string) {
  if (!(await human.verify({ action, ip, token })))
    throw new ApiError(400, "HUMAN_VERIFICATION_FAILED", "请重试人机验证。");
}
export async function createRegistration(db: Db, deliver?: MailDelivery) {
  const sender = createSender(db, deliver);
  const codes = db.collection<Code>("registrationCodes");
  await codes.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  const limits = await registrationLimits(db);
  const epoch = async () => (await sender.current())?.registrationEpoch;
  const policy = async () => ({
    emailVerification: !!(await epoch()),
    codeTtlSeconds,
    resendSeconds,
    humanVerification: human.mode,
  });
  return {
    policy,
    async update(enabled: boolean) {
      await sender.setVerification(enabled);
      return policy();
    },
    async stats() {
      return { policy: await policy(), ...(await limits.stats()) };
    },
    async send(ip: string, body: { email: string; humanToken?: string }, locale: "zh-CN" | "en") {
      const smtp = await sender.current();
      const version = smtp?.registrationEpoch;
      if (!smtp?.enabled || !version) throw unavailable();
      await limits.request(ip);
      await verifyHuman("registration-code", ip, body.humanToken);
      const { id, digest } = await identity(body.email);
      await limits.deliver(id, async () => {
        // No account lookup: requests have the same delivery and response path for every mailbox.
        const code = randomInt(1_000_000).toString().padStart(6, "0");
        const nonce = randomUUID();
        const mail = registrationMail(code, codeTtlSeconds, locale);
        try {
          await sender.sendMessage(smtp, body.email, mail.subject, mail.text, mail.html);
          await codes.replaceOne(
            { _id: id },
            {
              epoch: version,
              nonce,
              digest: digest(nonce, code),
              failures: 0,
              expiresAt: new Date(Date.now() + codeTtlSeconds * 1000),
            },
            { upsert: true },
          );
          await limits.record("sent");
        } catch {
          await limits.record("failed");
          throw unavailable();
        }
      });
      return { sent: true, retryAfterSeconds: resendSeconds };
    },
    async authorize(ip: string, body: { email: string; code?: string; humanToken?: string }) {
      await limits.signup(ip);
      await verifyHuman("register", ip, body.humanToken);
      const version = await epoch();
      if (!version) return undefined;
      if (!body.code) throw required();
      const { id, digest } = await identity(body.email);
      const active = {
        _id: id,
        epoch: version,
        expiresAt: { $gt: new Date() },
        failures: { $lt: 5 },
      };
      const pending = await codes.findOne(active, { projection: { nonce: 1 } });
      if (pending) {
        const match = { ...active, nonce: pending.nonce, expiresAt: { $gt: new Date() } };
        const value = digest(pending.nonce, body.code);
        // A correct concurrent attempt can win once only. Failed attempts never
        // increment a replacement code's counter, even across processes.
        if ((await codes.deleteOne({ ...match, digest: value })).deletedCount) return version;
        await codes.updateOne({ ...match, digest: { $ne: value } }, { $inc: { failures: 1 } });
      }
      throw new ApiError(
        400,
        "REGISTRATION_CODE_INVALID",
        "邮箱或验证码无效、已过期或已使用，请检查或重新获取。",
      );
    },
    async confirm(version: string | undefined) {
      const latest = await epoch();
      if (latest && latest !== version) throw required();
    },
    registered: () => limits.record("registered"),
  };
}
