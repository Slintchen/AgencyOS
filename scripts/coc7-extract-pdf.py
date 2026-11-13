"""Read-only extraction of the user-provided CoC7 translation into page-addressable MD."""
import argparse
import hashlib
import json
import re
import unicodedata
from pathlib import Path
from pypdf import PdfReader

parser = argparse.ArgumentParser()
parser.add_argument('source', type=Path)
parser.add_argument('output', type=Path)
args = parser.parse_args()
args.output.mkdir(parents=True, exist_ok=True)
source_hash = hashlib.sha256(args.source.read_bytes()).hexdigest()
reader = PdfReader(args.source)
sections = ['# COC7th 核心规则书 v1.2.1 · 按页提取', '',
            f'来源文件 SHA-256：`{source_hash}`。原始 PDF 未修改。',
            '页码为 PDF 页序，不是印刷页码。保留原文讹误；图像与复杂表格需回看原 PDF。', '']
pages = []
for number, page in enumerate(reader.pages, start=1):
    text = unicodedata.normalize('NFKC', page.extract_text() or '')
    text = re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', text)
    text = '\n'.join(line.rstrip() for line in text.splitlines()).strip()
    text = re.sub(r'\n{3,}', '\n\n', text)
    source_id = f'COC7.CORE.P{number:03}'
    pages.append({'id': source_id, 'pdfPage': number, 'characters': len(text), 'textExtracted': len(text) >= 50})
    sections += [f'<a id="{source_id}"></a>', f'## PDF 第 {number} 页 · {source_id}', '',
                 text or '*本页未提取到文字，可能是封面、插图或扫描页。*', '']
(args.output / 'book.md').write_text('\n'.join(sections), encoding='utf8', newline='\n')
manifest = {'sourceFile': args.source.name, 'sha256': source_hash, 'pages': len(reader.pages),
            'extractedCharacters': sum(p['characters'] for p in pages),
            'extractor': f'pypdf {__import__("pypdf").__version__}; NFKC; per-page text layer',
            'lowTextPages': [p['pdfPage'] for p in pages if not p['textExtracted']], 'pageIndex': pages}
(args.output / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+'\n', encoding='utf8', newline='\n')
print(json.dumps({k:v for k,v in manifest.items() if k != 'pageIndex'}, ensure_ascii=True))
