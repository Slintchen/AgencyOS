import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { api, ApiError } from "./api";

type Policy = {
  emailVerification: boolean;
  codeTtlSeconds?: number;
  resendSeconds?: number;
};

export async function registrationPolicy(signal: AbortSignal): Promise<Policy> {
  try {
    const policy = await api<Policy>("/auth/registration-policy", { signal, cache: "no-store" });
    if (typeof policy?.emailVerification !== "boolean") throw new Error("注册策略无效");
    return policy;
  } catch (error) {
    // Only a missing endpoint means a legacy server. Network errors are retryable.
    if (error instanceof ApiError && [404, 405].includes(error.status)) {
      return { emailVerification: false };
    }
    throw error;
  }
}

export function registrationProblem(error: unknown) {
  if (error instanceof ApiError) {
    switch (error.code) {
      case "EMAIL_VERIFICATION_REQUIRED":
        return "请先获取并填写邮箱验证码。";
      case "REGISTRATION_CODE_INVALID":
        return "验证码有误或已过期，请检查最新邮件或重新发送。";
      case "REGISTRATION_RATE_LIMIT":
        return "操作过于频繁，请稍后再试。";
      case "REGISTRATION_UNAVAILABLE":
        return "注册服务暂时不可用，请稍后再试。";
    }
    return error.message;
  }
  return "请求未能完成，请重试。";
}

export function useRegistrationCode(
  register: boolean,
  emailInput: RefObject<HTMLInputElement | null>,
  setError: (message: string) => void,
) {
  const [policy, setPolicy] = useState<Policy | "loading" | "failed">("loading");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const codeInput = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const deadlines = useRef(new Map<string, number>());
  const required = typeof policy === "object" && policy.emailVerification;

  useEffect(() => {
    if (!register || policy !== "loading") return;
    const controller = new AbortController();
    void registrationPolicy(controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setPolicy(result);
      },
      () => {
        if (!controller.signal.aborted) setPolicy("failed");
      },
    );
    return () => controller.abort();
  }, [register, policy]);

  useEffect(() => () => request.current?.abort(), []);

  const mailbox = useCallback(() => {
    return emailInput.current?.value.trim().toLowerCase() ?? "";
  }, [emailInput]);

  const refreshTimer = useCallback(() => {
    const deadline = deadlines.current.get(mailbox()) ?? 0;
    setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
  }, [mailbox]);

  const cooling = remaining > 0;
  useEffect(() => {
    if (!cooling) return;
    const timer = window.setInterval(refreshTimer, 1000);
    return () => window.clearInterval(timer);
  }, [cooling, refreshTimer]);

  function cooldown(seconds: number) {
    deadlines.current.set(mailbox(), Date.now() + seconds * 1000);
    refreshTimer();
  }

  function changeEmail() {
    request.current?.abort();
    request.current = null;
    setSending(false);
    setSent(false);
    setError("");
    if (codeInput.current) codeInput.current.value = "";
    refreshTimer();
  }

  function handleError(error: unknown) {
    if (
      error instanceof ApiError &&
      (error.code === "EMAIL_VERIFICATION_REQUIRED" || error.code === "REGISTRATION_CODE_INVALID")
    ) {
      // The server may have enabled verification while the form was open.
      if (!required) setPolicy({ emailVerification: true });
      codeInput.current?.select();
    }
    setError(registrationProblem(error));
  }

  async function send() {
    const input = emailInput.current;
    if (!required || request.current || remaining || !input?.reportValidity()) return;
    const email = mailbox();
    const controller = new AbortController();
    request.current = controller;
    setSending(true);
    setError("");
    try {
      const result = await api<{ sent: true; retryAfterSeconds: number }>("/auth/register/code", {
        method: "POST",
        body: JSON.stringify({ email }),
        signal: controller.signal,
      });
      if (controller.signal.aborted || email !== mailbox()) return;
      if (result?.sent !== true) throw new Error("发送失败");
      setSent(true);
      cooldown(result.retryAfterSeconds ?? policy.resendSeconds ?? 0);
      if (codeInput.current) {
        codeInput.current.value = "";
        codeInput.current.focus();
      }
    } catch (error) {
      if (controller.signal.aborted || email !== mailbox()) return;
      if (
        error instanceof ApiError &&
        (error.status === 429 || error.code === "REGISTRATION_RATE_LIMIT")
      ) {
        cooldown(
          error.retryAfterMs === undefined
            ? (policy.resendSeconds ?? 0)
            : error.retryAfterMs / 1000,
        );
      }
      handleError(error);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setSending(false);
      }
    }
  }

  return {
    required,
    blocked: register && (typeof policy !== "object" || sending),
    changeEmail,
    handleError,
    field: { policy, sent, sending, remaining, codeInput, send, retry: () => setPolicy("loading") },
  };
}

type CodeProps = ReturnType<typeof useRegistrationCode>["field"] & { disabled: boolean };

export function RegistrationCode({
  policy,
  sent,
  sending,
  remaining,
  codeInput,
  send,
  retry,
  disabled,
}: CodeProps) {
  if (policy === "loading")
    return (
      <p className="registration-hint" role="status">
        正在确认注册要求…
      </p>
    );
  if (policy === "failed")
    return (
      <div className="registration-retry">
        <p role="alert" className="os-auth-error">
          无法读取注册要求。
        </p>
        <button type="button" className="button secondary" onClick={retry}>
          重新加载
        </button>
      </div>
    );
  if (!policy.emailVerification) return null;
  const ttl = policy.codeTtlSeconds;
  const duration = ttl && ttl % 60 === 0 ? `${ttl / 60} 分钟` : `${ttl} 秒`;
  return (
    <div className="registration-code">
      <label htmlFor="registration-code">邮箱验证码</label>
      <button
        className="button secondary registration-send"
        type="button"
        disabled={disabled || sending || remaining > 0}
        onClick={send}
      >
        {sending
          ? "发送中…"
          : remaining > 0
            ? `${remaining} 秒后重发`
            : sent
              ? "重新发送"
              : "发送验证码"}
      </button>
      <input
        id="registration-code"
        ref={codeInput}
        name="code"
        type="text"
        autoComplete="one-time-code"
        inputMode="numeric"
        pattern="[0-9]{6}"
        title="请输入 6 位数字验证码"
        maxLength={6}
        placeholder="6 位数字"
        aria-describedby="registration-hint"
        required
        readOnly={disabled || sending}
      />
      <p id="registration-hint" className="registration-hint" role="status">
        {sent ? "验证码已发送。" : ""}
        {ttl ? `${duration}内有效。` : ""}未收到邮件？请检查垃圾箱。
      </p>
    </div>
  );
}
