import { isIP } from "node:net";

/** The edge must replace X-Forwarded-For. Never trust a whole subnet or a hop count. */
export function proxyTrust(value: string | undefined): false | string {
  if (value?.startsWith("peer:") && isIP(value.slice(5))) return value.slice(5);
  return value === "loopback" ? "loopback" : false;
}
