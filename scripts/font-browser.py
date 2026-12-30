"""Check a built Web tree in a fresh Chromium context: python scripts/font-browser.py."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright

DIST = Path(__file__).resolve().parents[1] / 'apps/web/dist'


class Static(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def end_headers(self):
        if self.path.startswith('/fonts/'):
            self.send_header('Cache-Control', 'max-age=3600')
        super().end_headers()


def measure(page):
    page.locator('.os-home h1').first.wait_for()
    return page.evaluate('''async () => {
        await document.fonts.ready;
        for (const family of ['RunSC', 'RunPoppins']) {
            if (![...document.fonts].some(f => f.family === family && f.status === 'loaded'))
                throw new Error(`Display font not loaded: ${family}`);
        }
        return performance.getEntriesByType('resource')
          .filter(e => /\\.(ttf|woff2?)(\\?|$)/.test(e.name))
          .map(e => [new URL(e.name).pathname, e.transferSize, e.encodedBodySize]);
    }''')


def verify(browser, url, width):
    page = browser.new_page(locale='zh-CN', viewport={'width': width, 'height': 844})
    page.goto(url)
    cold = measure(page)
    page.reload()
    warm = measure(page)
    print(width, 'cold', cold, 'warm bytes', sum(row[1] for row in warm))
    assert any('/run-sc/' in name for name, _, _ in cold), cold
    assert any('/poppins/' in name for name, _, _ in cold), cold
    assert all(row[2] > 0 for row in cold), cold
    assert sum(row[1] for row in cold) < 64 * 1024, cold
    assert {row[0] for row in cold} == {row[0] for row in warm}, warm
    assert not any(row[1] for row in warm), warm
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    # Buttons can stay within the viewport yet split a short label mid-word.
    assert page.locator('.os-actions > a:visible').evaluate_all('''links =>
        links.length > 0 && links.every(link => {
            const text = document.createRange();
            text.selectNodeContents(link.firstChild);
            return text.getClientRects().length === 1;
        })'''), width
    # Probe the other weights only after capturing the homepage traffic.
    page.evaluate('''async () => {
        for (const weight of [500, 600, 700, 900]) {
            const url = `/fonts/poppins/poppins-latin-${weight}-normal.woff2`;
            await new FontFace('Probe', `url(${url})`).load();
        }
    }''')
    page.context.close()


if __name__ == '__main__':
    if not __debug__ or not (DIST / 'index.html').is_file():
        raise SystemExit('Build apps/web first and enable Python assertions')
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Static, directory=DIST)) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                chromium = pw.chromium.launch()
                for width in (1366, 390, 360, 320):
                    verify(chromium, f'http://127.0.0.1:{server.server_port}/', width)
                chromium.close()
            size = sum(f.stat().st_size for f in (DIST / 'fonts').rglob('*') if f.is_file())
            assert size < 4 * 1024 * 1024, f'Public font tree exceeds 4 MiB: {size}'
        finally:
            server.shutdown()
