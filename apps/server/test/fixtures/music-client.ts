import { randomUUID } from "node:crypto";

// Independent HTTP example: the transport supplies the signed-in user's session and the
// /api/v1 prefix. Keep the same body (including operationId) when retrying a lost reply.
export function musicClient<Response>(
  request: (method: "GET" | "PATCH" | "DELETE", path: string, body?: object) => Promise<Response>,
) {
  const me = "/me/music/accounts";
  return {
    accounts: () => request("GET", me),
    remove: (provider: string) => request("DELETE", `${me}/${encodeURIComponent(provider)}`),
    at(id: string) {
      const base = `/tables/${id}/music`;
      return {
        read: (since?: number) =>
          request("GET", since === undefined ? base : `${base}?since=${since}`),
        queue: () => request("GET", `${base}/queue`),
        command: (body: object) => request("PATCH", base, body),
        source: (trackId: string) => request("GET", `${base}/tracks/${trackId}/source`),
        binding: () => request("GET", `${base}/binding`),
        consent: (body: object) => request("PATCH", `${base}/binding`, body),
      };
    },
  };
}

export const command = (version: number, action: string, fields: object = {}) => ({
  version,
  operationId: randomUUID(),
  action,
  ...fields,
});
