# Platform Theme SDK

**English** | [简体中文](themes.zh-CN.md)

**Manifest format**: `format: 1` · **Capability**: `themes.v1` (contract `1.16.0+`) · **Related**: [Module SDK](module-sdk.md) · [Documentation index](README.md)

A theme changes how the platform's **home page**, its **module hall**, or both look. Anyone can make one: a theme is a folder of data (a `theme.json` manifest and the files it uses), never code, so installing it runs nothing on the server. The platform draws a few layouts for each surface; a theme picks one, fills in its words, colours, type and images, and may add a stylesheet for the official Web client.

A hall theme can also dress the platform workspace, including the profile and host-grant pages. Module cards and resume-table cards keep their owning module’s [appearance declaration](module-sdk.md#3-module-hall-card-artwork-card). Theme format `1` is independent of the module SDK version. Themes do not add business actions or grant permissions.

[`examples/themes/coc7-clue-board`](../examples/themes/coc7-clue-board/README.md) is a complete example: a CoC7-style home page and a clue-board hall where module cards are pinned at different angles and joined by red string.

## Installing a theme

The built-in themes are `agencyos` (AgencyOS风格, the default platform home and module card grid), `standard` (platform home and dossier hall), `simple` (platform home and grid hall) and `triangle-agency` (corporate home only). Install additional themes in `.env`.

```
AGENCY_THEMES=./examples/themes/coc7-clue-board
AGENCY_DEFAULT_THEME=coc7-clue-board
```

- `AGENCY_THEMES`: theme folders, comma separated, relative to the platform's root folder (or absolute). An entry may also name the folder's `theme.json`.
- `AGENCY_DEFAULT_THEME`: the theme a browser shows until its user picks one. Unset, or naming a theme that is not installed, it is `agencyos`.

The server reads themes when it starts. One that cannot be read (no `theme.json`, invalid JSON, a manifest that fails the schema, a file it names that the folder lacks, a file over the size limit, an id already taken) is refused with the reason in the server log; the others load as usual. Restart the server after changing a theme.

A theme runs no server code, but its stylesheet can change pages and load external resources. Install only themes you trust. Supported files in the theme directory are publicly readable, even if the manifest does not reference them; do not store secrets, private handouts or GM notes there.

## How players pick a theme

The official Web client has a **主题** (Theme) button in the home page's top bar, in the corporate home page's footer and in the module hall's header. The pick is kept in the browser (not in the account), per surface: picking a theme that changes only the hall leaves the home page as it was. Each surface shows the user's pick, else the deployer's default, else `agencyos`; a pick that names a theme no longer installed falls back the same way.

## The folder

```
my-theme/
  theme.json      the manifest (required)
  theme.css       a stylesheet (optional)
  seal.svg        images, fonts: any other files the theme uses
```

Every file sits directly in the folder (no sub-folders). Names start with a letter or digit, use only letters, digits, `.`, `_` and `-`, have at most 80 characters before the extension and end in one of `.css`, `.svg`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.avif`, `.gif`, `.woff`, `.woff2`. Other files are not served. `theme.json` may be at most 256 KB and each other file at most 4 MB.

## theme.json

Set `"$schema"` to a relative path from `theme.json` or a URL for [`contracts/theme-v1.schema.json`](../contracts/theme-v1.schema.json). Editors can then validate the manifest; the server ignores this field. The example assumes `examples/themes/my-theme/theme.json`.

```json
{
  "$schema": "../../../contracts/theme-v1.schema.json",
  "format": 1,
  "id": "my-theme",
  "name": "我的主题",
  "version": "1.0.0",
  "description": "One or two sentences shown in the theme picker.",
  "author": "Your name",
  "stylesheet": "theme.css",
  "home": { "layout": "sections", "sections": [{ "type": "hero", "title": "Welcome" }] },
  "hall": { "layout": "board" }
}
```

| Field | |
| --- | --- |
| `format` | Required, `1`. A server refuses formats it does not read. |
| `id` | Required. Lower-case letters, digits and `-`, starting with a letter, 2–40 characters. Unique on the server; `agencyos`, `standard`, `simple` and `triangle-agency` are taken. |
| `name` | Required. Up to 24 characters, shown in the theme picker. |
| `version` | Required. `MAJOR.MINOR.PATCH`, optionally with a `-pre-release`. Raise it when you change a file: file URLs carry it, so browsers fetch the new files. |
| `description` | Up to 240 characters; `\n` breaks a line. |
| `author` | Up to 60 characters. |
| `stylesheet` | A `.css` file in the folder, applied by the official Web client while the theme is shown. |
| `home` | How the home page looks. |
| `hall` | How the module hall looks. |

A theme needs `home`, `hall` or both. Text fields are trimmed, may not be empty and may not contain control characters; only those described as such may break into lines with `\n`. Unknown fields are refused, so a typo shows up when the server starts rather than being silently ignored.

### Colours, type and background

`home` (in the `sections` layout) and every `hall` take the same look fields:

| Field | |
| --- | --- |
| `palette` | Colours as `#RRGGBB`: `background` (behind everything), `surface` (the paper or panels on it), `ink` and `muted` (text), `accent` (highlights and main buttons), `line` (borders and rules). Each is optional; the layout's own colour stands in. |
| `darkPalette` | The same keys for night mode, laid over `palette`: give only the colours that change. |
| `typography` | `heading` and `body`, each one of `sans`, `serif`, `mono`, `typewriter` or `oldstyle` (an old-style book face). Clients map these to fonts they have. |
| `background` | An image file in the folder, repeated behind the whole surface. |

### Home page layouts

- `{"layout":"platform"}` shows the platform home. `{"layout":"agency"}` shows Triangle Agency. Branch sites are edited by their managers independently of personal themes.
- `{"layout": "sections", ...}`: a page of sections, top to bottom, between the platform's top bar (brand, about, sign-in or module hall, theme picker) and its footer (credits and legal notice, which a theme cannot remove). Besides the look fields it takes `brand` (up to 30 characters, shown next to the platform's name) and `sections` (1–12):

