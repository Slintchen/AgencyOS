type CookieChoice = "allow" | "deny";

const cookieChoiceKey = "agencyos.login.cookie-choice";
const rememberKey = "agencyos.login.remember-password";
const sessionKey = "agencyos.login.keep-session";

function getPreference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function setPreference(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // A browser can disallow site storage. Session-only login still works in the open tab.
  }
}

export function cookieChoice(): CookieChoice | null {
  const value = getPreference(cookieChoiceKey);
  return value === "allow" || value === "deny" ? value : null;
}

export function saveCookieChoice(choice: CookieChoice) {
  setPreference(cookieChoiceKey, choice);
  if (choice === "deny") {
    rememberPassword(false);
    rememberSession(false);
  }
}

export function shouldRememberPassword() {
  return cookieChoice() === "allow" && getPreference(rememberKey) === "yes";
}

export function rememberPassword(enabled: boolean) {
  setPreference(rememberKey, enabled ? "yes" : null);
}

export function shouldRestoreSession() {
  return cookieChoice() === "allow" && getPreference(sessionKey) === "yes";
}

export function rememberSession(enabled: boolean) {
  setPreference(sessionKey, enabled ? "yes" : null);
}

type SavedPassword = Credential & { password: string };

function passwordConstructor() {
  return (
    window as Window & {
      PasswordCredential?: new (details: { id: string; password: string }) => SavedPassword;
    }
  ).PasswordCredential;
}

// Passwords live in the browser's password manager. Site storage carries only the switches above.
export async function readSavedPassword(signal: AbortSignal): Promise<SavedPassword | null> {
  if (!passwordConstructor() || !navigator.credentials?.get) return null;
  try {
    const saved = await navigator.credentials.get({
      password: true,
      mediation: "optional",
      signal,
    } as CredentialRequestOptions & { password: true });
    return saved?.type === "password" ? (saved as SavedPassword) : null;
  } catch {
    return null;
  }
}

export async function savePassword(email: string, password: string) {
  const PasswordCredential = passwordConstructor();
  if (!PasswordCredential || !navigator.credentials?.store) return;
  try {
    await navigator.credentials.store(new PasswordCredential({ id: email, password }));
  } catch {
    // Standard username/current-password autofill is the fallback on this browser.
  }
}
