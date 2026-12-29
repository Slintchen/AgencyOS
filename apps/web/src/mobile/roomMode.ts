import { useState } from "react";

const key = "agencyos.mobile.room";

// A tab-level layout choice only. Never store the room, channel or draft here.
export function preferMobileRoom(enabled: boolean) {
  try {
    if (enabled) sessionStorage.setItem(key, "1");
    else sessionStorage.removeItem(key);
  } catch {
    // Manual switching still works in the current room.
  }
}

export function useMobileRoom() {
  const [mobile, setMobile] = useState(() => {
    try {
      return sessionStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  return {
    mobile,
    toggle() {
      preferMobileRoom(!mobile);
      setMobile(!mobile);
    },
  };
}