| Section | Fields |
| --- | --- |
| `hero` | `title` (required, up to 80, lines allowed), `kicker` (40), `subtitle` (160), `body` (600), `image` (a file), `actions` (up to 3) |
| `features` | `items` (1–9, each `title` up to 40, `text` up to 300, optional `icon` file), `title` (80), `intro` (400) |
| `quote` | `text` (required, 400), `source` (80) |
| `text` | `paragraphs` (1–8, each up to 1000), `title` (80) |
| `callout` | `title` (required, 80), `actions` (required, 1–3), `text` (400) |

An action is `{"label": "…", "to": "…", "style": "primary" | "secondary"}` with a label of up to 20 characters. `to` names a platform page, never a URL: `start` (sign up; the module hall once signed in), `login` and `gm-login` (sign-in pages; hidden once signed in), `hall` (the module hall) and `about` (the page about the platform).

### Module hall layouts

Every hall layout takes the look fields and three words: `title` (up to 30, default 模块大厅), `kicker` (a line above the title, 60) and `intro` (a line under it, 240, lines allowed).

A hall theme also dresses the workspace's **frame**, the sidebar and the top bar around the hall, so the hall never sits in a frame of another style. The frame keeps that look on every page of the workspace (the hall, the profile, host grants), and takes it off again when the user picks a hall theme without one. Its look is `shell`, with the same fields as the others: `palette` (`background` is the sidebar and top bar, `surface` the toggles and highlighted rows on them, `ink`, `muted`, `accent` and `line` as elsewhere), `darkPalette`, `typography` (`heading` for the platform's name and the top bar's title, `body` for the rest) and `background`. Without `shell` the frame takes the hall's `palette.surface` as its background and the hall's `ink`, `muted`, `accent`, `line` and type. Give a dark frame light `ink`: on a dark background the platform's logo sits on a plate of that colour.

The workspace's **other pages** (the profile, host grants, and the dialogs they open) follow the hall theme too: each sits on a sheet of the hall's paper (`palette.surface`, its cards a shade lighter than the sheet) against the hall's wall (`palette.background` and `background`), in the hall's `ink`, `muted`, `accent`, `line` and type, with `darkPalette` at night. Status colours (warnings, errors) follow the sheet: light ones on light paper, dark ones on dark paper.

