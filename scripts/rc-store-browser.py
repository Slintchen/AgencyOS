"""One complete short story through the built Web app. See verify-studio.mjs --rc-store."""
import base64
import json
import os
import re
import sys
from copy import deepcopy
from pathlib import Path
from uuid import uuid4
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

ORIGIN = 'http://127.0.0.1:5367'
STORY = json.loads(Path('examples/studio/fourth-bell.agency-studio.json').read_text(encoding='utf8'))
TABLE = '第四声渡铃 · 末班船'
NOTE = '续团记号：船票拼好，等人接班。'


def button(scope, text):
    return scope.get_by_role('button', name=text, exact=True)


def api(page, path, body=None, method='GET', status=200):
    token = page.evaluate("sessionStorage.getItem('triangle.agency.session')")
    response = page.request.fetch(ORIGIN + '/api/v1' + path, method=method, data=body,
                                  headers={'Authorization': 'Bearer ' + token} if token else {})
    assert response.status == status, (path, response.status, response.text()[:250])
    return response.json()['data' if status < 400 else 'error']


def account(browser, errors, name=None, login=None):
    context = browser.new_context(locale='zh-CN', viewport={'width': 1366, 'height': 850})
    page = context.new_page()
    page.set_default_timeout(12000)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(ORIGIN + '/api/v1/protocol')
    auth = api(page, '/auth/login', login, 'POST') if login else api(page, '/auth/register', {
        'email': uuid4().hex + '@studio.test', 'displayName': name, 'password': uuid4().hex,
    }, 'POST', 201)
    page.evaluate("token => sessionStorage.setItem('triangle.agency.session', token)", auth['token'])
    return page


def submit(author, story, root, existing=None):
    shelf = author.locator('.book-shelf.mine')
    author.goto(ORIGIN + '/workspace/profile')
    button(shelf, '上传剧本').click()
    raw = json.dumps(story, ensure_ascii=False).encode()
    shelf.locator('input[name=project]').set_input_files({
        'name': 'ferry.json', 'mimeType': 'application/json', 'buffer': raw,
    })
    with author.expect_response(lambda r: r.url.endswith('/bookshelf') and r.request.method == 'POST') as sent:
        button(shelf, '加入书架').click()
    book = sent.value.json()['data']
    assert book['bytes'] == len(raw) and book['publication'] is None
    path = '/bookshelf/' + book['id']
    assert api(author, '/bookshelf')['usedBytes'] >= len(raw)
    publication = {'shared': True, 'author': '雾港剧社', 'license': '仅供免费带团', 'summary': '雨夜最后一班船'}
    if not existing:
        for flag in ('consent', 'completed'):
            api(author, path + '/sharing', {**publication, 'consent': True, 'completed': True, flag: False}, 'PUT', 400)
        assert not api(author, '/scenario-store')['items']
    row = shelf.locator('.shelf-item').first
    expect(row).to_contain_text(story['title'])
    button(row, '分享').click()
    modal = shelf.get_by_role('dialog')
    for field in ('author', 'summary', 'license'):
        modal.locator('[name=' + field + ']').fill(publication[field])
    modal.get_by_role('checkbox').check()
    button(modal, '确认分享').click()
    expect(row).to_contain_text('已分享')
    button(row, '管理').click()
    button(modal, '更新收录' if existing else '导出 GitHub 投稿包').click()
    slug = existing or book['id']
    assert re.fullmatch('[a-z0-9-]{1,64}', slug)
    if existing:
        field = modal.locator('input[name=slug]')
        field.fill('../other')
        assert not field.evaluate('e => e.checkValidity()')
        field.fill(slug)
    expect(modal.get_by_role('checkbox')).not_to_be_checked()
    modal.get_by_role('checkbox').check()
    with author.expect_download() as package:
        button(modal, '确认导出投稿包').click()
    # A reviewer installs the two known files in the disposable checkout only.
    folder = root / slug
    folder.mkdir(exist_ok=bool(existing))
    with ZipFile(package.value.path()) as z:
        prefix = 'scenarios/' + slug + '/'
        assert set(z.namelist()) == {prefix + 'project.json', prefix + 'manifest.json'}
        assert z.read(prefix + 'project.json') == raw
        assert json.loads(z.read(prefix + 'manifest.json')) == {
            'format': 1, 'author': '雾港剧社', 'license': '仅供免费带团', 'summary': '雨夜最后一班船'}
        for name in ('manifest.json', 'project.json'):
            (folder / name).write_bytes(z.read(prefix + name))
    expect(shelf.get_by_role('status')).to_contain_text('已导出投稿包')
    button(row, '管理').click()
    author.once('dialog', lambda d: d.accept())
    button(modal, '撤回分享').click()
    expect(row).to_contain_text('仅自己可见')
    return slug, path


