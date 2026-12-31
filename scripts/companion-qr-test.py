"""Offline round trip: python scripts/companion-qr-test.py (Node 22.18+, cv2, numpy)."""

import json
from pathlib import Path
import subprocess

import cv2
import numpy as np


def main():
    prefix = "agencyos://companion/v1#1798732800!"
    table = prefix + "keeper!https://tables.example.test!/workspace/tables/"
    samples = [
        "A",
        prefix + "dice!http://localhost:3001!/coc/rooms/room-01",
        table + ("Ab9-_" * 13)[: 150 - len(table)],
        "0123456789abcdef" * 9 + "01234567",
    ]
    encoder = """
        import { qrMatrix } from './apps/web/src/mobile/companion/qr.ts';
        import { readFileSync } from 'node:fs';
        import assert from 'node:assert/strict';
        assert.throws(() => qrMatrix('a'.repeat(153)), RangeError);
        assert.throws(() => qrMatrix('\\u00e9'), RangeError);
        const inputs = JSON.parse(readFileSync(0, 'utf8'));
        process.stdout.write(JSON.stringify(inputs.map(qrMatrix)));
    """
    output = subprocess.check_output(
        ["node", "--input-type=module", "-e", encoder],
        cwd=Path(__file__).resolve().parents[1],
        input=json.dumps(samples),
        text=True,
    )
    matrices = json.loads(output)
    assert len(matrices) == len(samples) and len(samples[2]) == 150
    detector = cv2.QRCodeDetector()
    for value, rows in zip(samples, matrices):
        modules = np.asarray(rows)
        assert modules.shape == (49, 49) and modules.dtype == np.bool_
        pixels = np.logical_not(np.pad(modules, 4)).astype(np.uint8) * 255
        image = pixels.repeat(6, axis=0).repeat(6, axis=1)
        decoded, points, _ = detector.detectAndDecode(image)
        assert points is not None and decoded == value, (value, decoded)
        print(f"{len(value)} ASCII bytes: OK")


if __name__ == "__main__":
    main()
