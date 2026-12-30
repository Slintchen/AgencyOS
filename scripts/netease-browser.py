"""Isolated three-seat browser check. Feed a fresh table from verify-netease.mjs on stdin."""
import asyncio
from io import BytesIO
import json
from pathlib import Path
import re
import runpy
import sys
from urllib.parse import urlsplit
import wave

from playwright.async_api import async_playwright, expect


# Reuse the network test's real join gesture and off-DOM HTMLAudioElement clock probe.
network = runpy.run_path(str(Path(__file__).with_name('music-network-browser.py')))
Seat, button, require = network['Seat'], network['button'], network['require']
WEB = 'http://127.0.0.1:5372'
ROOM = {'coc7': '/coc/rooms/', 'dnd5e': '/workspace/tables/'}
SIZES = [(1440, 900), (375, 667), (1280, 800)]
TRACKS = network['TRACKS']
for title, song in [('雨夜', 100101), ('海潮', 100102), ('灯塔', 100103), ('晨曦', 139774)]:
    TRACKS[title] = f'https://music.163.com/song/media/outer/url?id={song}.mp3'
TRACKS['雨声'] = 'https://audio.example.org/rain.wav'


def silence():
    data = BytesIO()
    with wave.open(data, 'wb') as wav:
        wav.setparams((1, 2, 8000, 0, 'NONE', ''))
        wav.writeframes(bytes(2 * 8000 * 60))
    return data.getvalue()


WAV = silence()


class MusicSeat(Seat):
    def __init__(self, size, fixture):
        # TRACKS contains full URLs rather than paths relative to a single media origin.
        super().__init__(size, fixture, '')
        self.module = fixture['module']

    async def local_only(self, route):
        req = route.request
        if req.url.startswith(WEB + '/'):
            return await route.continue_()
        if req.resource_type != 'media' or req.method != 'GET' or req.url not in self.media_started:
            self.blocked += 1
            return await route.abort()
        # No upstream fetch. Chromium may issue a second byte-range read after metadata.
        self.media_started[req.url].set()
        headers = {'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
                   'Access-Control-Allow-Origin': '*'}
        partial = re.fullmatch(r'bytes=(\d+)-(\d*)', req.headers.get('range', ''))
        start, end = 0, len(WAV) - 1
        if partial:
            start = int(partial[1])
            end = min(end, int(partial[2])) if partial[2] else end
            if start > end:
                return await route.fulfill(status=416, headers={'Content-Range': f'bytes */{len(WAV)}'})
            headers['Content-Range'] = f'bytes {start}-{end}/{len(WAV)}'
        await route.fulfill(status=206 if partial else 200, headers=headers,
                            content_type='audio/wav', body=WAV[start:end + 1])

    async def block_socket(self, socket):
        self.blocked += 1
        await socket.close()

    def request(self, req):
        path = urlsplit(req.url).path
        if '/music/tracks/' in path and path.endswith('/source'):
            self.sources += 1
        if req.resource_type == 'media':
            self.requests.append(req.url)

    def response(self, response):
        # Catalogue previews use POST but do not mutate playback or the queue.
        if response.request.method == 'POST' and response.url.endswith('/music/netease'):
            self.responses.append(response)
        else:
            super().response(response)

    def socket(self, ws):
        if urlsplit(ws.url).path != '/socket.io/':
            return

        def receive(frame):
            if isinstance(frame, str) and frame.startswith('42["table:music",'):
                _, state = json.loads(frame[2:])
                if state.get('tableId') == self.table and state.get('module') == self.module:
                    self.frames.append(state['version'])
                    self.received.put_nowait((state['title'], state['playing']))

        ws.on('framereceived', receive)
        ws.on('framesent', lambda frame: self.ready.set() if frame == '5' else None)

    async def open(self, browser, user):
        self.stage = 'login'
        ctx = await browser.new_context(viewport={'width': self.width, 'height': self.height},
                                        locale='zh-CN', reduced_motion='reduce', is_mobile=self.mobile,
                                        has_touch=self.mobile, service_workers='block')
        await ctx.route('**/*', self.local_only)
        await ctx.route_web_socket(re.compile(r'^(?!ws://127\.0\.0\.1:5372/)'), self.block_socket)
        p = self.page = await ctx.new_page()
        p.set_default_timeout(15000)
        p.on('pageerror', self.page_error)
        p.on('request', self.request)
        p.on('response', self.response)
        await p.goto(WEB + ('/mobile/me' if self.mobile else '/login'))
        await button(p, '不允许').click()
        await p.locator('[name=email]').fill(user['email'])
        await p.locator('[name=password]').fill(user['password'])
        async with p.expect_response('**/api/v1/auth/login') as response:
            await p.locator('.os-enter').click()
        require((await response.value).ok, 'login failed')
        await p.locator('[name=password]').wait_for(state='detached')
        self.stage = 'room'
        p.on('websocket', self.socket)
        await p.goto(WEB + ROOM[self.module] + self.table)
        if self.module == 'dnd5e':
            music = button(p, '配乐')
            if self.mobile:
                await music.tap()
            else:
                await music.click()
        elif self.mobile:
            await self.tools()
        self.panel = p.get_by_role('region', name='桌内配乐', exact=True)
        self.current = self.panel.locator('.music-current')
        await expect(self.current).to_contain_text('暂无曲目', timeout=15000)
        await expect(button(self.panel, '加入聆听')).to_be_disabled()
        self.stage = 'socket-upgrade'
        await asyncio.wait_for(self.ready.wait(), 12)
        self.cdp = await ctx.new_cdp_session(p)
        self.proto = (await self.cdp.send('Runtime.evaluate', {
            'expression': 'HTMLAudioElement.prototype'}))['result']['objectId']

    async def listener_only(self):
        self.stage = 'listener-permissions'
        for name in ['主持控制', '网易云音乐', '本桌音乐账号']:
            await expect(self.panel.get_by_role('region', name=name, exact=True)).to_have_count(0)
        require(not self.writes and not any(r.url.endswith(('/music/netease', '/music/queue', '/music/binding'))
                                            for r in self.responses), 'listener used a host endpoint')


