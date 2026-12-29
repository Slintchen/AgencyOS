// A timeout must not abort the caller's lifetime: it may still need to recover or retry.
export function requestTimeout(ms: number, lifetime?: AbortSignal) {
  if (
    typeof AbortSignal.timeout === "function" &&
    (!lifetime || typeof AbortSignal.any === "function")
  ) {
    const timeout = AbortSignal.timeout(ms);
    return { signal: lifetime ? AbortSignal.any([lifetime, timeout]) : timeout };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => {
    dispose();
    controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
  }, ms);
  function dispose() {
    clearTimeout(timer);
    lifetime?.removeEventListener("abort", cancel);
  }
  function cancel() {
    dispose();
    controller.abort(lifetime?.reason);
  }
  if (lifetime?.aborted) cancel();
  else lifetime?.addEventListener("abort", cancel, { once: true });
  return { signal: controller.signal, dispose };
}
