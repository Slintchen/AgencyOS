import { selectedCompany } from "../../api";
import { modes, type Mode } from "./types";

const prefix = "agencyos://companion/v1#";
const table = /^\/(?:workspace\/tables|coc\/rooms|field)\/[A-Za-z0-9_-]{1,64}$/;
const branchId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const maxLength = 150;
export const pairLifetime = 300;

// The selected TA branch is tab-local, not part of /field/:id. Never switch it from a link.
function branchSuffix(path: string) {
  if (!path.startsWith("/field/")) return "";
  try {
    const id = selectedCompany();
    if (id === "hq") return "";
    return branchId.test(id) ? `!${id.replace(/-/g, "")}` : null;
  } catch {
    return null;
  }
}

// Navigation hint only. No query, hash, user/session data or arbitrary destination.
export function createPair(path: string, mode: Mode): string {
  if (!table.test(path) || !modes.includes(mode)) return "";
  const branch = branchSuffix(path);
  if (branch === null) return "";
  const value = `${prefix}${Math.floor(Date.now() / 1000)}!${mode}!${location.origin}!${path}${branch}`;
  return parsePair(value) ? value : "";
}

export function parsePair(value: string): { path: string; mode: Mode } | null {
  if (typeof value !== "string" || value.length > maxLength || !value.startsWith(prefix))
    return null;
  const [issued, name, origin, path, branch, extra] = value.slice(prefix.length).split("!");
  if (!/^\d{10}$/.test(issued) || extra !== undefined || !table.test(path)) return null;
  const age = Math.floor(Date.now() / 1000) - Number(issued);
  if (age < -30 || age >= pairLifetime) return null;
  if (!/^https?:\/\/[a-z0-9.[\]:-]+$/.test(origin) || origin !== location.origin) return null;
  const mode = modes.find((candidate) => candidate === name);
  if (!mode || branchSuffix(path) !== (branch === undefined ? "" : `!${branch}`)) return null;
  return { path, mode };
}
