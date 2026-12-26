import { api, isCurrentSession } from "../../api";

type Publication = { author: string; summary: string; license: string };
export type Book = {
  id: string;
  title: string;
  source: "repository" | "community";
  repository?: { slug: string; revision: string };
  chapters: number;
  bytes: number;
  hasCover: boolean;
  publication: Publication | null;
  updatedAt: string;
};

export const slugPattern = "^[a-z0-9\\-]{1,64}$";
export const shelfPath = (b: Book) => `/bookshelf/${b.id}`;
const pin = (b: Book) =>
  b.repository ? `?revision=${encodeURIComponent(b.repository.revision)}` : "";

export function checkSession(gen: number) {
  if (!isCurrentSession(gen)) throw Error("登录状态已改变，请重新打开书架。");
}

export async function readBook(b: Book, gen: number) {
  checkSession(gen);
  const data = await api<{ payload: string }>(shelfPath(b) + pin(b), { cache: "no-store" });
  checkSession(gen);
  return data.payload;
}

export async function readCover(b: Book, signal?: AbortSignal) {
  return (
    await api<{ cover: string | null }>(shelfPath(b) + "/cover" + pin(b), {
      signal,
      cache: "no-store",
    })
  ).cover;
}

export function download(name: string, data: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export function withdrawal(b: Book) {
  if (!b.repository) throw Error("请先查看仓库收录编号。");
  const { slug, revision } = b.repository;
  const text = [
    "AgencyOS 剧本商店 · 下架申请（请交给仓库维护者，未自动发送）",
    `收录目录：scenarios/${slug}/`,
    `收录版本：${revision}`,
    `作品：${JSON.stringify(b.title)}`,
    `原署名：${JSON.stringify(b.publication?.author)}`,
    "申请人与权利说明（请补充）：",
    "请求下架的原因及可供核验的证明（请补充）：",
    "请核验后移除上述目录。下架不等于撤回本站分享，也无法收回已下载的副本或清除 Git 历史。",
  ];
  download(
    `${slug}-下架申请.txt`,
    new Blob([text.join("\n")], { type: "text/plain;charset=utf-8" }),
  );
}

// No Git credentials or uploads: a maintainer reviews these exact files before distribution.
export async function submission(b: Book, slug: string, gen: number) {
  if (!new RegExp(slugPattern).test(slug))
    throw Error("请填写原收录编号，仅限 1–64 位小写字母、数字或短横线。");
  if (!b.publication || b.source !== "community") throw Error("请先确认分享本人的完整作品。");
  const { zipSync, strToU8 } = await import("fflate");
  checkSession(gen);
  const folder = `scenarios/${slug}/`;
  const { author, summary, license } = b.publication;
  const files: Record<string, Uint8Array> = {
    [folder + "manifest.json"]: strToU8(
      JSON.stringify({ format: 1, author, summary, license }, null, 2),
    ),
    [folder + "project.json"]: strToU8(await readBook(b, gen)),
  };
  if (b.hasCover) {
    const cover = await readCover(b);
    checkSession(gen);
    if (!cover) throw Error("封面已改变，请刷新后再投稿。");
    files[folder + "cover.png"] = Uint8Array.from(atob(cover), (c) => c.charCodeAt(0));
  }
  // An owner can still download a withdrawn book. Check the current share after
  // both reads, not just the visibility of the payload or the open dialog.
  const { items } = await api<{ items: Book[] }>("/bookshelf", { cache: "no-store" });
  checkSession(gen);
  const live = items.find((v) => v.id === b.id);
  if (
    !live?.publication ||
    live.updatedAt !== b.updatedAt ||
    live.publication.author !== author ||
    live.publication.summary !== summary ||
    live.publication.license !== license
  )
    throw Error("本站分享已撤回或发生变化，请关闭并刷新书架后重新确认。");
  download(
    `${slug}-投稿.zip`,
    new Blob([new Uint8Array(zipSync(files, { level: 1 }))], { type: "application/zip" }),
  );
}
