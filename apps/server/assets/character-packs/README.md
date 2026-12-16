# AgencyOS-64px official character art

The character PNGs under `agencyos-64px/parts/` are authored by **[Doby](https://space.bilibili.com/13608679)** (refined chibi base body and modular layers) and released under **CC0-1.0** as declared in `manifest.json`. They are separate from the license of the platform software.

This source directory ships with the server. The authenticated character pack catalog delivers a validated ZIP with its root declaration and editable PNG layers (including optional `*_hat.png` hat-compatible hair variants and `*_c.png` recolor masks). It contains no RPG Maker installation resources.

The web client's build packs the same files into its own copy, `/character-packs/agencyos-64px.zip`, to draw the pawns of tactical maps without an account. Those maps name the body type and the parts by number (`pack1:agencyos-64px:标准:body1.hair4`, see [Pawn looks](../../../../docs/tactical-map.md#pawn-looks)). Do not rename, remove or reuse a folder or number that was released. Give new parts new numbers. `apps/web/test/pack-pawns.test.ts` checks this.
