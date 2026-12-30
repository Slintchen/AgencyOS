import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import type { Collection } from "mongodb";
import { z } from "zod";
import type { Account, ModuleAccounts } from "../sdk/index.js";

// Accounts, passwords and session tokens are platform services shared by every rules module.
export type Role = "player" | "gm";
export type UserDoc = {
  _id: string;
  email: string;
  displayName: string;
  role: Role;
  passwordHash: string;
  emailVerifiedAt?: Date;
  temporaryPasswordUntil?: Date;
  passwordChange?: { revision: string; sessionId: string };
  signature?: string;
  createdAt: Date;
};
export type AuthUser = { id: string; email: string; displayName: string; role: Role };
const displayNameSchema = z.string().trim().min(1).max(60);
const newPasswordSchema = z.string().min(10).max(128);
const singleLine = /^[^\r\n\u2028\u2029]*$/u;
export const registerSchema = z
  .object({
    email: z
      .string()
      .email()
      .max(254)
      .transform((v) => v.trim().toLowerCase()),
    password: newPasswordSchema,
    displayName: displayNameSchema,
    code: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
    humanToken: z.string().min(1).max(4096).optional(),
  })
  .strict();
export const loginSchema = z
  .object({
    email: z
      .string()
      .email()
      .max(254)
      .transform((v) => v.trim().toLowerCase()),
    password: z.string().min(1).max(128),
    role: z.enum(["player", "gm"]).optional(),
    keepSignedIn: z.boolean().optional(),
    newPassword: newPasswordSchema.optional(),
  })
  .strict();
export const profilePatchSchema = z
  .object({
    displayName: displayNameSchema.regex(singleLine).optional(),
    signature: z.string().trim().max(160).regex(singleLine).optional(),
  })
  .strict()
  .refine(({ displayName, signature }) => displayName !== undefined || signature !== undefined);
export const passwordChangeSchema = z
  .object({ currentPassword: z.string().min(1).max(128), newPassword: newPasswordSchema })
  .strict();

export const accountProfile = (user: Pick<UserDoc, "displayName" | "signature">) => ({
  displayName: user.displayName,
  signature: user.signature ?? "",
});

/**
 * A platform GM holds every identity (GM, keeper, employee, investigator) and the platform-wide
 * actions: managing every character, announcements, grants, confirming settlements. At a table
 * they act as GM only when they host it; elsewhere they observe or play.
 */
export const isPlatformGm = (user: Pick<AuthUser, "role">) => user.role === "gm";
export const publicUser = (user: UserDoc): AuthUser => ({
  id: user._id,
  email: user.email,
  displayName: user.displayName,
  role: user.role,
});
// What modules may read of accounts (`ctx.accounts`): never an email or a password hash.
const accountFields = { _id: 1, displayName: 1, role: 1 } as const;
const account = (user: Pick<UserDoc, "_id" | "displayName" | "role">): Account => ({
  id: user._id,
  displayName: user.displayName,
  role: user.role,
});
export function accountDirectory(users: Collection<UserDoc>): ModuleAccounts {
  return {
    async find(ids) {
      const found = await users.find({ _id: { $in: [...ids] } }, { projection: accountFields });
      return (await found.toArray()).map(account);
    },
    async get(id) {
      const user = await users.findOne({ _id: id }, { projection: accountFields });
      return user ? account(user) : null;
    },
    countPlayers: () => users.countDocuments({ role: "player" }),
    async *players() {
      for await (const user of users.find({ role: "player" }, { projection: accountFields }))
        yield account(user);
    },
  };
}
const scryptAsync = promisify(scrypt);
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const key = (await scryptAsync(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${key.toString("hex")}`;
}
export async function verifyPassword(password: string, encoded: string) {
  const [, salt, key] = encoded.split(":");
  if (!salt || !key) return false;
  const candidate = (await scryptAsync(password, salt, 64)) as Buffer;
  const expected = Buffer.from(key, "hex");
  return expected.length === candidate.length && timingSafeEqual(expected, candidate);
}
export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
