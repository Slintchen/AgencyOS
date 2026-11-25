# AgencyOS v1.0.0-rc.3

**English** | [简体中文](2026-11-26-coc-parchment.zh-CN.md)

This candidate is for internal testing. Feedback on the CoC7 pages will determine whether a second design pass is needed. The public release date is pending.

## Web

- The CoC7 module gets a parchment redesign across the investigation dashboard, character sheets, scenario pages, rooms and dialogs. It includes a bronze mark and a replaceable dashboard illustration. The current illustration is a placeholder.
- AgencyOS gets a new logo across the Web app and a matching browser tab icon. Both READMEs show the updated home page.

## Licensing and credits

- Original program code is licensed under AGPL-3.0-or-later. The About page links to the standard license and bilingual additional terms for attribution, origin and names. The English text of the additional terms governs.
- The About page credits 亚楠观光团团长 for the site artwork, licensed under CC BY-SA 4.0. Licensed Triangle Agency materials and fonts retain their own terms. Example clients are licensed under MIT. See [licensing and credits](../../SOFTWARE_LICENSE.md).

## Deployment and validation

- The public API contract remains **1.4.0**, with a minimum client contract of **1.0.0**. The update requires no database migration or configuration changes.
- Use the full deployment package for upgrades. It includes Noto Serif SC, IM Fell English and Special Elite. See [packaged deployment](../packaged-deployment.md).
- The reviewed UI branch passed CI, including 69 contract tests and the independent client. Browser regression testing used Edge. A settlement check initially used a full advancement track. With a track that had room, all 20 checks in that group passed.
