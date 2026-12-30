import assert from "node:assert/strict";
import test from "node:test";
import { createElement, createRef, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "../src/api";
import { RegistrationCode, registrationPolicy, registrationProblem } from "../src/RegistrationCode";

const policy = {
  emailVerification: true,
  codeTtlSeconds: 600,
  resendSeconds: 60,
  humanVerification: "off",
};

function field(overrides: Partial<ComponentProps<typeof RegistrationCode>> = {}) {
  return renderToStaticMarkup(
    createElement(RegistrationCode, {
      policy,
      codeInput: createRef<HTMLInputElement>(),
      remaining: 0,
      sending: false,
      sent: false,
      disabled: false,
      send: async () => assert.fail(),
      retry: () => assert.fail(),
      ...overrides,
    }),
  );
}

test("注册策略读取使用公开接口，仅不存在的接口回退为旧服注册", async (t) => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, "sessionStorage", storage);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  const { signal } = new AbortController();
  let status = 200;
  let data: unknown = policy;
  const fetch = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/api/v1/auth/registration-policy");
    assert.equal(init.signal, signal);
    assert.equal(init.cache, "no-store");
    return Response.json({ data }, { status });
  });
  assert.deepEqual(await registrationPolicy(signal), policy);
  data = {};
  await assert.rejects(registrationPolicy(signal), /注册策略无效/);
  for (status of [404, 405]) {
    assert.deepEqual(await registrationPolicy(signal), { emailVerification: false });
  }
  status = 503;
  await assert.rejects(registrationPolicy(signal), { status: 503 });
  fetch.mock.mockImplementation(async () => {
    throw new Error("offline");
  });
  await assert.rejects(registrationPolicy(signal), { code: "NETWORK_ERROR" });
});

test("旧服或关闭验证不渲染验证码；读取失败能在表单内重试", () => {
  assert.equal(field({ policy: { emailVerification: false } }), "");
  assert.match(field({ policy: "loading" }), /role="status"/);
  assert.match(field({ policy: "failed" }), /role="alert".*type="button".*重新加载/);
});

test("验证码保留前导零，支持粘贴和系统自动填充，发信不提交表单", () => {
  const html = field();
  assert.equal(html.match(/<input/g)?.length, 1);
  assert.match(html, /<label for="registration-code">邮箱验证码/);
  assert.match(html, /type="button"[^>]*>发送验证码/);
  assert.match(html, /<input[^>]*name="code"/);
  assert.match(html, /<input[^>]*type="text"/);
  assert.match(html, /autocomplete="one-time-code"/i);
  assert.match(html, /inputmode="numeric"/i);
  assert.match(html, /pattern="\[0-9\]\{6\}"/);
  assert.match(html, /maxlength="6"/i);
  assert.match(html, /aria-describedby="registration-hint"/);
  assert.match(html, /<input[^>]*required/);
  assert.match(html, /10 分钟内有效.*垃圾箱/);
  assert.doesNotMatch(html, /验证码已发送|disabled/);
});

test("发送中、冷却及提交期间禁用发信，冷却结束可重发，收信提示不随秒数重复播报", () => {
  assert.match(field({ sending: true }), /disabled="">发送中/);
  assert.match(field({ disabled: true }), /disabled="">发送验证码/);
  const cooling = field({ sent: true, remaining: 7 });
  assert.match(cooling, /disabled="">7 秒后重发/);
  assert.match(
    cooling,
    /role="status">验证码已发送。10 分钟内有效。未收到邮件？请检查垃圾箱。<\/p>/,
  );
  assert.match(field({ sent: true }), /type="button">重新发送/);
  assert.match(field({ policy: { ...policy, codeTtlSeconds: 90 } }), /90 秒内有效/);
});

test("注册验证错误有可操作的提示，不回显原始服务错误", () => {
  for (const [code, text] of Object.entries({
    EMAIL_VERIFICATION_REQUIRED: "获取并填写",
    REGISTRATION_CODE_INVALID: "最新邮件",
    REGISTRATION_RATE_LIMIT: "频繁",
    REGISTRATION_UNAVAILABLE: "暂时不可用",
  })) {
    const message = registrationProblem(new ApiError("internal", 400, code));
    assert.ok(message.includes(text));
    assert.doesNotMatch(message, /internal/);
  }
  assert.equal(
    registrationProblem(new ApiError("请修改昵称", 400, "VALIDATION_ERROR")),
    "请修改昵称",
  );
});
