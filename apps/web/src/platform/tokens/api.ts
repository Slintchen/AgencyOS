import { api, del, getToken, patch, post } from "../../api";

// The account's token catalog (tokens.library-v1). Generated tokens keep their recipe; uploaded
// tokens keep a 3×5 PNG sheet, fetched by its SHA-256 so the browser caches it for good.
export type TokenKind = "generated" | "uploaded";
export type TokenItem = {
  id: string;
  kind: TokenKind;
  name: string;
  style: "lpc" | "mini" | "png";
  frame: 32 | 64;
  recipe?: string;
  imageUrl?: string;
  sha256?: string;
  size?: number;
  version: number;
  createdAt: string;
  updatedAt: string;
};
export type TokenLibrary = {
  items: TokenItem[];
  counts: Record<TokenKind, number>;
  limits: Record<TokenKind, number> & { pngBytes: number; name: number };
};

export const listTokens = () => api<TokenLibrary>("/tokens");
export const createToken = (body: { kind: TokenKind; name: string; sprite: string }) =>
  post<TokenItem>("/tokens", body);
export const patchToken = (
  id: string,
  body: { name?: string; sprite?: string; version?: number },
) => patch<TokenItem>(`/tokens/${encodeURIComponent(id)}`, body);
export const deleteToken = (id: string) =>
  del<{ deleted: true }>(`/tokens/${encodeURIComponent(id)}`);

/** Bytes of a base64 data URL. */
export function dataUrlBytes(url: string) {
  const base64 = url.slice(url.indexOf(",") + 1);
  return (
    Math.floor((base64.length * 3) / 4) - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0)
  );
}

// Uploaded sheets as data URLs, by hash: a sheet never changes under its hash, and a data URL
// can go straight into a token's design.
const sheets = new Map<string, Promise<string>>();
export function tokenSheet(item: TokenItem): Promise<string> {
  if (!item.imageUrl || !item.sha256) return Promise.reject(Error("这个棋子没有图片"));
  let sheet = sheets.get(item.sha256);
  if (!sheet) {
    const token = getToken();
    sheet = fetch(item.imageUrl, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => {
        if (!r.ok) throw Error("读取棋子图片失败");
        return r.blob();
      })
      .then(
        (blob) =>
          new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(Error("读取棋子图片失败"));
            reader.onload = () => resolve(reader.result as string);
            reader.readAsDataURL(blob);
          }),
      );
    sheet.catch(() => sheets.delete(item.sha256!));
    sheets.set(item.sha256, sheet);
  }
  return sheet;
}
