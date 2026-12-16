import { api, put } from "../../api";

export type Category = "studio" | "map";
export type Snapshot = { version: string; contents: string };
export interface StorageProvider {
  read(kind: Category): Promise<Snapshot | null>;
  write(kind: Category, contents: string, version?: string): Promise<void>;
}
export const platform: StorageProvider = {
  async read(kind) {
    const r = await api<{ enabled: boolean; revision: number; payload: string | null }>(
      `/cloud/${kind}`,
      { cache: "no-store" },
    );
    if (!r.enabled) throw Error("平台 GM 尚未启用云存储。仍可使用本地文件或 GitHub。");
    return r.payload === null ? null : { version: String(r.revision), contents: r.payload };
  },
  async write(kind, payload, version) {
    const body = { revision: Number(version ?? 0), payload };
    if (new Blob([JSON.stringify(body)]).size > 12 * 1024 * 1024)
      throw Error("超过平台 12 MiB 请求限制，请导出本地文件。");
    await put(`/cloud/${kind}`, body);
  },
};
function encode(data: Uint8Array) {
  let text = "";
  for (let i = 0; i < data.length; i += 16384)
    text += String.fromCharCode(...data.subarray(i, i + 16384));
  return btoa(text);
}
const decode = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const utf8 = new TextEncoder();
async function keyFor(pass: string, salt: Uint8Array<ArrayBuffer>) {
  const raw = await crypto.subtle.importKey("raw", utf8.encode(pass), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    raw,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export async function seal(repo: string, token: string, password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8.encode(repo) },
    await keyFor(password, salt),
    utf8.encode(token),
  );
  return { repo, salt: encode(salt), iv: encode(iv), box: encode(new Uint8Array(bytes)) };
}
export type Vault = Awaited<ReturnType<typeof seal>>;
export async function unlock(v: Vault, password: string) {
  try {
    return new TextDecoder().decode(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: decode(v.iv), additionalData: utf8.encode(v.repo) },
        await keyFor(password, decode(v.salt)),
        decode(v.box),
      ),
    );
  } catch {
    throw Error("解锁失败，请检查本机口令。");
  }
}
export function github(repo: string, token: string): StorageProvider & { check(): Promise<void> } {
  if (!/^[\w-]+\/[\w.-]+$/.test(repo) || [".", ".."].includes(repo.split("/")[1]) || !token)
    throw Error("请填写 GitHub 用户名/仓库名和令牌。");
  async function request(path: string, body?: object, raw = false) {
    const r = await fetch(`https://api.github.com/repos/${repo}${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      method: body ? "PUT" : "GET",
      body: body ? JSON.stringify(body) : undefined,
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    if (r.status === 404 && path && !body && !raw) return null;
    if (!r.ok)
      throw Error(
        r.status === 409 || r.status === 422
          ? "云端文件发生变化，或分支禁止写入。请核对后重试。"
          : `GitHub 请求失败 (${r.status})，请检查仓库、令牌权限和有效期。`,
      );
    return r;
  }
  async function check() {
    const info = await (await request(""))!.json();
    if (!info.private || info.full_name.toLowerCase() !== repo.toLowerCase())
      throw Error("为保护主持资料，请使用自己的专用私有仓库。");
  }
  const path = (kind: Category) => `/contents/AgencyOS/${kind}.json`;
  return {
    check,
    async read(kind) {
      await check();
      const response = await request(path(kind));
      if (!response) return null;
      const file = await response.json();
      if (file.type !== "file" || file.size > 32 * 1024 * 1024)
        throw Error("云端文件类型异常或超过 32 MiB。");
      const contents =
        file.encoding === "base64"
          ? new TextDecoder().decode(decode(file.content))
          : await (await request(`/git/blobs/${file.sha}`, undefined, true))!.text();
      return { version: file.sha, contents };
    },
    async write(kind, contents, version) {
      await check();
      const bytes = utf8.encode(contents);
      if (bytes.length > 32 * 1024 * 1024) throw Error("GitHub 原型单个备份最大 32 MiB。");
      await request(path(kind), {
        message: `Save AgencyOS ${kind}`,
        content: encode(bytes),
        sha: version,
      });
    },
  };
}
