"""Six real Chromium seats. Run through music-network.py, not against a live site."""
import asyncio
import json
import os
from pathlib import Path
import re
import socket
import sys
from time import perf_counter
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect


SIZES = [(320, 568), (375, 667), (1440, 900), (1366, 768), (1280, 800), (1536, 864)]
TRACKS = {}


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def button(root, name):
    return root.get_by_role('button', name=name, exact=True)


class SharedLink:
    """All browser connections share one downstream clock. Media has its own origin."""
    def __init__(self):
        self.rate = 0
        self.until = 0
        self.sent = 0
        self.sockets = set()

    async def pipe(self, reader, writer, down):
        loop = asyncio.get_running_loop()
        while block := await loop.sock_recv(reader, 16384 if down and self.rate else 65536):
            if down and block.startswith(b'HTTP/1.1 101 '):
                self.sockets.add(writer)
            if down and self.rate:
                now = perf_counter()
                self.until = max(now, self.until) + len(block) / self.rate
                await asyncio.sleep(self.until - now)
                self.sent += len(block)
            await loop.sock_sendall(writer, block)

    async def relay(self, client):
        with client, socket.socket() as upstream:
            upstream.setblocking(False)
            await asyncio.get_running_loop().sock_connect(upstream, ('127.0.0.1', 5372))
            tasks = [asyncio.create_task(self.pipe(client, upstream, False)),
                     asyncio.create_task(self.pipe(upstream, client, True))]
            try:
                await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            finally:
                self.sockets.discard(client)
                for task in tasks:
                    task.cancel()
                for outcome in await asyncio.gather(*tasks, return_exceptions=True):
                    if isinstance(outcome, Exception) and not isinstance(outcome, ConnectionError):
                        raise outcome

    async def serve(self, listener):
        async with asyncio.TaskGroup() as group:
            while True:
                client, _ = await asyncio.get_running_loop().sock_accept(listener)
                client.setblocking(False)
                group.create_task(self.relay(client))

    async def calibrate(self, mbps):
        async def download():
            reader, writer = await asyncio.open_connection('127.0.0.1', 5371)
            try:
                writer.write(b'GET /__calibrate HTTP/1.1\r\nHost: 127.0.0.1:5371\r\nConnection: close\r\n\r\n')
                await writer.drain()
                headers = await reader.readuntil(b'\r\n\r\n')
                require(b'200 OK' in headers and len(await reader.read()) == 250000, 'calibration')
            finally:
                writer.close()

        self.rate = mbps * 125000
        start = perf_counter()
        await asyncio.wait_for(asyncio.gather(download(), download()), 10)
        actual = 4 / (perf_counter() - start)
        require(.95 * mbps <= actual <= 1.02 * mbps, 'shared bandwidth calibration failed')
        self.rate = 0
        return round(actual, 3)


