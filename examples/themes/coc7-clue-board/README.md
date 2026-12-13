# Example theme: 深渊线索板 (CoC7 clue board)

**English** | [简体中文](README.zh-CN.md)

A format `1` theme for the home page, module hall and platform workspace frame. Installing it does not install the CoC7 rules module or change any module card. It shows what a theme can do with the [theme SDK](../../../docs/themes.md):

- **Home page** (`sections` layout): an aged-parchment page for Call of Cthulhu 7th edition groups, with a hero and a wax seal, a quote, four features on index cards, a note for Keepers and a telegram-style call to action. Words, colours (day and night) and type are all in `theme.json`.
- **Module hall** (`board` layout): a cork clue board in a wooden frame. Every module card is pinned to the board, some straight and some at an angle of up to 4°, the pins are joined by red string, and four handwritten clues are pinned among the cards. The cards themselves keep the look their rules modules declare. The hall's `shell` turns the workspace's sidebar and top bar into a dark walnut panel around the board, with the current page as a pinned parchment label. The profile and host-grant pages become a parchment case sheet on the same dark desk, their forms on index cards.
- **Stylesheet** (`theme.css`): finishing touches for the official Web client only, all scoped to `[data-theme="coc7-clue-board"]`: the parchment grain and vignette, a stamp-like kicker, ornamental rules between sections, the index cards and the telegram, a typewriter kicker and an 未结 stamp on the hall's heading, wood grain on the workspace's frame, and parchment grain and index cards on its other pages. It never styles a module card.

| File | |
| --- | --- |
| `theme.json` | The manifest. `$schema` points at the repository's schema, so editors check it. |
| `theme.css` | The stylesheet. |
| `seal.svg` | The wax seal in the hero. |
| `rule.svg` | The ornamental rule between sections, used from `theme.css`. |

## Install it

In the server's `.env`:

```
AGENCY_THEMES=./examples/themes/coc7-clue-board
```

Restart the server, open the Web client and pick **深渊线索板** with the 主题 button (in the platform home page's footer or the module hall's header). Add `AGENCY_DEFAULT_THEME=coc7-clue-board` to show it to everyone who has not picked a theme.

## Make your own from it

Copy the folder, change `id` and `name`, then edit the words, palettes and notes. Keep the `[data-theme="…"]` scope in the stylesheet in step with the new `id`. To change only the hall, delete `home` (and the home rules in `theme.css`); to change only the home page, delete `hall`.

## Licence

Like the other examples, this theme (manifest, stylesheet and images) is under the [MIT License](../../LICENSE). The images were drawn for this example; they use no Chaosium or Miskatonic Repository material. Call of Cthulhu is a trademark of Chaosium Inc.; this example is not affiliated with or endorsed by Chaosium.
