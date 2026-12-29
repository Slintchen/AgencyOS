"""Package only the offline sample, never the workspace or runtime directories."""
from base64 import b64encode
from pathlib import Path
from xml.etree import ElementTree
import json
import re

root = Path(__file__).resolve().parent
out = root.parents[1] / '.runtime' / 'm0-check'
out.mkdir(parents=True, exist_ok=True)
images = {}
for name in ('bell', 'agency', 'spire'):
    data = (root / 'art' / (name + '.svg')).read_bytes()
    tree = ElementTree.fromstring(data)
    for node in tree.iter():
        if node.tag.split('}')[-1] in ('image', 'script', 'foreignObject'):
            raise ValueError(node.tag)
    images[name] = 'data:image/svg+xml;base64,' + b64encode(data).decode()

html, css, js = [(root / file).read_text(encoding='utf8') for file in
                 ('index.html', 'mobile.css', 'mobile.js')]
js, count = re.subn(r'const art = [^;]+;', 'const images = ' + json.dumps(images) +
                    '; const art = t => images[t.art];', js)
assert count == 1
logo = '../../apps/web/src/assets/run/logo.webp'
assert js.count(logo) == 1
js = js.replace(logo, 'data:image/webp;base64,' + b64encode((root / logo).read_bytes()).decode())
html = html.replace('<link rel="stylesheet" href="mobile.css">', '<style>' + css + '</style>')
html = html.replace('<script src="mobile.js"></script>', '<script>' + js + '</script>')
assert '<script src=' not in html and '<link rel=' not in html
dest = out / 'AgencyOS-M0.html'
dest.write_text(html, encoding='utf8')
print(dest, dest.stat().st_size)
