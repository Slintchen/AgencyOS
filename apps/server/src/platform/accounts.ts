import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";

// Accounts, passwords and session tokens are platform services shared by every rules module.
export type Role = "player" | "gm";
export type UserDoc = {
  _id: string;
  email: string;
  displayName: string;
  role: Role;
  passwordHash: string;
  createdAt: Date;
};
export type AuthUser = { id: string; email: string; displayName: string; role: Role };
export const registerSchema = z
  .object({
    email: z
      .string()
      .email()
      .max(254)
      .transform((v) => v.trim().toLowerCase()),
    password: z.string().min(10).max(128),
    displayName: z.string().trim().min(1).max(60),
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
  })
  .strict();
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