class Seat:
    def __init__(self, size, fixture, origin):
        self.width, self.height = size
        self.mobile = self.width < 600
        self.web = fixture['web']
        self.table = fixture['tableId']
        self.media = origin
        self.stage = 'setup'
        self.sources = 0
        self.requests = []
        self.blocked = 0
        self.errors = 0
        self.frames = []
        self.connections = 0
        self.writes = []
        self.legacy = []
        self.responses = []
        self.ready = asyncio.Event()
        self.checked = asyncio.Event()
        self.media_started = {path: asyncio.Event() for path in TRACKS.values()}
        self.hold = None
        self.release = asyncio.Event()
        self.waiting = asyncio.Event()
        self.received = asyncio.Queue()
        self.samples = []

    async def local_only(self, route):
        url = route.request.url
        if self.hold == url:
            self.waiting.set()
            await asyncio.wait_for(self.release.wait(), 15)
        if url.startswith(self.web + '/') or url in [self.media + p for p in TRACKS.values()]:
            await route.continue_()
        else:
            self.blocked += 1
            await route.abort()

    def request(self, req):
        path = urlsplit(req.url).path
        if '/music/tracks/' in path and path.endswith('/source'):
            self.sources += 1
        if req.resource_type == 'media' or req.url.startswith(self.media + '/'):
            self.requests.append(path)
            if path in self.media_started:
                self.media_started[path].set()

    def socket(self, ws):
        if urlsplit(ws.url).path != '/socket.io/':
            return
        self.connections += 1
        connection = self.connections

        def receive(frame):
            if isinstance(frame, str) and frame.startswith('42["coc7:changed",'):
                _, notice = json.loads(frame[2:])
                if notice.get('tableId') == self.table and notice.get('topic') == 'music':
                    self.legacy.append(len(frame.encode('utf8')))
            if isinstance(frame, str) and frame.startswith('42["table:music",'):
                _, state = json.loads(frame[2:])
                if state.get('tableId') == self.table and state.get('module') == 'coc7':
                    tag = state['title'][-2:]
                    self.frames.append((connection, state['version'], tag, state['playing'], len(frame.encode('utf8'))))
                    self.received.put_nowait((state['title'], state['playing']))

        ws.on('framereceived', receive)
        # Engine.IO upgrades the normal polling transport with a WebSocket probe.
        ws.on('framesent', lambda frame: self.ready.set() if frame == '5' else None)

    def page_error(self, _):
        self.errors += 1

    def response(self, r):
        path = urlsplit(r.url).path
        if '/music' in path and r.url.startswith(self.web + '/api/'):
            self.responses.append(r)
            if r.ok and r.request.method == 'GET' and path.endswith('/music'):
                self.checked.set()
            if r.request.method != 'GET':
                self.writes.append((r.request.method, r.status))

    async def tools(self):
        await button(self.page.locator('.m2-bar'), '工具').tap()
        await self.page.locator('.m35-tabs').get_by_role('button', name=re.compile('^配乐(与骰娘)?$')).tap()

    async def open(self, browser, user):
        self.stage = 'login'
        ctx = await browser.new_context(viewport={'width': self.width, 'height': self.height},
                                        locale='zh-CN', reduced_motion='reduce', is_mobile=self.mobile,
                                        has_touch=self.mobile, service_workers='block')
        await ctx.route('**/*', self.local_only)
        if self.mobile:
            await ctx.add_init_script('delete AbortSignal.prototype.throwIfAborted')
        p = self.page = await ctx.new_page()
        p.set_default_timeout(20000)
        p.on('pageerror', self.page_error)
        p.on('request', self.request)
        p.on('response', self.response)
        await p.goto(self.web + ('/mobile/me' if self.mobile else '/login'))
        await button(p, '不允许').click()
        await p.locator('[name=email]').fill(user['email'])
        await p.locator('[name=password]').fill(user['password'])
        async with p.expect_response('**/api/v1/auth/login') as response:
            await p.locator('.os-enter').click()
        require((await response.value).ok, 'login failed')
        await p.locator('[name=password]').wait_for(state='detached')
        self.stage = 'room'
        p.on('websocket', self.socket)
        await p.goto(self.web + '/coc/rooms/' + self.table)
        if self.mobile:
            await self.tools()
        self.panel = p.get_by_role('region', name='桌内配乐', exact=True)
        self.current = self.panel.locator('.music-current')
        await expect(self.current).to_contain_text('本桌已暂停', timeout=15000)
        await expect(self.current).to_contain_text(next(iter(TRACKS)))
        await expect(button(self.panel, '加入聆听')).to_be_visible()
        self.stage = 'socket-upgrade'
        await asyncio.wait_for(self.ready.wait(), 12)
        self.cdp = await ctx.new_cdp_session(p)
        self.proto = (await self.cdp.send('Runtime.evaluate', {
            'expression': 'HTMLAudioElement.prototype'}))['result']['objectId']

    async def pushed(self, title, playing):
        self.stage = 'push-' + title[-1] + ('-play' if playing else '-pause')
        require(await asyncio.wait_for(self.received.get(), 10) == (title, playing), 'wrong frame')
        await expect(self.current).to_contain_text(title)
        await expect(self.current).to_contain_text('本桌播放中' if playing else '本桌已暂停')

    async def join(self):
        self.stage = 'join'
        require(not self.sources and not self.requests, 'source before joining')
        join = button(self.panel, '加入聆听')
        if self.mobile:
            await join.tap()
        else:
            await join.click()
        await expect(button(self.panel, '退出聆听')).to_be_visible(timeout=15000)

    async def sample(self, title, playing):
        # The player is off-DOM. Inspect native elements without replacing Audio, play or clocks.
        self.stage = 'audio-' + title[-1] + ('-play' if playing else '-pause')
        url = self.media + TRACKS[title]
        await asyncio.wait_for(self.media_started[TRACKS[title]].wait(), 15)
        group = 'audio-sample'
        try:
            objects = await self.cdp.send('Runtime.queryObjects', {
                'prototypeObjectId': self.proto, 'objectGroup': group})
            result = await self.cdp.send('Runtime.callFunctionOn', {
                'objectId': objects['objects']['objectId'], 'returnByValue': True,
                'awaitPromise': True, 'arguments': [{'value': url}, {'value': playing}],
                'functionDeclaration': '''async function(url, playing) {
                    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
                    const match = a => a.currentSrc === url && a.readyState >= 2 &&
                      !a.error && !a.ended && a.paused !== playing && !a.muted && a.volume > 0;
                    for (let i = 0; i < 100; i++) {
                        const audio = this.find(match);
                        if (audio) {
                            const before = audio.currentTime;
                            await wait(650);
                            if (match(audio) && this.filter(a => !a.paused).length === +playing)
                                return audio.currentTime - before;
                        }
                        await wait(100);
                    }
                    return null;
                }'''})
            delta = result['result'].get('value')
            require(delta is not None and (delta > .25 if playing else abs(delta) < .01),
                    'playback clock mismatch')
            self.samples.append(round(delta, 3))
        finally:
            await self.cdp.send('Runtime.releaseObjectGroup', {'objectGroup': group})


    async def leave(self):
        self.stage = 'leave'
        await button(self.panel, '退出聆听').click()
        await expect(button(self.panel, '加入聆听')).to_be_visible()
        objects = await self.cdp.send('Runtime.queryObjects', {
            'prototypeObjectId': self.proto, 'objectGroup': 'released'})
        result = await self.cdp.send('Runtime.callFunctionOn', {
            'objectId': objects['objects']['objectId'], 'returnByValue': True,
            'functionDeclaration': 'function(){return this.every(a=>a.paused && !a.hasAttribute("src"))}'})
        require(result['result'].get('value'), 'media retained after leaving')
        await self.cdp.send('Runtime.releaseObjectGroup', {'objectGroup': 'released'})


