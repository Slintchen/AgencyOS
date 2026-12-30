import assert from "node:assert/strict";
import test from "node:test";
import { disabledHumanVerification } from "../src/platform/human-verification.js";
import { registrationMail } from "../src/platform/registration-mail.js";

test("registration mail defaults to Chinese and keeps the six-digit code intact", () => {
  const mail = registrationMail("001234", 600);
  assert.deepEqual(mail, registrationMail("001234", 600, "zh-CN"));
  assert.match(mail.subject, /注册验证码/);
  assert.doesNotMatch(mail.subject, /001234/);
  for (const body of [mail.text, mail.html]) {
    assert.deepEqual(body.match(/\d{6}/g), ["001234"]);
    assert.match(body, /仅用于注册.*10 分钟/);
    assert.match(body, /请勿.*透露.*忽略/);
  }
  assert.doesNotMatch(mail.html, /https?:|\b(?:src|href)=|url\(|<(?:script|style|link|img)\b/i);
});

test("English registration mail states the exact expiry without rounding up", () => {
  for (const [ttl, expiry] of [
    [90, "90 seconds"],
    [60, "1 minute"],
    [1, "1 second"],
  ] as const) {
    const mail = registrationMail("098765", ttl, "en");
    assert.match(mail.subject, /Registration code/);
    for (const body of [mail.text, mail.html]) {
      assert.ok(body.includes(expiry));
      assert.match(body, /098765/);
      assert.match(body, /Never share.*ignore/);
    }
  }
});

test("registration mail rejects non-digits, wrong lengths and invalid lifetimes", () => {
  for (const code of ["12345", "1234567", "123 45", "<test>", "123456\n"]) {
    assert.throws(() => registrationMail(code, 600), RangeError);
  }
  for (const ttl of [0, -1, 0.5, NaN, Infinity]) {
    assert.throws(() => registrationMail("123456", ttl), RangeError);
  }
});

test("disabled human verification requires no token for either registration action", async () => {
  assert.equal(disabledHumanVerification.mode, "off");
  for (const action of ["registration-code", "register"] as const) {
    assert.equal(await disabledHumanVerification.verify({ action, ip: "127.0.0.1" }), true);
  }
});
