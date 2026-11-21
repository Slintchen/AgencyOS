export const CLIENT_CONTRACT = "1.0.0";
export function supportsProtocol(p: { apiVersion: string; minimumClientContract?: string }) {
  if (p.apiVersion !== "v1") return false;
  const wanted = p.minimumClientContract ?? "1.0.0";
  if (!/^\d+\.\d+\.\d+$/.test(wanted)) return false;
  const client = CLIENT_CONTRACT.split(".").map(Number),
    minimum = wanted.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (client[i] !== minimum[i]) return client[i] > minimum[i];
  }
  return true;
}
