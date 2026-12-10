import { api, ApiError, del, getToken, patch, post } from "../../api";

// Rulebooks of a generic table (`tables.rulebooks-v1`): hosts upload PDFs and write Markdown
// documents; everyone at the table reads them. Content is addressed by its SHA-256.

export type RulebookKind = "pdf" | "markdown";

export type Rulebook = {
  id: string;
  tableId: string;
  kind: RulebookKind;
  title: string;
  size: number;
  sha256: string;
  version: number;
  /** This version's content, relative to the server; immutable. */
  contentUrl: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
};

export const RULEBOOK_LIMITS = {
  pdfBytes: 50 * 1024 * 1024,
  markdownBytes: 200 * 1024,
  perTable: 10,
  /** The most bytes of rulebooks one table holds together. */
  tableBytes: 100 * 1024 * 1024,
  title: 80,
} as const;

const base = (tableId: string) => `/tables/${encodeURIComponent(tableId)}/rulebooks`;

export const listRulebooks = (tableId: string) => api<Rulebook[]>(base(tableId));

export const createMarkdownRulebook = (tableId: string, title: string, markdown: string) =>
  post<Rulebook>(`${base(tableId)}/markdown`, { title, markdown });

export const patchRulebook = (
  tableId: string,
  id: string,
  body: { title?: string; markdown?: string; version?: number },
) => patch<Rulebook>(`${base(tableId)}/${encodeURIComponent(id)}`, body);

export const deleteRulebook = (tableId: string, id: string) =>
  del<{ deleted: boolean }>(`${base(tableId)}/${encodeURIComponent(id)}`);

/** Sends one file with upload progress (fetch cannot report it). */
function sendFile<T>(
  method: "POST" | "PUT",
  path: string,
  file: File,
  onProgress?: (fraction: number) => void,
): { done: Promise<T>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const done = new Promise<T>((resolve, reject) => {
    xhr.open(method, "/api/v1" + path);
    const token = getToken();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    };
    xhr.onerror = () =>
      reject(new ApiError("暂时无法连接服务器。请稍后重试。", 0, "NETWORK_ERROR"));
    xhr.onabort = () => reject(new ApiError("上传已取消。", 0, "ABORTED"));
    xhr.onload = () => {
      let body: any = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        // Not JSON: reported below.
      }
      if (xhr.status >= 200 && xhr.status < 300 && body && "data" in body)
        return resolve(body.data as T);
      reject(
        new ApiError(
          body?.error?.message || "上传未能完成，请重试。",
          xhr.status,
          typeof body?.error?.code === "string" ? body.error.code : undefined,
        ),
      );
    };
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
  return { done, abort: () => xhr.abort() };
}

export const uploadPdfRulebook = (
  tableId: string,
  file: File,
  title: string,
  onProgress?: (fraction: number) => void,
) =>
  sendFile<Rulebook>(
    "POST",
    `${base(tableId)}/pdf${title ? `?title=${encodeURIComponent(title)}` : ""}`,
    file,
    onProgress,
  );

export const replacePdfRulebook = (
  tableId: string,
  id: string,
  file: File,
  onProgress?: (fraction: number) => void,
) => sendFile<Rulebook>("PUT", `${base(tableId)}/${encodeURIComponent(id)}/file`, file, onProgress);

/** Downloads a rulebook's content as the list names it (`contentUrl`, at its hash). */
export async function downloadRulebook(book: Pick<Rulebook, "contentUrl">): Promise<Blob> {
  const token = getToken();
  let response: Response;
  try {
    response = await fetch(book.contentUrl, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  } catch {
    throw new ApiError("暂时无法连接服务器。请稍后重试。", 0, "NETWORK_ERROR");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(
      body?.error?.message || "规则书读取失败，请重试。",
      response.status,
      typeof body?.error?.code === "string" ? body.error.code : undefined,
    );
  }
  return response.blob();
}