def check_store_grid(host, root):
    # Drive just the store timer; don't advance auth expiry or other clocks.
    host.add_init_script('''const interval = window.setInterval.bind(window);
        window.setInterval = (fn, delay, ...args) => {
            if (delay === 300000) window.refreshStore = fn;
            return interval(fn, delay, ...args);
        };''')
    host.goto(ORIGIN + '/workspace/store')
    shop = host.locator('.book-shelf.store')
    rows = shop.locator('.shelf-item')
    expect(rows).to_have_count(1)
    search = shop.get_by_label('搜索剧本')
    search.fill('渡铃')
    summary = '浓雾中的船票。' * 50
    folder = root / 'long-sample'
    folder.mkdir()
    (folder / 'manifest.json').write_text(json.dumps({
        'format': 1, 'author': '长署名' * 20, 'license': '仅供免费带团' * 20, 'summary': summary,
    }), encoding='utf8')
    (folder / 'project.json').write_text(json.dumps({**STORY, 'title': '渡铃' * 24}), encoding='utf8')
    button(rows, '查看剧本').click()
    dialog = shop.get_by_role('dialog')
    host.evaluate('window.refreshStore()')
    expect(rows).to_have_count(2)
    expect(search).to_have_value('渡铃')
    expect(dialog).to_contain_text('雾港剧社')
    button(dialog, '关闭').click()
    for width in [320, 768, 1531]:
        host.set_viewport_size({'width': width, 'height': 900})
        heights = rows.evaluate_all('''els => els.map(el => ['strong','small','p','.shelf-actions'].map(sel=>{
            const node=el.querySelector(sel); return [node.offsetHeight, node.getBoundingClientRect().top-el.getBoundingClientRect().top];
        }))''')
        assert all(abs(a-b) <= 2 for left,right in zip(*heights) for a,b in zip(left,right)), heights
        assert shop.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
        assert rows.filter(has_text=summary).locator('p').evaluate('''p =>
            p.scrollHeight > p.clientHeight && Math.abs(p.clientHeight - 3*parseFloat(getComputedStyle(p).lineHeight)) < 1''')
    button(rows.filter(has_text=summary), '查看剧本').click()
    expect(dialog).to_contain_text(summary)
    button(dialog, '关闭').click()
    folder.rename(root.parent / 'long-sample')
    host.evaluate('window.refreshStore()')
    expect(rows).to_have_count(1)
    print('PASS five-minute refresh, preserved search/detail, equal card positions and full detail at 320/768/1531')


