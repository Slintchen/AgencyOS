/** Recognize the draft before it is complete: never fall back to the public channel. */
export const isBotWhisper = (text: string) => /^\s*[/.\\](?:骰娘私聊|bot)(?:\s|$)/iu.test(text);

export function privateCommand(text: string) {
  if (!isBotWhisper(text)) return null;
  const command = text.trim().replace(/^[/.\\](?:骰娘私聊|bot)\s*/iu, "");
  if (!/^[/.\\]/u.test(command)) throw Error("私聊骰娘示例：/bot .ra 侦察");
  return command;
}
