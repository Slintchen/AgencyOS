import { ChevronRight } from "lucide-react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../Auth";
import { SidebarAccountId, SidebarSignature } from "./SidebarSignature";

export function PlatformProfileLink({ grantNote }: { grantNote?: string }) {
  const { user } = useAuth();
  if (!user) return null;

  return (
    <NavLink
      className="platform-user-box"
      to="/workspace/profile"
      aria-label={`个人资料 ${user.displayName}`}
    >
      <span className="platform-avatar" aria-hidden="true">
        {Array.from(user.displayName)[0] ?? "?"}
      </span>
      <span className="platform-user-details">
        <b>{user.displayName}</b>
        <SidebarSignature signature={user.signature} />
        <SidebarAccountId id={user.id} player={user.role !== "gm"} />
        <small>
          {user.role === "gm" ? "平台 GM" : "玩家"}
          {grantNote && ` · ${grantNote}`}
        </small>
      </span>
      <ChevronRight className="platform-profile-arrow" size={15} aria-hidden="true" />
    </NavLink>
  );
}