async def measure(seats):
    totals = {'summary': 0, 'legacy': 0, 'receipt': 0, 'sources': 0}
    for i, s in enumerate(seats):
        require(len(s.frames) == 3 and len(s.legacy) == 3, 'unexpected music push count')
        totals['summary'] += s.frames[-1][-1]
        totals['legacy'] += s.legacy[-1]
        require(len(s.responses) == (2 if i == 0 else 1), 'unexpected switch read')
        require(sum(r.url.endswith('/source') for r in s.responses) == 1, 'source count')
        for r in s.responses:
            require(r.ok, 'music switch HTTP failure')
            kind = 'receipt' if r.request.method == 'PATCH' else 'sources'
            totals[kind] += len(await r.body())
    totals['total'] = sum(totals.values())
    require(totals['total'] <= 5000, 'switch budget exceeded')
    return totals


async def mixed_switch(seats, title):
    kp, chat, dice = seats[0], seats[2].page, seats[3].page
    message, purpose = '灯塔的门开了', '检查码头'
    field = chat.locator('.abyss-composer textarea')
    await field.fill(message)
    await button(dice.locator('.abyss-composer'), '自定义骰').click()
    dialog = dice.get_by_role('dialog', name='自定义掷骰')
    await dialog.get_by_text('D100', exact=True).click()
    await dialog.get_by_label('用途').fill(purpose)
    started = perf_counter()

    async def delivered(action, checks):
        await action
        await asyncio.gather(*checks)
        return round((perf_counter() - started) * 1000)

    result = await asyncio.gather(
        delivered(button(kp.panel, '选择：' + title).tap(), [s.pushed(title, True) for s in seats]),
        delivered(field.press('Enter'), [expect(s.page.locator('[data-m2-feed]').get_by_text(
            message, exact=True)).to_have_count(1, timeout=10000) for s in seats]),
        delivered(dialog.locator('.abyss-primary').click(), [expect(s.page.locator(
            '[data-m2-feed] .abyss-roll').filter(has_text=purpose)).to_have_count(1, timeout=10000)
            for s in seats]))
    rolls = await asyncio.gather(*(s.page.locator('[data-m2-feed] .abyss-roll p b').inner_text()
                                   for s in seats))
    require(len(set(rolls)) == 1 and 1 <= int(rolls[0]) <= 100, 'different dice results')
    return dict(zip(['switch', 'chat', 'roll'], result))


