"""Optional independent check: set STUDIO_OFFICE_PYTHON to a Python with python-docx and pypdf."""
import json
import sys
from io import BytesIO
from pathlib import Path

from docx import Document
from pypdf import PdfReader
from pypdf.generic import IndirectObject


def compact(text):
    return "".join(text.split())


def check_word(path, text):
    doc = Document(path)
    actual = compact("".join(p.text for p in doc.paragraphs))
    assert actual == compact(text), f"{path}: unexpected Word text"
    assert not doc.inline_shapes
    assert "w:eastAsia" in doc.styles.element.xml + doc.element.xml, "Missing East Asian font"
    # Change an existing CJK run, retaining formatting, and round-trip in memory.
    run = next(r for p in doc.paragraphs for r in p.runs if "浓雾散尽" in r.text)
    run.text = run.text.replace("浓雾散尽", "晨曦初现")
    saved = BytesIO()
    doc.save(saved)
    edited = Document(saved)
    assert compact("".join(p.text for p in edited.paragraphs)) == actual.replace("浓雾散尽", "晨曦初现")


def check_pdf(path, case):
    pdf = PdfReader(path, strict=True)
    assert not pdf.attachments
    assert all(not page.get("/Annots") and not page.images for page in pdf.pages)
    body = compact("".join(page.extract_text() for page in pdf.pages))
    assert body == compact(case.get("text", "")), f"{path}: unexpected PDF text"
    # Include object strings such as alternate text, document properties, and outlines.
    for generation, entries in pdf.xref.items():
        for number in entries:
            if not number:
                continue
            record = pdf.get_object(IndirectObject(number, generation, pdf))
            hidden = compact(str(record))
            assert not any(marker in hidden for marker in case["forbidden"]), (path, number)
    if case.get("long"):
        assert len(pdf.pages) > 1 and all(page.extract_text().strip() for page in pdf.pages)


if __name__ == "__main__":
    if not __debug__ or len(sys.argv) != 2:
        raise SystemExit("Pass a Studio documents proof directory with Python assertions enabled")
    folder = Path(sys.argv[1])
    checks = json.loads((folder / "checks.json").read_text(encoding="utf-8"))
    for name, expected in checks.items():
        if expected.get("text"):
            check_word(folder / (name + ".docx"), expected["text"])
        check_pdf(folder / (name + ".pdf"), expected)
        print(f"PASS independent Office readers: {name}")