def check_cover_cache(host, folder, author, community):
    def picture(color):
        return base64.b64decode(host.evaluate('''color => {
            const c = document.createElement('canvas'); c.width=300; c.height=400;
            const ctx=c.getContext('2d'); ctx.fillStyle=color; ctx.fillRect(0,0,300,400);
            return c.toDataURL().split(',')[1];
        }''', color))

    cover = folder / 'cover.png'
    cover.write_bytes(picture('red'))
    loads = []

    def record(response):
        if re.search(r'/bookshelf/[^/]+/cover(?:\?|$)', response.url):
            loads.append(response)

    def visit(color, page=host):
        page.goto(ORIGIN + '/workspace/store')
        page.wait_for_function('''red => [...document.querySelectorAll('.shelf-item img')].some(img => {
            if (!img.complete || img.naturalWidth !== 300) return false;
            const ctx=document.createElement('canvas').getContext('2d'); ctx.drawImage(img,0,0);
            return ctx.getImageData(0,0,1,1).data[0] === red;
        })''', arg=color)

    host.on('response', record)
    visit(255)
    assert len(loads) == 1
    first = len(loads[0].body())
    visit(255)
    print('Cover: first fetch', first, 'bytes; revisit', len(loads)-1, 'responses,',
          sum(len(r.body()) for r in loads[1:]), 'body bytes')
    assert len(loads) == 1, 'unchanged cover downloaded again'
    button(host, '查看剧本').click()
    dialog = host.locator('.book-shelf.store').get_by_role('dialog')
    expect(dialog.get_by_alt_text('剧本封面')).to_be_visible()
    assert len(loads) == 1, 'details downloaded the same cover'
    button(dialog, '关闭').click()
    cover.write_bytes(picture('blue'))
    visit(0)
    assert len(loads) == 2, 'replaced cover did not refresh exactly once'
    # Same browser storage but a different signed-in reader, in an independent tab.
    other = host.context.new_page()
    other.goto(ORIGIN + '/api/v1/protocol')
    auth = api(other, '/auth/register', {
        'email': uuid4().hex + '@studio.test', 'displayName': '新读者', 'password': uuid4().hex,
    }, 'POST', 201)
    other.evaluate("token => sessionStorage.setItem('triangle.agency.session',token)", auth['token'])
    other.on('response', record)
    visit(0, other)
    assert len(loads) == 3, 'another reader reused the first reader’s cache'
    other.add_init_script("Object.defineProperty(window, 'caches', {value: undefined})")
    visit(0, other)
    assert len(loads) == 4, 'blocked storage should fall back to the network'
    other.close()
    cover.unlink()
    api(author, community + '/cover', {'cover': base64.b64encode(picture('red')).decode()}, 'PUT')
    api(author, community + '/sharing', {'shared': True, 'author': '雾港剧社', 'license': 'CC0',
        'summary': '本站封面', 'consent': True, 'completed': True}, 'PUT')
    visit(255)
    visit(255)
    assert len(loads) == 5, 'site share was not cached'
    api(author, community + '/sharing', {'shared': False}, 'PUT')
    host.goto(ORIGIN + '/workspace/store')
    expect(host.locator('.shelf-item')).to_have_count(1)
    expect(host.get_by_alt_text('AgencyOS 默认封面')).to_be_visible()
    assert len(loads) == 5
    host.remove_listener('response', record)
    print('PASS store and detail reuse, replaced PNG, account isolation, blocked storage, site share and withdrawal')


