# AgencyOS Character Generator and Built-in 64px Art Update (2026-12-15)

**English** | [简体中文](2026-12-15-character-generator-hats.zh-CN.md)

This update adds hat-compatible hair handling to the character generator and refreshes the built-in `AgencyOS-64px` official character pack.

## Character generator

- **Optional `_hat` hair variants**: `packages/character-pack-format` now accepts optional `*_hat.png` (and matching `*_hat_c.png` recolor mask) layers for hair slots (`hair`, `rearHair`, and RPG Maker `FrontHair1/2`, `RearHair1/2`). Wearing any `hat` automatically swaps in the `_hat` variant without adding duplicate hair buttons, and removing the hat restores the base hairstyle. Artists no longer need to draw separate hats per hairstyle.
- **Automatic above-hat clipping fallback**: When a hairstyle does not include a `_hat.png` variant, the generator clips hair pixels protruding above the worn hat's silhouette per cell while keeping bangs, sideburns, braids, and ponytails below or outside the brim intact—covering both upright rows 0–3 and the horizontal downed pose in row 4.
- **End-to-end validation**: Local pack import, `.charpack` / `.card.png` sharing, and GM publishing validate `_hat.png` / `_hat_c.png` layers and reject non-hair targets or orphan variants missing a base hairstyle.

## AgencyOS-64px official pack refresh (Credit: [Doby](https://space.bilibili.com/13608679) · CC0-1.0)

- **Refined chibi base body**: Adopts artist **[Doby](https://space.bilibili.com/13608679)**'s rounded side-profile base body (calibrated standard sRGB lossless PNG), removing the protruding forehead silhouette and unifying character height across all four walking directions.
- **Clean standalone layers and alignment**: Removed leaked skin, eye, and torso-outline fragments from individual component PNGs, eliminated bald-crown leaks and walk-frame vertical jitter, and redrew crisp gold-wire round glasses aligned to the updated eye positions.
- **Surgical recolor masks & adaptive native recoloring**: Ships 18 lossless `*_c.png` masks that exclude eyes, underwear, white dress shirts, socks, and shoes; native AgencyOS packs now preserve hand-painted original colors by default, activate per-channel region-normalized pixel shading as soon as a palette color is picked, and provide a one-click reset to original colors.
- **Included hat-hair variants**: Ships with `hair_p01_hat.png` and `hair_p04_hat.png` plus matching `_hat_c.png` masks alongside the core layers (38 entries total with `manifest.json`).
- **Attribution and license**: Both the built-in `AgencyOS-64px` pack and `AgencyOS-64px.zip` in release `assets-v1.1.0` credit **[Doby](https://space.bilibili.com/13608679)** under **CC0-1.0**.
