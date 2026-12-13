"""Pack 64px LPC walk + down poses with Pillow. Never fetch the upstream repository.

python scripts/tactical/compact_lpc.py INPUT OUTPUT --credits CREDITS.txt
INPUT: a classic PNG or directory of classic PNGs. With --split, a directory
tree of walk.png + hurt.png pairs. --layer allows empty garment frames.
"""
import argparse
import hashlib
import json
from pathlib import Path
from shutil import copyfile

from PIL import Image


def read(path, dimensions):
    with Image.open(path) as source:
        if source.format != 'PNG' or source.size not in dimensions or source.is_animated:
            raise ValueError(f'{path.name}: unexpected PNG layout {source.size}, expected {dimensions}')
        return source.convert('RGBA')


def bake(path, split=False, layer=False):
    if split:
        walk = read(path, [(576, 256), (832, 256)])
        hurt = read(path.with_name('hurt.png'), [(384, 64), (832, 64)])
    else:
        # Extended sheets can reorder actions; never infer their layout from width alone.
        atlas = read(path, [(832, 1344)])
        walk = atlas.crop((0, 512, 576, 768))
        hurt = atlas.crop((0, 1280, 384, 1344))
    output = Image.new('RGBA', (192, 320))
    # Up, left, down, right -> down, left, right, up. Center is idle.
    for row, direction in enumerate([2, 1, 3, 0]):
        for col, step in enumerate([2, 0, 6]):
            x, y = 64 * step, 64 * direction
            frame = walk.crop((x, y, x + 64, y + 64))
            if not layer and not frame.getbbox():
                raise ValueError(f'{path.name}: empty walk frame {direction}:{step}')
            output.paste(frame, (64 * col, 64 * row))
    down = hurt.crop((320, 0, 384, 64))
    if not layer and not down.getbbox():
        raise ValueError(f'{path.name}: empty last hurt frame')
    output.paste(down, (64, 256))
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--split', action='store_true', help='read walk.png + hurt.png pairs')
    parser.add_argument('--layer', action='store_true', help='allow transparent frames in parts')
    parser.add_argument('--foot', type=int, default=56, help='shared vertical pivot in source pixels')
    parser.add_argument('--credits', type=Path, required=True, help='author, source and license notices')
    args = parser.parse_args()
    if not 1 <= args.foot <= 64:
        parser.error('--foot must be between 1 and 64')
    src, dst = args.source.resolve(), args.output.resolve()
    if not src.exists() or (args.split and not src.is_dir()):
        parser.error('expected a source file or directory; --split requires a directory')
    if dst.is_relative_to(src) or src.is_relative_to(dst):
        parser.error('use a separate output directory')
    if not args.credits.is_file() or not args.credits.read_text('utf-8-sig').strip():
        parser.error('missing credits')
    root = src if src.is_dir() else src.parent
    paths = sorted(root.rglob('walk.png' if args.split else '*.png')) if src.is_dir() else [src]
    if not paths:
        parser.error('no matching PNGs')
    entries = []
    for path in paths:
        rel = path.relative_to(root)
        out = dst / rel
        inputs = [path, path.with_name('hurt.png')] if args.split else [path]
        image = bake(path, args.split, args.layer)
        out.parent.mkdir(parents=True, exist_ok=True)
        image.save(out, optimize=True)
        entries.append(dict(file=rel.as_posix(), sha256=hashlib.sha256(out.read_bytes()).hexdigest(),
                            sourceBytes=sum(p.stat().st_size for p in inputs), bytes=out.stat().st_size))
    copyfile(args.credits, dst / 'CREDITS.txt')
    manifest = dict(layout='agencyos-lpc-1', frame=64, anchor=[32, args.foot], down=[1, 4], sheets=entries)
    (dst / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+'\n', 'utf-8')
    before = sum(e['sourceBytes'] for e in entries)
    after = sum(e['bytes'] for e in entries)
    print(f'{len(entries)} PNG(s): {before} -> {after} bytes, saved {1-after/before:.1%}')


if __name__ == '__main__':
    main()
