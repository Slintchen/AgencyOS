import { z } from "zod";
import { bool, int, obj } from "../sdk/schema.js";
import { registerSchema } from "./accounts.js";

export const registrationCodeRequest = registerSchema
  .pick({ email: true, humanToken: true })
  .strict();
export const registrationPolicyUpdate = z
  .object({ emailVerification: z.boolean(), currentPassword: z.string().min(1).max(128) })
  .strict();

export const registrationPolicyResponse = obj(
  {
    emailVerification: bool,
    codeTtlSeconds: int,
    resendSeconds: int,
    humanVerification: { const: "off" },
  },
  ["emailVerification", "codeTtlSeconds", "resendSeconds", "humanVerification"],
);
