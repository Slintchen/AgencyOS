# Web redesign and dialog drafts — 2026-11-24

**English** | [简体中文](2026-11-24-agency-web.zh-CN.md)

Merged: the 9 commits of `ui/agency-web` (`7624b12..bc73611`), fast-forwarded to `main` after review, without a merge commit. Public contract stays **1.4.0**, minimum **1.0.0**; application version stays `1.0.0-rc.1`. Web only: the server, contract and database are unchanged and other clients are unaffected.

## Redesign (Triangle Agency module)

- The home page, sign-in, workstation, missions, field room, reports, personnel files, library and about page are rebuilt on the official licensed assets: red page spine and folios, red headings, outlined callouts and licensed icons, with colours and fonts defined in one place. See [visual direction](../visual-direction.md) (Chinese).
- The platform presents itself under its own AgencyOS mark and name and does not use the Triangle Agency main logo. The home page, sign-in page, workspace footer and about page carry the "Agency Compatible" mark and the notice required by the licence.
- Latin and numeral headings use Poppins (SIL OFL 1.1); Chinese stays on HarmonyOS Sans SC. Ownership of the font and licensed assets is recorded in [SOFTWARE_LICENSE.md](../../SOFTWARE_LICENSE.md).
- Triangle Agency icons, notice and styles live in `apps/web/src/agency/`; files shared with CoC7 do not import it. CoC7 keeps its look and only gains draft and conflict notices and readable inputs while locked.

## Dialog drafts (Triangle Agency and CoC7)

- Closing a dialog by accident no longer loses its contents: they return on reopening, with a notice and a way to start over. Dragging a text selection out of a dialog no longer closes it.
- Covered: mail, announcements, mission creation, mission settlement, chaos and rolls; in CoC7, sheet import, card review, resources, growth, items and equipment, scenarios, NPCs, combat setup, public and private checks, custom dice, backpack and private messages.
- Drafts are kept in memory only and dropped on successful submission, page reload, sign-in and sign-out. Sign-in sessions are isolated: a request answering after sign-out cannot write into the next account's drafts.

## Contents changed elsewhere

- Scenario and NPC drafts are kept per field, so untouched fields take newer values. On reopening, edited fields that changed elsewhere take the newer value and are named; a conflict while editing a scenario lists the latest value, and saving waits for a choice.
- A resource draft is not restored once the sheet has moved on, and an equipment draft only applies to the item it was made over. Fighters whose sheet changed must be selected again, and combat setup rechecks them before starting.
- Backpack actions follow the item itself and never reach another item that took its slot.
- If the chaos total changes while its dialog is open, it must be entered again.

## No repeated submissions

- While a request is being sent, the form and its "clear" button are locked and the dialog cannot be closed.
- The sending state is kept with the draft: leaving the page and coming back keeps the lock. The CoC7 resource form is locked per character, so a new sheet version does not unlock it.
- The combat roster is locked while it is rechecked; closing the dialog during the recheck calls the start off.

## Other fixes

- Selecting an agent without a report highlights that agent and says so, instead of claiming nobody has submitted.
- Opening the settlement, end-mission or chaos dialog clears errors left by an earlier action.

## Deployment

- No data migration and no configuration change.
- Poppins font files were added. **Do not use `--reuse-fonts` when upgrading from a version without this update**; use the full package, see [packaged deployment](../packaged-deployment.md).
- Reload the page to get the new interface; unsent contents in pages opened before the update are not kept.

## Validation

- CI passed at the branch tip `bc73611`: formatting, ESLint, knowledge base, release scripts, build, contract tests, API snapshot and independent client.
- Browser behaviour tests against a real server with an isolated database: 172 checks in 9 groups passed. Resources, card review, growth, custom dice and mission settlement were also tested with delayed answers, and each applied once.
- Not tested: import confirmation and private messages with delayed answers; physical phones and other browsers.
- The home page screenshot in the README shows the new interface.

## Known limits

- If a request took effect but its answer was lost (for example when offline), the form unlocks. Submitting a public check again rolls again, as the server does not deduplicate it yet; growth and custom dice can also apply again when the dialog is closed, reopened and submitted.
- The chaos API has no version check: of two nearly simultaneous changes, the later one wins. Fighters are rechecked in the browser, so a change between that recheck and the server handling the start is not caught.
- Reloading while sending drops the lock and the draft; if a request hangs, the dialog can only be closed once the browser reports an error.