async def run(data, link, mbps):
    calibrated = await link.calibrate(mbps)
    manifest = json.loads(Path(os.environ['AGENCY_MUSIC_CATALOG']).read_text(encoding='utf8'))
    origin = manifest['origin']
    TRACKS.update((t['title'], t['path']) for t in manifest['tracks'][:2])
    require(all(len(origin + p) == 200 for p in TRACKS.values()), 'URL fixture length')
    require(re.fullmatch(r'https://127\.0\.0\.1:\d+', origin) and
            re.fullmatch(r'http://127\.0\.0\.1:\d+', data['web']) and
            len(data['users']) == len(SIZES), 'invalid local fixture')
    seats = [Seat(size, data, origin) for size in SIZES]
    kp = seats[0]
    a, b = TRACKS
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(args=[
            '--ignore-certificate-errors-spki-list=' + os.environ['AGENCY_MUSIC_TEST_SPKI']])
        try:
            await asyncio.gather(*(s.open(browser, u) for s, u in zip(seats, data['users'])))
            link.sent = 0
            link.rate = mbps * 125000
            kp.stage = 'start'
            await button(kp.panel, '播放本桌配乐').tap()
            await asyncio.gather(*(s.pushed(a, True) for s in seats))
            await asyncio.gather(*(s.join() for s in seats[:-1]))
            await asyncio.gather(*(s.sample(a, True) for s in seats[:-1]))
            kp.stage = 'select'
            slow = seats[4]
            slow.hold = origin + TRACKS[b]
            await kp.panel.get_by_role('button', name=re.compile('^展开歌单')).tap()
            await button(kp.panel, '选择：' + b).tap()
            await asyncio.gather(*(s.pushed(b, True) for s in seats))
            await button(seats[1].page, '关闭桌内工具').tap()
            await asyncio.wait_for(slow.waiting.wait(), 10)
            await asyncio.gather(*(s.sample(b, True) for s in seats[:4]))
            slow.release.set()
            await slow.sample(b, True)
            await seats[-1].join()
            await seats[-1].sample(b, True)
            require(set(seats[-1].requests) == {TRACKS[b]}, 'late seat fetched previous track')
            await seats[1].tools()
            await expect(button(seats[1].panel, '退出聆听')).to_be_visible()
            await seats[2].panel.get_by_role('slider').press('ArrowRight')
            for s in seats:
                s.responses.clear()
            timings = await mixed_switch(seats, a)
            await asyncio.gather(*(s.sample(a, True) for s in seats))
            switch = await measure(seats)
            await seats[-1].leave()
            require(len(link.sockets) == len(seats), 'expected one active socket per seat')
            for s in seats:
                require(s.connections == 1, 'unexpected socket before interruption')
                s.stage = 'reconnect'
                s.responses.clear()
                s.ready.clear()
                s.checked.clear()
            for client in list(link.sockets):
                client.shutdown(socket.SHUT_WR)
            await asyncio.wait_for(asyncio.gather(*(event.wait() for s in seats
                                                    for event in (s.ready, s.checked))), 25)
            await asyncio.gather(*(s.sample(a, True) for s in seats[:-1]))
            for s in seats:
                require(len(s.responses) == 1, 'extra music reads on rejoin')
            kp.stage = 'pause'
            await button(kp.panel, '暂停本桌配乐').tap()
            await asyncio.gather(*(s.pushed(a, False) for s in seats))
            await asyncio.gather(*(s.sample(a, False) for s in seats[:-1]))
            for i, s in enumerate(seats):
                require(s.sources == (2 if i == 5 else 3) and set(s.requests) == set(TRACKS.values()), 'missing media')
                require(s.writes == [('PATCH', 200)] * (0 if i else 4), 'unexpected music write')
                require([f[1] for f in s.frames] == [31, 32, 33, 34] and len(s.legacy) == 4, 'duplicate push')
                require(s.connections == 2 and s.frames[-1][0] == 2 and not s.blocked and not s.errors,
                        'socket or browser error')
            print(json.dumps({'widths': [s.width for s in seats], 'sourcesBeforeJoin': 0,
                              'sharedMbps': mbps, 'calibratedMbps': calibrated,
                              'allSeatsMs': timings, 'downstreamBytesAfterOpen': link.sent,
                              'sourceRequests': [s.sources for s in seats],
                              'wsConnectionVersionTrackPlayingBytes': [s.frames for s in seats],
                              'writes': kp.writes,
                              'switchPayloadBytes': switch, 'browser': browser.version,
                              'playingBeforeSlowRelease': 4,
                              'audioDeltaSeconds_ABA_rejoin_pause_lastBA': [s.samples for s in seats]}))
            await asyncio.gather(*(s.page.goto('about:blank') for s in seats))
        except Exception as exc:
            # Playwright failures can include form values, signed URLs or an accessibility tree.
            print('Browser check failed:', type(exc).__name__,
                  [(s.width, s.stage, s.sources, len(s.requests), s.frames, s.writes, len(s.legacy), len(s.responses), s.errors, s.blocked)
                   for s in seats], file=sys.stderr)
            raise
        finally:
            for s in seats:
                s.release.set()
            await asyncio.gather(*(ctx.close() for ctx in browser.contexts))
            await browser.close()


async def main():
    data = json.load(sys.stdin)
    require(data['web'] == 'http://127.0.0.1:5371', 'local link required')
    link = SharedLink()
    with socket.socket() as listener:
        listener.setblocking(False)
        listener.bind(('127.0.0.1', 5371))
        listener.listen()
        async with asyncio.TaskGroup() as group:
            serving = group.create_task(link.serve(listener))
            try:
                await run(data, link, int(sys.argv[1]))
            finally:
                serving.cancel()


if __name__ == '__main__':
    try:
        asyncio.run(main())
    except Exception as error:
        sys.exit('Six-seat browser verification failed: ' + type(error).__name__)
