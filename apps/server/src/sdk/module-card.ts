import { z } from "zod";

const localImage =
  /^\/module-cards\/(?:[a-z0-9][a-z0-9_-]*\/)*[a-z0-9][a-z0-9._-]*\.(?:avif|gif|jpe?g|png|svg|webp)$/i;

function isPublicImageUrl(value: string) {
  if (localImage.test(value)) return true;
  if (!/^https:\/\//i.test(value) || /[\s\\\u0000-\u001f\u007f]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

const imageUrl = z.string().max(2048).refine(isPublicImageUrl);

/** Display metadata. An invalid card theme must never stop a rules module from running. */
export const moduleCardAppearance = z.object({
  material: z.enum(["ceramic", "enamel", "paper", "pixel"]).optional(),
  coverUrl: imageUrl.optional(),
  iconUrl: imageUrl.optional(),
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
});

export type ModuleCardAppearance = z.infer<typeof moduleCardAppearance>;

export function publicModuleCard(value: unknown) {
  const card = moduleCardAppearance.safeParse(value);
  return card.success && Object.values(card.data).some(Boolean) ? card.data : undefined;
}
