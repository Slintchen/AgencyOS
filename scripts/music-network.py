"""Run the isolated six-seat check against a real, separate loopback HTTPS media origin."""
import base64
from collections import Counter
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import ipaddress
import json
import math
import os
from pathlib import Path
import re
import ssl
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Lock, Thread
import wave

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization as ser
from cryptography.hazmat.primitives.asymmetric import ec


def certificate(folder, server):
    key = ec.generate_private_key(ec.SECP256R1())
    now = datetime.now(timezone.utc)
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, 'localhost')])
    san = x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address('127.0.0.1'))])
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(minutes=1)).not_valid_after(now + timedelta(hours=1))
            .add_extension(san, critical=False).sign(key, hashes.SHA256()))
    pem = folder / 'local.pem'
    pem.write_bytes(cert.public_bytes(ser.Encoding.PEM) + key.private_bytes(
        ser.Encoding.PEM, ser.PrivateFormat.PKCS8, ser.NoEncryption()))
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(pem)
    server.socket = tls.wrap_socket(server.socket, server_side=True)
    spki = key.public_key().public_bytes(ser.Encoding.DER, ser.PublicFormat.SubjectPublicKeyInfo)
    return base64.b64encode(sha256(spki).digest()).decode()


def calibration(hz):
    buf = BytesIO()
    with wave.open(buf, 'wb') as wav:
        wav.setparams((1, 2, 16000, 0, 'NONE', ''))
        pulse = b''.join(struct.pack('<h', int(1600 * math.sin(math.tau * hz * i / 16000)))
                         for i in range(1600))
        wav.writeframes((pulse + bytes(28800)) * 60)
    return buf.getvalue()


class Media(BaseHTTPRequestHandler):
    files = {'/10001.wav': calibration(500), '/10002.wav': calibration(800)}
    counts = Counter()
    lock = Lock()

    def log_message(self, *args):
        pass

    def do_GET(self):
        path = '/' + self.path.rsplit('/', 1)[-1]
        content = self.files.get(path)
        if not content:
            return self.send_error(404)
        size = len(content)
        partial = re.fullmatch(r'bytes=(\d+)-(\d*)', self.headers.get('Range', ''))
        first = int(partial[1]) if partial else 0
        last = min(size - 1, int(partial[2])) if partial and partial[2] else size - 1
        if first > last:
            return self.send_error(416)
        self.send_response(206 if partial else 200)
        if partial:
            self.send_header('Content-Range', f'bytes {first}-{last}/{size}')
        self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Content-Length', str(last - first + 1))
        self.send_header('Content-Type', 'audio/wav')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
        try:
            self.wfile.write(content[first:last+1])
        except (ConnectionError, ssl.SSLError):
            return
        with self.lock:
            self.counts[path] += last - first + 1


def main():
    root = Path(__file__).resolve().parents[1]
    with TemporaryDirectory() as directory, ThreadingHTTPServer(('127.0.0.1', 0), Media) as server:
        folder = Path(directory)
        pin = certificate(folder, server)
        catalog = folder / 'catalog.json'
        origin = f'https://127.0.0.1:{server.server_port}'
        prefix = '/' + 'm' * (200 - len(origin) - len('/10001.wav') - 1)
        catalog.write_text(json.dumps({
            'version': 1, 'license': 'public-direct-playback',
            'origin': origin,
            'tracks': [{'id': str(10000 + i), 'path': prefix + f'/{10000+i}.wav',
                        'title': f'模拟场景配乐{i:02d}', 'duration': 60} for i in range(1, 31)],
        }), encoding='utf8')
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            env = dict(os.environ, AGENCY_MUSIC_CATALOG=str(catalog), AGENCY_MUSIC_TEST_SPKI=pin,
                       PYTHONUTF8='1', PYTHONUNBUFFERED='1', NODE_ENV='test', AGENCY_VALIDATE_CONTRACT='1',
                       TEST_MONGODB_URI='mongodb://127.0.0.1:27017')
            for key in ['COC7_NETEASE_API_URL', 'COC7_MUSIC_COOKIE_KEY']:
                env.pop(key, None)
            for rate in ['1', '5']:
                result = subprocess.run(['node', '--import', 'tsx', 'scripts/verify-music-network.mjs',
                                         sys.executable, 'scripts/music-network-browser.py', rate], cwd=root, env=env)
                if result.returncode:
                    break
        finally:
            server.shutdown()
            print('HTTPS media response body bytes (completed writes):', dict(Media.counts))
        return result.returncode or int(not all(Media.counts[p] for p in Media.files))


if __name__ == '__main__':
    sys.exit(main())
