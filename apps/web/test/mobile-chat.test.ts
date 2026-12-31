import assert from "node:assert/strict";
import test from "node:test";
import { copyBody, quoteOf, unreadAfter, withReply } from "../src/platform/chat/mobile";

const message = { id: "1", kind: "text", text: "第一行\n第二行", authorName: "主持" };
const hall = { ...message, scene: { id: "a", name: "大厅" } };
const faction = { ...message, faction: "a" };

test("三种记录：复制保留原文，发送才合成单行摘要，不切断表情字符", () => {
  assert.equal(copyBody(message), message.text);
  assert.equal(withReply("回复", 2000, message, "table", {}), "「主持：第一行 第二行」\n回复");
  assert.equal(
    quoteOf({ id: "2", kind: "text", senderName: "特工", text: "内容" }, "table"),
    "「特工：内容」",
  );
  const coc = { id: "3", kind: "text", author: "调查员", content: "🙂".repeat(110) };
  assert.equal(quoteOf(coc, "table"), `「调查员：${"🙂".repeat(100)}…」`);
});

test("不引用私聊、守密人记录、撤回内容、系统消息或暗骰；只读也不能引用", () => {
  for (const fields of [
    { botPrivate: true },
    { visibility: "keeper" },
    { visibility: "private" },
    { retractedAt: "now" },
    { kind: "roll" },
    { kind: "system" },
    { kind: "image" },
  ])
    assert.equal(quoteOf({ ...message, ...fields }, "table"), null);
  assert.equal(copyBody({ ...message, retractedAt: "now" }), "");
  assert.equal(quoteOf(message, null), null);
});

test("全频道视图下引用检查实际目标，场景和阵营同名也不互通", () => {
  assert.equal(quoteOf(hall, "table"), null);
  assert.equal(quoteOf(faction, "#a"), null);
  assert.equal(quoteOf(message, "@a"), null);
  assert.ok(quoteOf(hall, "#a"));
  assert.ok(quoteOf(faction, "@a"));
  for (const to of [{}, { scene: "b" }, { faction: "a" }, { scene: "a", faction: "a" }])
    assert.throws(() => withReply("收到", 2000, hall, "#a", to), /变更/);
  assert.equal(
    withReply("收到", 2000, faction, "@a", { faction: "a" }),
    "「主持：第一行 第二行」\n收到",
  );
});

test("引用不把指令当成公聊，不截断用户回复；无引用时原样交给既有发送逻辑", () => {
  for (const text of [" /bot .ra 侦察", ".r d6", "\\rh d6", "/骰娘私聊 .r d6"]) {
    assert.throws(() => withReply(text, 6000, message, "table", {}), /指令/);
    assert.equal(withReply(text, 6000, undefined, null, {}), text);
  }
  assert.throws(() => withReply("文".repeat(2000), 2000, message, "table", {}), /2000/);
});

test("未读只计上次尾部之后的行，向前翻页、刷新、换频道不计入", () => {
  const seen = {};
  assert.equal(unreadAfter([{}, seen], undefined), 0);
  assert.equal(unreadAfter([{}, {}, seen], seen), 0);
  assert.equal(unreadAfter([{}, {}, seen, {}, {}], seen), 2);
  assert.equal(unreadAfter([{}, {}], seen), 0);
});
