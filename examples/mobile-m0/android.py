"""Preview the packaged sample on one authorized USB device. No app install."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import subprocess

out = Path(__file__).resolve().parents[2] / '.runtime' / 'm0-check'
portable = out / 'platform-tools' / 'adb.exe'
adb = str(portable) if portable.exists() else shutil.which('adb')


class Sample(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != '/':
            self.send_error(404)
            return
        data = (out / 'AgencyOS-M0.html').read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def main():
    if not adb or not (out / 'AgencyOS-M0.html').is_file():
        raise SystemExit('Requires Android platform-tools and pack.py output.')
    devices = subprocess.check_output([adb, 'devices'], text=True).splitlines()[1:]
    rows = [line.split() for line in devices if line.strip()]
    if len(rows) != 1 or rows[0][1:] != ['device']:
        print('SKIP: expected one authorized Android device. No forwarding started.')
        return
    usb = [adb, '-d']
    with ThreadingHTTPServer(('127.0.0.1', 0), Sample) as server:
        port = server.server_port
        socket = f'tcp:{port}'
        url = f'http://127.0.0.1:{port}/'
        subprocess.run(usb + ['reverse', '--no-rebind', socket, socket], check=True)
        try:
            subprocess.run(usb + ['shell', 'am', 'start', '-a', 'android.intent.action.VIEW',
                                  '-d', url], check=True)
            print(url, 'Press Ctrl+C to stop.', flush=True)
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            subprocess.run(usb + ['reverse', '--remove', socket], check=True)


if __name__ == '__main__':
    main()
