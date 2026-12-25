"""Tone the existing paper artwork without changing alpha or nine-slice geometry."""
from pathlib import Path

from PIL import Image, ImageOps

assets = Path(__file__).resolve().parents[2] / 'apps/web/src/coc7/assets'
output = assets / 'night'
output.mkdir(exist_ok=True)

for name in ('parchment', 'sheet-edge', 'leaf-edge', 'panel-edge', 'panel-edge-b',
             'journal-edge', 'scrap-edge', 'note-rust'):
    with Image.open(assets / f'{name}.webp') as source:
        # Map the paper's typical luminance to charcoal, retaining its grain.
        if name == 'parchment':
            # Keep the grain visible even near the paper's average brightness.
            toned = ImageOps.colorize(source.convert('L'), '#121314', '#3a3834',
                                      blackpoint=174, whitepoint=250)
        else:
            toned = ImageOps.colorize(source.convert('L'), '#090b0c', '#42413d',
                                      mid='#262625', midpoint=220)
            tint = source.convert('RGB').point(lambda v: round(v * .22))
            toned = Image.blend(toned, tint, .45)
        if 'A' in source.getbands():
            toned.putalpha(source.getchannel('A'))
        toned.save(output / f'{name}.webp', quality=90, method=6)
