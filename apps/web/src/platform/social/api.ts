import { api, post } from "../../api";
import { usePlatform } from "../PlatformProvider";
export { subscribeSocial } from "../realtime";

export type Person = { id: string; displayName: string };
export type Room = {
  id: string;
  title: string;
  module: string;
  ruleSet?: string;
  visibility: "public" | "unlisted";
  expiresAt?: string;
  slots?: number;
  schedule?: string;
};
export type Invitation = { id: string; room: Room; from: Person; to: Person; expiresAt: string };
export type SocialState = {
  code: string;
  accepting: boolean;
  friends: Person[];
  incoming: Person[];
  outgoing: Person[];
  blocked: Person[];
  received: Invitation[];
  sent: Invitation[];
  hosting: Room[];
};
export type FriendAction =
  | { action: "request"; code: string }
  | { action: "requestSeat"; userId: string; tableId: string }
  | { action: "rotate" }
  | { action: "settings"; accepting: boolean }
  | { action: "accept" | "ignore" | "withdraw" | "remove" | "block" | "unblock"; userId: string };
export type Preview = {
  room: Room;
  admission: string;
  summary: string;
  private: boolean;
  allowMulticlass?: boolean;
  expiresAt: string;
  pointBuy?: boolean;
  pointCap?: number | null;
  recommendation?: string;
};
export function useSocialEnabled() {
  return usePlatform().hasCapability("social.invitations-v1");
}
export const socialState = () => api<SocialState>("/social", { cache: "no-store" });
export const socialAction = (body: FriendAction) => post<void>("/friends", body);
export const invite = (tableId: string, userId: string) =>
  post<void>(`/tables/${encodeURIComponent(tableId)}/invitations`, { userId });
export const dismiss = (id: string) =>
  post<void>(`/table-invitations/${encodeURIComponent(id)}/dismiss`);
export const roomCode = (tableId: string, action: "rotate" | "close") =>
  post<{ code?: string; expiresAt?: string }>(
    `/tables/${encodeURIComponent(tableId)}/invite-code`,
    { action },
  );
export const preview = (body: { code: string } | { invitationId: string }) =>
  post<Preview>("/table-admissions/preview", body);