- `{"layout": "grid"}`: the module cards in a plain grid.
- `{"layout": "dossier"}`: clipped paper on a desk, each module in a folder with a tab and a pocket. Also takes `steps` (up to 6 words of up to 12 characters, shown in order under the heading) and `folder` (the folders' colour).
- `{"layout": "board"}`: a pin board. Each card is pinned at its own angle, the pins are joined by string, and the theme's notes are pinned among the cards. Also takes:

| Field | |
| --- | --- |
| `surface` | `cork` (default) or `felt`. |
| `pins` | 1–6 pin head colours, used in turn. |
| `string` | The string's colour. |
| `tilt` | The largest angle a card is pinned at, 0–8 degrees (default 3). Cards get different angles from a fixed pattern, some straight; `0` pins every card straight. Narrow screens halve it. |
| `notes` | Up to 8 notes of up to 80 characters (lines allowed), pinned among the cards. They are decoration: screen readers skip them. |

`palette.background` is the wall around the hall and around the workspace's other pages; `surface`, `ink`, `muted`, `accent` and `line` colour the hall's own heading and the other pages' sheet, never the module cards.

## The stylesheet

The official Web client loads `stylesheet` while a surface shows the theme and removes it when the user picks another. Other clients ignore it, so a theme should look right without it: put words, colours and type in `theme.json` and use the stylesheet for finishing touches.

- Scope every rule to the element the platform marks with your theme's id: `.theme-home[data-theme="my-theme"]` on the home page, `.module-directory[data-theme="my-theme"]` in the hall and `.platform-app[data-theme="my-theme"]` for the workspace's frame and its other pages (the stylesheet stays loaded on every page of the workspace while your hall theme is picked; the sheet of the other pages is `.platform-page[data-page-theme]`). Night mode adds `data-scheme="dark"` on the home page; in the workspace use the platform's `.platform-app[data-platform-theme="dark"]`.
- Never style `.module-card` or anything inside it: cards belong to their modules.
- `url()` is relative to the stylesheet, so `url("rule.svg")` is the file `rule.svg` in your folder.
- The palette is available as `--theme-background`, `--theme-surface`, `--theme-ink`, `--theme-muted`, `--theme-accent` and `--theme-line` (only the colours the theme gives), the fonts as `--theme-font-heading` and `--theme-font-body`, and the background image as `--theme-background-image`.

Class names you may rely on:

| Surface | Classes |
| --- | --- |
| Home (`sections`) | `theme-home`, `theme-home-bar`, `theme-home-brand`, `theme-home-nav`, `theme-home-main`, `theme-home-footer`; `theme-section` with `theme-hero`, `theme-features`, `theme-quote`, `theme-text`, `theme-callout`; `theme-kicker`, `theme-hero-title`, `theme-hero-subtitle`, `theme-hero-body`, `theme-hero-image`, `theme-section-title`, `theme-section-intro`, `theme-feature-list`, `theme-feature`, `theme-feature-icon`, `theme-actions`, `theme-action` (`is-primary`, `is-secondary`), `theme-picker-trigger` |
| Hall (all layouts) | `module-directory`, `module-directory-head`, `hall-kicker`, `hall-intro`, `module-directory-version` |
| Hall (`board`) | `hall-board`, `hall-board-head`, `hall-board-field`, `hall-board-strings`, `hall-pinned` (`is-card`, `is-note`), `hall-pin` |
| Workspace pages | `platform-page` (the sheet, with `data-page-theme` and `data-page-tone` `light` or `dark`), `p-head`, `p-card`, `p-card-head`, `p-btn` (`primary`, `danger`, `ghost`, `small`), `p-field`, `p-input`, `p-select`, `p-textarea`, `p-alert`, `p-badge`, `p-data-table`, `p-empty`, `platform-modal`, `platform-modal-head` |
| Workspace frame | `platform-sidebar`, `platform-brand`, `platform-brand-mark`, `platform-brand-text`, `platform-theme-toggle`, `platform-nav-section`, `platform-nav` (its links; the current page's is `active`), `platform-sidebar-footer`, `platform-topbar`, `platform-topbar-title`, `platform-topbar-right` |

Other class names may change between platform versions.

## Files on the server & SDK exports

- **Public endpoints**: `GET /api/v1/themes` (no sign-in) lists the installed themes with every file name turned into a URL, and `GET /api/v1/themes/{id}/files/{name}` serves a file. Both are part of the public contract (`1.16.0`, capability `themes.v1`) and described in [the OpenAPI document](../contracts/openapi-v1.json). Files are served with their type, cached for a day and with a policy that stops an SVG opened on its own from running script or loading anything from elsewhere.
- **JSON Schema & SDK exports**: the editor schema lives at [`contracts/theme-v1.schema.json`](../contracts/theme-v1.schema.json) (generated from `apps/server/src/sdk/theme.ts` via `npm run api:export`). Tooling and integrations can also import `themeFormat`, `themeManifest`, `servedTheme`, `themeFileName`, `type ThemeManifest` and `type ServedTheme` directly from `@agencyos/module-sdk`.

### Limits & security quick reference

| Constraint | Rule |
| --- | --- |
| Manifest `theme.json` | Required, `format: 1`, max `256 KB`, unknown keys rejected |
| Asset files | Max `4 MB` each, flat in the theme root folder (no sub-folders) |
| Allowed extensions | `.css`, `.svg`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.avif`, `.gif`, `.woff`, `.woff2` |
| Stylesheet scope | Scope every rule under `[data-theme="<id>"]`; never style `.module-card` |
| Security policy | Themes run zero server code; standalone SVGs disallow scripts and external loads |

## Checking a theme

1. Point `$schema` at the schema and fix what your editor marks.
2. Add the folder to `AGENCY_THEMES` of a local server (see [the development guide](development.md)) and start it. A refused theme is logged with the reason.
3. Open the Web client, pick the theme with the 主题 button and look at both surfaces in day and night mode and on a narrow window.
