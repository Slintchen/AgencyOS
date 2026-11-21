/** Minimal API transport example. No persistence, automatic retries or UI framework. */
export class AgencyError extends Error {
  constructor(status, error) {
    super(error?.message || `HTTP ${status}`);
    this.name = "AgencyError";
    this.status = status;
    this.code = error?.code || "HTTP_ERROR";
    this.details = error?.details;
  }
}

export class AgencyClient {
  constructor({ baseUrl, token = "" }) {
    const parsed = new URL(baseUrl);
    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    ) {
      throw new Error("Use an HTTP(S) API base without embedded credentials, query or fragment.");
    }
    this.baseUrl = parsed.href.replace(/\/$/, "");
    this.token = token;
  }

  async request(path, { method = "GET", body, responseType = "json", signal } = {}) {
    if (!path.startsWith("/") || path.startsWith("//") || path.includes("://")) {
      throw new Error("Use an API-relative path beginning with one slash.");
    }
    const headers = new Headers();
    if (this.token) headers.set("Authorization", `Bearer ${this.token}`);
    const multipart = body instanceof FormData;
    if (body !== undefined && !multipart) headers.set("Content-Type", "application/json");
    const response = await fetch(this.baseUrl + path, {
      method,
      headers,
      signal,
      credentials: "omit",
      ...(body === undefined ? {} : { body: multipart ? body : JSON.stringify(body) }),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new AgencyError(response.status, payload?.error);
    }
    if (response.status === 204) return undefined;
    if (responseType === "text") return response.text();
    if (responseType === "bytes") return response.arrayBuffer();
    const payload = await response.json();
    return payload && Object.hasOwn(payload, "data") ? payload.data : payload;
  }

  async login({ email, password }) {
    const session = await this.request("/auth/login", {
      method: "POST",
      body: { email, password },
    });
    this.token = session.token;
    return session;
  }

  async logout() {
    try {
      await this.request("/auth/logout", { method: "POST" });
    } finally {
      this.token = "";
    }
  }
}
