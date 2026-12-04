import assert from "node:assert/strict";
import { test } from "node:test";
import { editProfileDraft, profileChanges } from "../src/platform/profile-draft";

const profile = { displayName: "旧昵称", signature: "旧签名" };

test("an open profile draft does not overwrite a nickname changed in another session", () => {
  const draft = editProfileDraft({}, profile, "signature", " 我的新签名 ");
  assert.deepEqual(profileChanges({ ...profile, displayName: "其他设备的新昵称" }, draft), {
    signature: "我的新签名",
  });
});

test("a reverted field follows the server and an explicitly cleared signature is saved", () => {
  const edited = editProfileDraft({}, profile, "displayName", "临时修改");
  const reverted = editProfileDraft(edited, profile, "displayName", profile.displayName);
  const cleared = editProfileDraft(reverted, profile, "signature", "");
  assert.deepEqual(profileChanges({ ...profile, displayName: "最新昵称" }, cleared), {
    signature: "",
  });
});
