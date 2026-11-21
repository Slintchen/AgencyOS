/** Only a local front proxy may supply forwarded client addresses. */
export function proxyTrust(value: string | undefined): false | "loopback" {
  return value === "loopback" ? "loopback" : false;
}
