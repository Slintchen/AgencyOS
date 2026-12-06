import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_HALL_THEME,
  dossierCode,
  HALL_THEMES,
  parseHallTheme,
} from "../src/platform/hall-theme.ts";

test("hall themes: standard is the default and dossier is offered", () => {
  assert.equal(DEFAULT_HALL_THEME, "standard");
  assert.deepEqual(
    HALL_THEMES.map((theme) => theme.id),
    ["standard", "dossier"],
  );
  assert.equal(new Set(HALL_THEMES.map((theme) => theme.label)).size, HALL_THEMES.length);
});

test("hall themes: a stored value is used only when it names a known theme", () => {
  assert.equal(parseHallTheme("dossier"), "dossier");
  assert.equal(parseHallTheme("standard"), "standard");
  for (const stored of [null, undefined, "", "Dossier", "retro", 1, {}]) {
    assert.equal(parseHallTheme(stored), "standard");
  }
});

test("hall themes: folder codes come from the module id", () => {
  assert.equal(dossierCode("ta", 0), "TA");
  assert.equal(dossierCode("coc7", 1), "COC7");
  assert.equal(dossierCode("dice-chat", 2), "DICECHAT");
  assert.equal(dossierCode("a-very-long-module-id", 3), "AVERYLONGM");
  assert.equal(dossierCode(null, 4), "#5");
  assert.equal(dossierCode("---", 5), "#6");
});
