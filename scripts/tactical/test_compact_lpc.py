import tempfile
import unittest
from pathlib import Path

from PIL import Image

from compact_lpc import bake


class CompactLpcTests(unittest.TestCase):
    def test_classic_and_export_match_without_resampling(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'full.png'
            atlas = Image.new('RGBA', (832, 1344))
            for row in [8, 9, 10, 11, 20]:
                for col in range(9):
                    atlas.putpixel((64 * col + 7, 64 * row + 51), (row, col, 10, 170))
            atlas.save(path)
            atlas.crop((0, 512, 576, 768)).save(path.with_name('walk.png'))
            atlas.crop((0, 1280, 384, 1344)).save(path.with_name('hurt.png'))
            result = bake(path)
            self.assertEqual(result.size, (192, 320))
            self.assertEqual(bake(path.with_name('walk.png'), split=True).tobytes(), result.tobytes())
            for y, row in enumerate([10, 9, 11, 8]):
                for x, col in enumerate([2, 0, 6]):
                    self.assertEqual(result.getpixel((64*x+7, 64*y+51)), (row, col, 10, 170))
            self.assertEqual(result.getpixel((71, 307)), (20, 5, 10, 170))

    def test_wrong_layout_and_transparent_parts(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'part.png'
            Image.new('RGBA', (832, 1856)).save(path)
            with self.assertRaises(ValueError):
                bake(path, layer=True)
            Image.new('RGBA', (832, 1344)).save(path)
            with self.assertRaises(ValueError):
                bake(path)
            self.assertIsNone(bake(path, layer=True).getbbox())
