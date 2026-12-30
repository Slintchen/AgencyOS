export function registrationMail(
  code: string,
  ttlSeconds: number,
  locale: "zh-CN" | "en" = "zh-CN",
) {
  if (typeof code !== "string" || !/^\d{6}$/.test(code))
    throw new RangeError("Invalid registration code");
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0)
    throw new RangeError("Invalid code lifetime");

  const minutes = ttlSeconds % 60 === 0;
  const duration = minutes ? ttlSeconds / 60 : ttlSeconds;
  const unit = minutes ? "minute" : "second";
  const en = locale === "en";
  const title = en ? "Registration code" : "注册验证码";
  const subject = `AgencyOS · ${title}`;
  const purpose = en
    ? `Use this code only to register your AgencyOS account. It expires in ${duration} ${unit}${duration === 1 ? "" : "s"}.`
    : `此验证码仅用于注册 AgencyOS 账号，${duration} ${minutes ? "分钟" : "秒"}内有效。`;
  const warning = en
    ? "Never share this code with anyone. If you didn’t request it, ignore this email."
    : "请勿将验证码透露给任何人。如非本人操作，请忽略此邮件。";

  const text = `${subject}${en ? ": " : "："}${code}\n\n${purpose}\n${warning}`;
  const html = `<!doctype html>
<html lang="${en ? "en" : "zh-CN"}">
<body style="margin:0;padding:24px 12px;background:#f4f6fa;color:#17243f;font:16px/1.6 Arial,sans-serif">
  <div style="max-width:480px;margin:0 auto;background:#fff;border-top:4px solid #3354a5;padding:24px">
    <h1 style="margin:0;font-size:20px">${subject}</h1>
    <p style="margin:16px 0">${purpose}</p>
    <p dir="ltr" style="margin:0;padding:12px;background:#edf2ff;color:#203f89;text-align:center;font:bold 32px monospace;letter-spacing:4px">${code}</p>
    <p style="margin:20px 0 0;color:#48566d;font-size:14px">${warning}</p>
  </div>
</body>
</html>`;
  return { subject, text, html };
}