def store_run(gm, author, host, root):
    api(gm, '/admin/cloud-storage', {'enabled': True}, 'PUT')
    assert api(author, '/bookshelf')['limitBytes'] == 50 * 1024 ** 2
    api(author, '/admin/cloud-storage', {'enabled': True, 'quotaMiB': 64}, 'PUT', 403)
    api(gm, '/admin/cloud-storage', {'enabled': True, 'quotaMiB': 64}, 'PUT')
    assert api(author, '/bookshelf')['limitBytes'] == 64 * 1024 ** 2
    print('PASS default 50 MiB, GM 64 MiB; ordinary author cannot set quota')
    old = deepcopy(STORY)
    old['title'] += '（初稿）'
    old['info']['version'] = '1.0'
    slug, community = submit(author, old, root)
    api(host, community, status=404)
    check_cover_cache(host, root / slug, author, community)
    first, = api(host, '/scenario-store')['items']
    assert first['repository']['slug'] == slug and first['source'] == 'repository'
    book = '/bookshelf/' + first['id']
    rev = '?revision=' + first['repository']['revision']
    assert json.loads(api(host, book + rev)['payload']) == old
    check_store_grid(host, root)
    host.goto(ORIGIN + '/workspace/store')
    shop = host.locator('.book-shelf.store')
    row = shop.locator('.shelf-item')
    expect(row).to_contain_text('雾港剧社')
    expect(row).to_contain_text('仅供免费带团')
    for width in [320, 768, 1366]:
        host.set_viewport_size({'width': width, 'height': 850})
        logo = row.get_by_alt_text('AgencyOS 默认封面')
        expect(logo).to_be_visible()
        assert logo.evaluate('''e => {const a=e.getBoundingClientRect(), b=e.parentElement.getBoundingClientRect();
            return Math.abs(a.x+a.width/2-b.x-b.width/2)<2 && Math.abs(a.y+a.height/2-b.y-b.height/2)<2}''')
        assert shop.evaluate('el => el.scrollWidth <= el.clientWidth + 1')
    button(row, '查看剧本').click()
    manifest = root / slug / 'manifest.json'
    original = json.loads(manifest.read_bytes())
    manifest.write_text(json.dumps({**original, 'license': '限个人阅读'}), encoding='utf8')
    dialog = shop.get_by_role('dialog')
    button(dialog, '下载工程').click()
    expect(dialog.get_by_role('alert')).to_contain_text('重新核对署名和许可')
    assert api(host, book + '/cover' + rev, status=409)['code'] == 'SHELF_CHANGED'
    button(dialog, '关闭').click()
    button(shop, '刷新').click()
    expect(row).to_contain_text('限个人阅读')
    print('PASS author consent, exact ZIP, local withdrawal, centered logo at 320/768/1366; license-only change blocked old download')
    submit(author, STORY, root, slug)
    button(shop, '刷新').click()
    expect(row.locator('strong')).to_have_text(STORY['title'])
    new, = api(host, '/scenario-store')['items']
    assert new['id'] == first['id'] and new['repository']['revision'] != first['repository']['revision']
    assert json.loads(api(host, book)['payload']) == STORY
    button(row, '查看剧本').click()
    with host.expect_download() as request:
        button(dialog, '下载下架申请').click()
    text = request.value.path().read_text(encoding='utf8')
    assert slug in text and new['repository']['revision'] in text and '阿季' not in text
    button(row, '查看剧本').click()
    button(dialog, '在工作室打开副本').click()
    host.wait_for_url(ORIGIN + '/studio-lab.html')
    expect(host.get_by_label('章节标题', exact=True)).to_have_value('雨夜值班')
    # Simulate an accepted removal. The local copy is not revoked.
    (root / slug).rename(root.parent / 'withdrawn')
    assert api(host, book + '?revision=' + new['repository']['revision'], status=404)['code'] == 'SHELF_MISSING'
    assert not api(host, '/scenario-store')['items']
    print('PASS update keeps ID; request excludes story; checkout removal immediately refused; Studio copy intact')


def enter_chapter(page, title):
    section = page.locator('details.table-chapter')
    section.locator('summary').click()
    expect(section.locator('summary')).to_contain_text(title)
    return section


def switch(page, label):
    page.get_by_label('目标章节', exact=True).select_option(label=label)
    button(page, '切换章节').click()
    expect(page.locator('details.table-chapter summary')).to_contain_text(label.split(' · ')[1])


def message(page, text):
    chat = page.locator('.p-chat-compose')
    chat.locator('input').fill(text)
    button(chat, '发送').click()
    expect(chat.locator('input')).to_have_value('')