async def populate(kp, seats):
    kp.stage = 'expand'
    await button(kp.panel, '展开歌单').click()
    catalog = kp.panel.get_by_role('region', name='网易云音乐', exact=True)
    queue = kp.panel.get_by_role('list', name='本桌歌单', exact=True).get_by_role('listitem')
    titles = []

    async def added(*names):
        titles.extend(names)
        await expect(queue).to_have_count(len(titles), timeout=15000)
        for i, name in enumerate(titles):
            await expect(button(queue.nth(i), '移除：' + name)).to_be_visible()
        await asyncio.gather(*(s.pushed('雨夜', False) for s in seats))

    for mode, label, query, submit, names in [
        ('关键词搜索', '歌曲或歌手', '雨', '搜索', ['雨夜']),
        ('公开歌单', '公开歌单链接或 ID', '19723756', '预览歌单', ['海潮', '灯塔']),
        ('单曲', '单曲链接或 ID', '139774', '预览单曲', ['晨曦']),
    ]:
        kp.stage = mode
        await button(catalog, mode).click()
        await catalog.get_by_label(label, exact=True).fill(query)
        await button(catalog, submit).click()
        for name in names:
            await catalog.get_by_role('checkbox', name='勾选：' + name, exact=True).check()
        await button(catalog, f'添加所选（{len(names)}）').click()
        await added(*names)
    kp.stage = 'library'
    await kp.panel.get_by_label(re.compile('^曲库编号')).fill('library:10001')
    await button(kp.panel, '添加曲目').click()
    await added('雨声')
    require(len(kp.writes) == 4 and sum(r.url.endswith('/music/netease') for r in kp.responses) == 3,
            'expected three previews and one command per import')


async def verify(browser, seats, users):
    kp, player, control = seats
    await asyncio.gather(*(s.open(browser, u) for s, u in zip(seats, users)))
    await asyncio.gather(player.listener_only(), control.listener_only())
    await populate(kp, seats)
    listeners = [kp, player]
    for i, title in enumerate(TRACKS):
        kp.stage = 'start' if not i else 'switch-' + title
        await button(kp.panel, '选择：' + title if i else '播放本桌配乐').click()
        await asyncio.gather(*(s.pushed(title, True) for s in seats))
        if not i:
            await asyncio.gather(*(s.join() for s in listeners))
        await asyncio.gather(*(s.sample(title, True) for s in listeners))
        await expect(button(control.panel, '加入聆听')).to_be_enabled()
        require(not control.sources and not control.requests, 'unjoined seat fetched audio')
    kp.stage = 'pause'
    await button(kp.panel, '暂停本桌配乐').click()
    await asyncio.gather(*(s.pushed('雨声', False) for s in seats))
    await asyncio.gather(*(s.sample('雨声', False) for s in listeners))
    await asyncio.gather(player.listener_only(), control.listener_only())
    for s in listeners:
        require(s.sources == len(TRACKS) and set(s.requests) == set(TRACKS.values()), 'audio sources')
    require(not control.sources and not control.requests, 'unjoined seat fetched audio')
    for s in seats:
        require(not s.blocked and not s.errors and all(r.ok for r in s.responses), 'browser error')
        require(s.frames == kp.frames and s.received.empty(), 'different pushes')
    require(kp.writes == [('PATCH', 200)] * 10, 'unexpected host writes')


async def main():
    data = json.load(sys.stdin)
    require(data['web'] == WEB and data['module'] in ROOM and len(data['users']) == 3 and
            re.fullmatch(r'[a-f\d-]{36}', data['tableId'], re.I), 'invalid local fixture')
    seats = [MusicSeat(size, data) for size in SIZES]
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(args=[
            '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
        try:
            await verify(browser, seats, data['users'])
            print(json.dumps({'module': data['module'], 'browser': browser.version,
                              'widths': [s.width for s in seats], 'mockTracks': list(TRACKS),
                              'versions': seats[0].frames, 'writes': seats[0].writes,
                              'sourceRequests': [s.sources for s in seats],
                              'mediaRequests': [len(s.requests) for s in seats],
                              'audioDeltaSecondsTracksThenPause': [s.samples for s in seats]}))
        except Exception:
            # Never print raw Playwright exceptions, credentials, frames or media URLs.
            print(json.dumps([{'width': s.width, 'stage': s.stage, 'versions': s.frames,
                               'sources': s.sources, 'media': len(s.requests), 'errors': s.errors,
                               'blocked': s.blocked, 'http': [r.status for r in s.responses]}
                              for s in seats]), file=sys.stderr)
            raise
        finally:
            await browser.close()


if __name__ == '__main__':
    try:
        asyncio.run(main())
    except Exception as error:
        sys.exit('Isolated browser verification failed: ' + type(error).__name__)