def play(host, player):
    button(host, '发布私有快照').click()
    host.get_by_label('规则模块').select_option('dice-chat')
    button(host, '确认上传并发布').click()
    button(host, '前往开桌表单').click()
    host.locator('#new-table-title').fill(TABLE)
    host.locator('.platform-modal form button[type=submit]').click()
    host.wait_for_url('**/workspace/tables/*')
    url = host.url
    path = '/tables/' + url.split('/')[-1]
    player.goto(url)
    button(player, '加入本桌').click()
    expect(player.get_by_text('已入座玩家', exact=True)).to_be_visible()
    host.reload()
    button(host, '开始本桌').click()
    expect(button(host, '今晚先停')).to_be_visible()
    expect(enter_chapter(host, '雨夜值班')).to_contain_text('小季一直在替哥哥值班')
    player.reload()
    player_view = enter_chapter(player, '雨夜值班')
    expect(player_view).to_contain_text('半张蓝船票')
    expect(button(player, '今晚先停')).to_have_count(0)
    public = api(player, path + '/scenario')
    assert 'release' not in public and '阿季没能应铃' not in str(public) and '交班簿' not in str(public)
    api(host, path + '/rulebooks/markdown', {'title': '渡口值班守则', 'markdown': '三声问渡，一声应船。'}, 'POST', 201)
    message(player, '我带着旧船票，去看看谁在等船。')
    switch(host, '2 · 空船交班')
    player.reload()
    expect(enter_chapter(player, '空船交班')).to_contain_text('湿漉漉的交班簿')
    print('PASS peer host and player joined; private notes and future chapter withheld; clue revealed in chapter 2')
    draft = host.locator('.p-chat-compose input')
    draft.fill('等我想一想')
    button(host, '今晚先停').click()
    dlg = host.get_by_role('dialog', name='今晚先停，不结团')
    expect(button(dlg, '记住原桌，返回大厅')).to_be_disabled()
    button(dlg, '取消').click()
    expect(draft).to_have_value('等我想一想')
    draft.fill('')
    button(host, '今晚先停').click()
    dlg.locator('textarea').fill(NOTE)
    button(dlg, '记住原桌，返回大厅').click()
    host.wait_for_url(ORIGIN + '/workspace')
    assert api(player, path)['status'] == 'active'
    message(player, '我来接下一班。')
    host.reload()
    host.get_by_role('link', name='继续跑团：' + TABLE).click()
    host.wait_for_url(url)
    expect(host.get_by_text('我来接下一班。', exact=True).first).to_be_visible()
    button(host, '续团提示 · 今晚先停').click()
    expect(dlg.locator('textarea')).to_have_value(NOTE)
    button(dlg, '取消').click()
    enter_chapter(host, '空船交班')
    assert api(host, path + '/scenario')['version'] == 1
    assert len(api(player, path + '/rulebooks')) == 1 and NOTE not in str(api(player, path + '/messages'))
    print('PASS no exit with unsent text; host paused, player kept posting, same table resumed at chapter 2 with local-only note')
    message(host, '我系好铜铃，请你摇响第四声。')
    switch(host, '3 · 灯火靠岸')
    player.reload()
    expect(enter_chapter(player, '灯火靠岸')).to_contain_text('早饭想吃什么')
    message(player, '我写下明早的班表，渡船照常。')
    prompts = []
    host.once('dialog', lambda d: (prompts.append(d.message), d.accept()))
    with host.expect_response('**/end') as end:
        button(host, '结束本桌').click()
    assert end.value.ok and all(part in prompts[0] for part in (TABLE, '本桌主持人', '删除本桌规则书', '不能再续团', '只读'))
    player.reload()
    expect(player.get_by_text('本桌已结束，聊天记录为只读。', exact=True)).to_be_visible()
    assert api(host, path)['status'] == 'ended' and api(host, path + '/rulebooks') == []
    assert '明早的班表' in str(api(host, path + '/messages'))
    assert api(player, path + '/messages', {'text': '再发一条'}, 'POST', 409)['code'] == 'TABLE_ENDED'
    print('PASS ending 灯火靠岸; announced rulebook deletion verified, prior chat retained and new messages refused')


if __name__ == '__main__':
    if not __debug__ or sys.argv[1:] != [ORIGIN] or sys.stdin.isatty():
        raise SystemExit('Use node scripts/verify-studio.mjs --rc-store with assertions enabled')
    root = Path(os.environ['AGENCY_SCENARIO_STORE']).resolve() / 'scenarios'
    assert root.parent.name.startswith('agency-rc-store-') and not any(root.iterdir())
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        errors = []
        try:
            admin = account(browser, errors, login=json.load(sys.stdin))
            author, host, player = [account(browser, errors, n) for n in ('雾港剧社', '当班渡工', '末班乘客')]
            store_run(admin, author, host, root)
            play(host, player)
            assert not errors, errors
        finally:
            browser.close()
