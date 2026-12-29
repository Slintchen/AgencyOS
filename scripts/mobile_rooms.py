"""M2: two real clients against verify-studio's isolated local API."""
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import expect
from handbook.story import project, KEY, TABLE, HANDOUTS, LETTER
from mobile_encounters import encounters


def api(page, path, body=None):
    return page.evaluate('''async ([path, body]) => {
        const headers = {};
        const token = sessionStorage.getItem('triangle.agency.session');
        if (token) headers.Authorization = 'Bearer '+token;
        if (body) headers['Content-Type'] = 'application/json';
        const response = await fetch('/api/v1'+path, {method:body?'POST':'GET',headers,
            body:body?JSON.stringify(body):undefined});
        const result = await response.json();
        if (!response.ok) throw Error(path+': '+response.status+' '+result.error?.message);
        if (path==='/auth/login'||path==='/auth/register') {
            sessionStorage.setItem('triangle.agency.session',result.data.token);
            return result.data.user.id;
        }
        return result.data;
    }''', [path, body])


def layout(page, name):
    for w, h in [(320, 568), (844, 390), (360, 424), (390, 844), (360, 654)]:
        page.set_viewport_size({'width': w, 'height': h})
        page.wait_for_function('Math.abs(document.querySelector(".m2-room").offsetHeight - visualViewport.height)<2')
        bad = page.evaluate('''() => [...document.querySelectorAll(`.m2-room, .m2-bar,
          .m2-room [data-m2-feed], .m2-room textarea, .m2-room .p-chat-compose,
          .m2-room .abyss-composer, .m2-room .composer, .m2-room form button`)]
          .filter(el=>{
            const r=el.getBoundingClientRect();
            return r.width && (r.x < -1 || r.right>innerWidth+1 || r.bottom>innerHeight+1 ||
              r.top < -1 || el.scrollWidth>el.clientWidth+2 || (el.hasAttribute('data-m2-feed') && r.height<80));
          }).map(el=>[el.className,el.offsetWidth,el.offsetHeight,el.scrollWidth,el.getBoundingClientRect().top])''')
        assert not bad, (name, w, h, bad)
    page.screenshot(path=f'.runtime/mobile-m2/{name}.png')


def speak(phone, peer, selector, message):
    field = phone.locator(selector)
    expect(phone.locator('[inert] '+selector)).to_have_count(0, timeout=15000)
    field.fill(message)
    expect(field).to_have_value(message)
    field.dispatch_event('keydown', {'key': 'Enter', 'isComposing': True, 'keyCode': 229})
    expect(field).to_have_value(message)
    phone.locator('.m2-room form button:not([type=button])').last.tap()
    expect(field).to_have_value('')
    for page in (phone, peer):
        expect(page.locator('[data-m2-feed]').get_by_text(message, exact=True)).to_have_count(1, timeout=10000)


def coc(phone, peer, uid, origin, other):
    draft = api(phone, '/scenario-studio', {'module':'coc7', **project()})
    edition = api(phone, '/scenario-studio/'+draft['id']+'/releases', {'revision':1})
    sid = api(phone, '/coc7/scenarios', {'title': '雾港 · 失踪的守灯人', 'capacity': 2,
        'scenarioReleaseId':edition['id'], 'operationId':str(uuid4())})['id']
    root = '/coc7/scenarios/'+sid
    batch = api(peer, '/coc7/generation-batches', {})
    card = api(peer, '/coc7/characters', {'batchId': batch['id'], 'choice': 0, 'method':'random',
               'profile': {'name':'阿岚', 'age':25, 'occupationId':'occ-2'}})
    api(peer, root+'/join', {'characterId':card['id']})
    api(phone, root+'/reviews/'+uid, {'characterId':card['id'], 'cardVersion':card['version'], 'decision':'approved'})
    other.goto(origin+'/api/v1/protocol')
    second = api(other, '/auth/register', {'email':uuid4().hex+'@studio.test', 'password':uuid4().hex,
                                          'displayName':'守塔人的旧友'})
    batch = api(other, '/coc7/generation-batches', {})
    guest = api(other, '/coc7/characters', {'batchId':batch['id'], 'choice':0, 'method':'random',
                'profile':{'name':'伊莎贝拉', 'age':29, 'occupationId':'occ-2'}})
    api(other, root+'/join', {'characterId':guest['id']})
    api(phone, root+'/reviews/'+second, {'characterId':guest['id'], 'cardVersion':guest['version'], 'decision':'approved'})
    path = '/tables/'+sid+'/tactical'
    def prepare(op, **fields):
        view = api(phone, path)
        if op == 'settings':
            fields = {'settings': {**view['settings'], **fields}}
        api(phone, path, {'version':view['version'], 'action':{'op':op, **fields}})
    prepare('settings', enabled=True)
    prepare('publish', scenes=[{'id':'pier','name':'雾港码头','width':8,'height':6,
            **{k:[0]*48 for k in ('ground','objects','rugs','props','blocked')}}])
    for x, actor in enumerate((card,guest),start=3):
        prepare('deploy',id='investigator:'+actor['id'],scene='pier',x=x,y=2)
    api(phone, root+'/start', {})
    view = api(peer, path)
    assert [c['id'] for c in view['cards']] == ['investigator:'+card['id']]
    assert not any(p.get('bars') for p in view['scenes'][0]['pawns'] if not p.get('controls'))
    for i in range(101):
        api(peer, root+'/messages', {'content':f'巡夜日志 {i:03d}'})
    url = origin+'/coc/rooms/'+sid
    phone.goto(url)
    peer.goto(url)
    expect(peer.locator('.abyss-composer')).to_be_visible()
    expect(peer.locator('.m2-bar')).to_have_count(0)
    feed = phone.locator('.m2-room [data-m2-feed]')
    expect(feed).to_contain_text('巡夜日志 100')
    expect(feed).not_to_contain_text('巡夜日志 000')
    with phone.expect_request(lambda r: '/messages?before=' in r.url):
        feed.locator('.abyss-load-older').tap()
    expect(feed).to_contain_text('巡夜日志 000')
    phone.get_by_label('跳到最新消息').tap()
    expect(feed.get_by_text('巡夜日志 100')).to_be_in_viewport()
    phone.locator('.m2-targets button').tap()
    phone.get_by_label('守密人消息样式').select_option('bubble')
    phone.locator('.m2-targets button').tap()
    speak(phone, peer, '.abyss-composer textarea', '雾散了，灯塔的门开着。')
    peer.locator('.abyss-composer textarea').fill('我查看门上的划痕。')
    peer.locator('.abyss-composer textarea').press('Enter')
    expect(feed).to_contain_text('我查看门上的划痕。', timeout=10000)
    phone.get_by_role('button', name='自定义骰', exact=True).tap()
    dialog = phone.get_by_role('dialog', name='自定义掷骰')
    dialog.get_by_text('D100', exact=True).tap()
    dialog.get_by_label('用途').fill('查验刻痕')
    dialog.locator('.abyss-primary').tap()
    expect(dialog).to_have_count(0)
    result = api(peer, root+'/messages')['items'][-1]
    assert result['content'] == '1D100：查验刻痕'
    for page in (phone, peer):
        roll = page.locator('[data-m2-feed] .abyss-roll')
        expect(roll).to_have_count(1, timeout=10000)
        expect(roll).to_contain_text('1D100')
        expect(roll).to_contain_text('查验刻痕')
        expect(roll.locator('p b')).to_have_text(str(result['roll']['total']))
    layout(phone, 'coc')
    dossier(phone, peer, root, card)
    field_tools(phone, peer, other, root)
    api(phone, root+'/end', {})
    phone.reload()
    expect(phone.locator('.m2-title')).to_contain_text('已封存')
    expect(phone.locator('.m2-room .abyss-composer')).to_have_count(0)
    expect(phone.locator('.m2-room .abyss-roll').filter(has_text='查验刻痕')).to_have_count(1)
    phone.locator('.m2-bar').get_by_text('快照').tap()
    phone.locator('.m3-roster-item').filter(has_text='阿岚').tap()
    frozen = phone.locator('.m3-sheet[data-snapshot=true]')
    expect(frozen).to_be_visible()
    expect(frozen.locator('button:not([role=tab])')).to_have_count(0)
    frozen.get_by_role('tab',name='技能').tap()
    expect(frozen.locator('button[data-skill-id]')).to_have_count(0)
    expect(frozen.locator('.m3-skill-row').filter(has_text='侦查').first).to_contain_text('+1')
    phone.get_by_label('关闭窗口',exact=True).tap()
    phone.locator('.m2-bar').get_by_text('工具').tap()
    expect(phone.locator('.m35-pane').get_by_text('进入战斗模式')).to_have_count(0)
    phone.locator('.m35-tabs').get_by_text('结团复盘').tap()
    phone.locator('.m35-story summary').first.tap()
    expect(phone.locator('.m35-story')).to_contain_text(HANDOUTS[KEY][1])
    expect(phone.locator('.m35-story .abyss-clue-delivery')).to_have_count(0)
    print('M3.5 OK: chase, combat, handbook, clue isolation, shared board, map, recap', flush=True)
    print('Mobile M3 OK: phone + tablet, two seats, rolls, state, growth, sanity and archive', flush=True)


def field_tools(kp, player, other, root):
    print('M3.5: field tools', flush=True)
    out = Path('.runtime/mobile-m35')
    out.mkdir(parents=True, exist_ok=True)

    def fits(page, name):
        page.screenshot(path=str(out/(name+'.png')))
        bad = page.evaluate('''() => [...document.querySelectorAll(`.m35-pane,.m35-tabs,.m35-drawers,
            .m35-encounters,.m35-story,.abyss-combat-panel,.coc-chase,.abyss-modal,.abyss-handbook,
            .abyss-clue-delivery,.cb-drawer.is-open,.tm.tw.drawer,.tw-top`)]
            .filter(el=>el.offsetWidth && (el.scrollWidth>el.clientWidth+2 ||
              el.getBoundingClientRect().right>innerWidth+1 || el.getBoundingClientRect().left<-1))
            .map(el=>[el.className,el.clientWidth,el.scrollWidth])''')
        assert not bad, (name, bad)

    player.set_viewport_size({'width':390,'height':844})
    player.locator('.m2-open').tap()
    kp.locator('.m2-room textarea').fill('守灯人去了哪里？')
    for page in (kp,player):
        page.locator('.m2-bar').get_by_text('工具').tap()
        expect(page.locator('.m35-pane .abyss-combat-panel')).to_be_visible()
    print(encounters(kp,player,fits),flush=True)
    for page,title in ((kp,'手册与线索'),(player,'见闻与线索')):
        page.locator('.m35-tabs').get_by_text(title).tap()
        page.locator('.m35-story .abyss-studio-chapter > summary').tap()
    book = kp.locator('.m35-story .abyss-handbook')
    expect(book).to_contain_text('KP-NOTE')
    see = player.locator('.m35-story')
    expect(see).to_contain_text('铁窗外')
    expect(see).not_to_contain_text('KP-')
    expect(see.locator('.abyss-clue-delivery')).to_have_count(0)
    for w,h in [(320,568),(844,390),(768,1024),(1024,768),(360,654)]:
        kp.set_viewport_size({'width':w,'height':h})
        expect(kp.locator('.m3-split')).to_have_count(int(w>=760))
        if w>=760:
            kp.get_by_label('跳到最新消息').tap()
        fits(kp, 'book-'+str(w))
    read = book.get_by_role('region',name='本章朗读')
    read.get_by_text('预览朗读',exact=True).tap()
    expect(read.locator('.abyss-handbook-copy')).not_to_contain_text('KP-')
    read.get_by_text('确认全桌朗读',exact=True).tap()
    expect(player.locator('[data-m2-feed]')).to_contain_text('铁窗外',timeout=10000)
    expect(player.locator('[data-m2-feed]')).not_to_contain_text('KP-')
    form = kp.locator('.m35-story .abyss-clue-delivery')
    inbox = kp.locator('.m35-story .abyss-clue-inbox')
    for rid in (KEY,TABLE):
        form.get_by_label('本章线索',exact=True).select_option(rid)
        if rid==KEY:
            form.get_by_role('checkbox',name='雾港调查员',exact=True).check()
        else:
            form.get_by_role('radio',name='全桌').check()
        form.get_by_text('预览发放',exact=True).tap()
        preview = form.locator('.abyss-clue-preview')
        expect(preview).to_contain_text(HANDOUTS[rid][1])
        if rid==KEY:
            expect(preview).to_contain_text('雾港调查员')
            expect(preview).not_to_contain_text('守塔人的旧友')
            preview.scroll_into_view_if_needed()
            fits(kp,'clue-preview')
        form.get_by_text('确认发放',exact=True).tap()
        row = inbox.locator('article').filter(has_text=HANDOUTS[rid][0])
        expect(row).to_contain_text(HANDOUTS[rid][1])
        if rid==KEY:
            expect(row.get_by_text('预览上板')).to_have_count(0)
            assert not api(other,root+'/studio/resources')['clues']
    expect(see.locator('.abyss-clue-inbox article')).to_have_count(2,timeout=15000)
    assert [c['name'] for c in api(other,root+'/studio/resources')['clues']]==[HANDOUTS[TABLE][0]]
    inbox.get_by_text('预览上板',exact=True).tap()
    inbox.get_by_text('确认上板',exact=True).tap()
    expect(inbox).to_contain_text('已添加到共享线索板')
    book.get_by_label('章节目录',exact=True).select_option(LETTER)
    book.get_by_text('切换到此章',exact=True).tap()
    book.get_by_text('确认切章',exact=True).tap()
    expect(see.locator('.abyss-studio-reading h3')).to_have_text('灯塔来信',timeout=15000)
    fits(player,'witness')
    for page in (kp,player):
        drawers = page.locator('.m35-drawers')
        drawers.get_by_text('线索板',exact=True).tap()
        board = page.locator('.cb-drawer.is-open')
        expect(board.locator('.cb-board')).to_be_visible()
        expect(board).to_contain_text('停航旗语')
        expect(board).not_to_contain_text('铜钥匙')
        expect(board.locator('.cb-canvas.tool-pan')).to_be_visible()
        expect(board.locator('.cb-card-paper')).to_be_in_viewport(ratio=0.99)
        expect(board.locator('.cb-card-body').first).to_be_in_viewport(ratio=0.99)
        # A tiny card can be entirely on screen but unreadable on older Android SVG engines.
        page.wait_for_function('document.querySelector(".cb-card-paper")?.getBoundingClientRect().width >= 250')
        board.get_by_label('定位线索卡').tap()
        fits(page,'board-'+str(page.viewport_size['width']))
        board.get_by_label('调查沙盘').tap()
        tactical = page.locator('.tw-investigation.drawer')
        expect(tactical.get_by_label('调查沙盘地图画布')).to_be_visible()
        expect(tactical.get_by_label('调查沙盘场景')).to_have_value('pier')
        tactical.get_by_label('线索板',exact=True).tap()
        expect(board.locator('.cb-card-paper')).to_be_in_viewport(ratio=0.99)
        board.get_by_label('收起线索板').tap()
        drawers.get_by_text('调查沙盘').tap()
        expect(tactical.get_by_label('调查沙盘地图画布')).to_be_visible()
        if page == kp:
            # Chromium cannot change emulated window bounds during native fullscreen.
            if kp.evaluate('!!document.fullscreenElement'):
                tactical.get_by_title('退出全屏').tap()
                kp.wait_for_function('!document.fullscreenElement')
            for w,h in [(320,568),(844,390),(1024,768),(360,654)]:
                kp.set_viewport_size({'width':w,'height':h})
                expect(tactical.get_by_title('收起调查沙盘')).to_be_in_viewport(ratio=0.99)
                expect(tactical.get_by_label('调查沙盘地图画布')).to_be_visible()
                fits(kp,'tactical-'+str(w))
        fits(page,'map-'+str(page.viewport_size['width']))
        tactical.get_by_title('收起调查沙盘').tap()
        expect(tactical).to_have_count(0)
        page.get_by_label('关闭桌内工具').tap()
        expect(page.locator('.m2-room textarea')).to_be_visible()
    expect(kp.locator('.m2-room textarea')).to_have_value('守灯人去了哪里？')
    player.locator('.m2-bar').get_by_label('切换到完整团桌').tap()
    player.set_viewport_size({'width':1280,'height':800})


def dossier(kp, player, root, card):
    print('Mobile M3: investigator and keeper', flush=True)
    out = Path('.runtime/mobile-m3')
    out.mkdir(parents=True, exist_ok=True)

    def fits(page, name):
        bad = page.evaluate('''() => [...document.querySelectorAll(`.m3-rail,.m3-dossier,.m3-sheet,
          .m3-roster,.m3-dossier button,.m3-res-card,.abyss-modal,.abyss-modal form,.m2-bar`)]
          .filter(el=>el.offsetWidth && (el.scrollWidth>el.clientWidth+2 ||
            (el.matches('button') && el.offsetHeight<44) || el.getBoundingClientRect().right>innerWidth+1))
          .map(el=>[el.className,el.clientWidth,el.scrollWidth,el.offsetHeight])''')
        assert not bad, (name, bad)
        page.screenshot(path=str(out/(name+'.png')))

    def close(page):
        page.locator('.abyss-modal').get_by_label('关闭窗口', exact=True).click()

    player.set_viewport_size({'width':390,'height':844})
    player.locator('.m2-open').click()
    bar = player.locator('.m2-bar')
    sheet = player.locator('.m3-sheet')
    dialog = player.get_by_role('dialog', name='向未知发起检定')
    player.locator('.abyss-composer textarea').fill('留在聊天框里的线索')
    player.locator('.abyss-composer-tools').get_by_text('发起检定').click()
    dialog.locator('textarea').fill('未提交的普通检定')
    close(player)
    bar.get_by_text('角色卡').click()
    expect(sheet.locator('.m3-name')).to_have_text('阿岚')
    expect(sheet.locator('.m3-actions button')).to_have_count(1)
    expect(player.locator('.m3-roster-item')).to_have_count(0)
    assert [c['id'] for c in api(player,root+'/room')['characters']] == [card['id']]
    fits(player, 'player')
    sheet.get_by_role('tab', name='背景').click()
    expect(sheet).to_contain_text('资产与信用')
    sheet.get_by_role('tab', name='技能').click()
    search = sheet.get_by_role('searchbox')
    search.fill('无此项')
    expect(sheet).to_contain_text('没有匹配的技能')
    search.fill('侦查')
    skill = next(s for s in card['skills'] if s['name']=='侦查')
    fits(player,'skill')
    sheet.locator('[data-skill-id="'+skill['id']+'"]').click()
    expect(dialog.locator('.m3-check')).to_have_attribute('data-key',skill['id'])
    expect(dialog.locator('.m3-check')).to_contain_text('阿岚 · 侦查')
    expect(dialog.locator('textarea')).to_have_value('')
    dialog.get_by_label('要求难度').select_option('hard')
    dialog.get_by_label('净奖励').select_option('1')
    dialog.locator('textarea').fill('查看窗沿的盐渍')
    fits(player,'check')
    with player.expect_response('**/scenarios/*/rolls') as response:
        dialog.locator('.abyss-primary').click()
    assert response.value.ok, response.value.status
    roll = response.value.json()['data']['roll']
    assert (roll['kind'],roll['key'],roll['target'],roll['difficulty'],roll['bonus']) == ('skill',skill['id'],skill['value'],'hard',1)
    for page in (kp,player):
        expect(page.locator('[data-m2-feed] .abyss-roll').filter(has_text='查看窗沿的盐渍')).to_have_count(1,timeout=10000)
    expect(player.locator('.abyss-composer textarea')).to_have_value('留在聊天框里的线索')
    player.locator('.abyss-composer-tools').get_by_text('发起检定').click()
    expect(dialog.locator('textarea')).to_have_value('未提交的普通检定')
    close(player)
    for selector, kind in [('[data-stat=STR]','attribute'), ('[data-resource=san]','sanity'), ('[data-resource=luck]','luck')]:
        bar.get_by_text('角色卡').click()
        sheet.locator(selector).click()
        expect(dialog.locator('.m3-check')).to_have_attribute('data-kind',kind)
        expect(dialog.get_by_label('要求难度')).to_have_count(1 if kind=='attribute' else 0)
        close(player)
    bar.get_by_text('角色卡').click()
    sheet.get_by_text('背包',exact=True).click()
    expect(player.get_by_role('dialog', name='随身背包 · 阿岚')).to_be_visible()
    fits(player,'backpack')
    close(player)
    bar.get_by_text('角色卡').click()
    kp.locator('.m2-bar').get_by_text('主持台').tap()
    expect(kp.locator('.m3-roster-item')).to_have_count(2)
    fits(kp,'roster')
    kp.locator('.m3-roster-item').filter(has_text='伊莎贝拉').tap()
    expect(kp.locator('.m3-name')).to_have_text('伊莎贝拉')
    kp.locator('.m3-tools').get_by_text('理智与疯狂').tap()
    expect(kp.locator('.abyss-modal select[aria-label=调查员] option:checked')).to_have_text('伊莎贝拉')
    close(kp)
    kp.locator('.m2-bar').get_by_text('主持台').tap()
    kp.locator('.m3-tools').get_by_text('队伍').tap()
    kp.locator('.m3-roster-item').filter(has_text='阿岚').tap()
    for w,h in [(320,568),(360,424),(768,1024),(1024,768),(1280,800),(360,654)]:
        kp.set_viewport_size({'width':w,'height':h})
        expect(kp.locator('.m3-rail')).to_have_count(int(w>=760))
        expect(kp.locator('.m3-name')).to_have_text('阿岚')
        if w>=760:
            rail, chat = [kp.locator(sel).bounding_box() for sel in ('.m3-rail','.m2-room')]
            assert chat['x']+chat['width']<=rail['x']+1 and rail['width']>=320 and chat['width']>=400
            kp.get_by_label('跳到最新消息').tap()
            expect(kp.locator('[data-m2-feed] .abyss-roll').filter(has_text='查看窗沿的盐渍')).to_be_in_viewport()
        if w==1024:
            field = kp.locator('.m2-room textarea')
            field.fill('海风停了。')
            kp.get_by_label('收起侧栏').tap()
            expect(kp.locator('.m3-rail')).to_have_count(0)
            kp.locator('.m2-bar').get_by_text('主持台').tap()
            expect(kp.locator('.m3-name')).to_have_text('阿岚')
            expect(field).to_have_value('海风停了。')
            field.clear()
            kp.get_by_label('跳到最新消息').tap()
        fits(kp,'kp-'+str(w)+'x'+str(h))
    kp.locator('.m3-actions').get_by_text('更新状态').tap()
    state = kp.get_by_role('dialog',name='更新状态 · 阿岚')
    for name in ['HP','理智','MP','幸运']:
        state.get_by_label('减少'+name).tap()
    state.get_by_label('调整原因').fill('礁石下的低语')
    fits(kp,'adjust')
    with kp.expect_response('**/characters/*/resources') as response:
        state.get_by_text('保存状态').tap()
    assert response.value.ok, response.value.status
    for k, before in card['resources'].items():
        assert response.value.json()['data']['resources'][k] == before-1
        expect(sheet.locator('[data-resource='+k+'] .m3-res-val')).to_contain_text(str(before-1), timeout=10000)
    expect(player.locator('[data-m2-feed]')).to_contain_text('礁石下的低语',timeout=10000)
    kp.locator('.m2-bar').get_by_text('主持台').tap()
    kp.locator('.m3-actions').get_by_text('添加成长').tap()
    growth = kp.get_by_role('dialog', name='添加成长 · 阿岚')
    growth.get_by_label('成长技能').select_option(skill['id'])
    growth.get_by_label('成长方式').select_option('direct')
    growth.get_by_label('成长原因').fill('找到了潮汐表')
    growth.locator('.abyss-primary').tap()
    expect(growth).to_have_count(0)
    sheet.get_by_role('tab', name='技能').click()
    row = sheet.locator('[data-skill-id="'+skill['id']+'"]')
    expect(row.locator('.m3-badge.ok')).to_have_text('+1',timeout=10000)
    expect(row.locator('b')).to_have_text(str(skill['value']+1)+'%')
    kp.locator('.m2-bar').get_by_text('主持台').tap()
    kp.locator('.m3-tools').get_by_text('理智与疯狂').tap()
    expect(kp.locator('.abyss-modal .abyss-mind-status')).to_be_visible()
    expect(kp.locator('.abyss-modal select[aria-label=调查员]')).to_have_value(card['id'])
    fits(kp,'sanity')
    close(kp)
    close(player)
    bar.get_by_label('切换到完整团桌').click()
    expect(player.locator('.m3-dossier')).to_have_count(0)
    player.set_viewport_size({'width':1280,'height':800})


def ta(phone, peer, origin):
    hq = api(phone, '/ta/branches/hq')
    api(peer, '/ta/branches/join', {'invite':hq['invite']})
    mid = api(phone, '/ta/missions', {'name':'消失的电梯', 'code':'MOBILE-02', 'type':'retrieval',
        'scheduledAt':datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z'),
        'summary':'外勤通讯验证', 'capacity':2})['id']
    api(peer, '/ta/missions/'+mid+'/join', {})
    api(phone, '/ta/missions/'+mid+'/start', {})
    for page in (phone, peer):
        page.goto(origin+'/field/'+mid)
        expect(page.locator('.composer textarea')).to_be_visible()
    expect(phone.locator('.m2-title')).to_contain_text('已连接')
    speak(phone, peer, '.composer textarea', '电梯在第十三层停下了。')
    phone.locator('.composer-tools button').last.tap()
    phone.locator('.modal textarea[name=label]').fill('检查楼层')
    phone.locator('.modal form button.primary').tap()
    phone.locator('.chat-toolbar .tabs button').last.tap()
    expect(phone.locator('.message-stream')).not_to_contain_text('电梯在第十三层停下了。')
    for page in (phone, peer):
        expect(page.locator('.message-stream')).to_contain_text('检查楼层', timeout=10000)
    phone.locator('.chat-toolbar .tabs button').first.tap()
    layout(phone, 'ta')


def generic(phone, peer, table, uid, origin):
    root = '/tables/'+table
    api(peer, root+'/join', {})
    def act(op, **fields):
        view = api(phone, root+'/tactical')
        if op == 'settings':
            fields = {'settings': {**view['settings'], **fields}}
        api(phone, root+'/tactical', {'version':view['version'], 'action':{'op':op, **fields}})
    act('settings', enabled=True)
    act('publish', scenes=[{'id':'hall', 'name':'大厅', 'width':5, 'height':5,
        **{k:[0]*25 for k in ('ground','objects','rugs','props','blocked')}}])
    card = next(c for c in api(phone, root+'/tactical')['cards'] if c['owner']==uid)
    act('deploy', id=card['id'], scene='hall', x=1, y=1)
    api(phone, root+'/start', {})
    act('settings', sceneChat=True)
    peer.goto(origin+'/workspace'+root)
    expect(peer.locator('.p-chat-compose')).to_be_visible()
    phone.goto(origin+'/mobile')
    phone.locator('.mob-hero a').tap()
    target = phone.locator('.m2-room .sc-target select')
    target.select_option('#hall')
    field = phone.get_by_label('桌内消息')
    field.fill('灯下有一封信。')
    phone.get_by_label('切换到完整团桌').tap()
    expect(phone.locator('.m2-room')).to_have_count(0)
    phone.locator('.m2-open').tap()
    expect(field).to_have_value('灯下有一封信。')
    expect(target).to_have_value('#hall')
    speak(phone, peer, '.p-chat-compose input', '灯下有一封信。')
    assert any((m.get('scene') or {}).get('id')=='hall' and m.get('text')=='灯下有一封信。'
               for m in api(peer, root+'/messages')['items'])
    phone.locator('.m2-room .sc-tab').filter(has_text='大厅').tap()
    expect(phone.locator('.m2-room .p-chat-stream')).to_contain_text('灯下有一封信。')
    layout(phone, 'generic')
    phone.locator('.m2-bar').get_by_text('骰子', exact=True).tap()
    phone.locator('.m2-faces').get_by_text('D20', exact=True).tap()
    expect(phone.get_by_label('骰式', exact=True)).to_have_value('1d20')
    phone.get_by_placeholder('用途（选填）').fill('私骰查验')
    phone.get_by_label('骰子可见范围').select_option('private')
    phone.locator('.m2-rolls button[type=submit]').tap()
    expect(phone.locator('.m2-rolls')).to_contain_text('私骰查验')
    assert '私骰查验' not in str(api(peer, root+'/rolls'))
    assert '私骰查验' not in str(api(peer, root+'/messages'))
    expect(peer.locator('.p-chat-stream')).not_to_contain_text('私骰查验')
    phone.screenshot(path='.runtime/mobile-m2/dice.png')
    phone.get_by_label('骰式', exact=True).fill('12d6')
    phone.get_by_label('骰子可见范围').select_option('table')
    phone.get_by_placeholder('用途（选填）').fill('大厅公开骰')
    phone.locator('.m2-rolls button[type=submit]').tap()
    expect(peer.locator('.p-chat-stream')).to_contain_text('大厅公开骰', timeout=10000)
    expect(peer.locator('.p-chat-stream')).not_to_contain_text('私骰查验')
    expect(phone.locator('.m2-rolls .p-msg').filter(has_text='大厅公开骰').locator('.p-die')).to_have_count(12)
    assert phone.locator('.m2-rolls').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
    phone.locator('.m2-bar').get_by_text('聊天', exact=True).tap()


def check_rooms(browser, phone, player, table, origin, errors):
    out = Path('.runtime/mobile-m2')
    out.mkdir(parents=True, exist_ok=True)
    peer = browser.new_page(viewport={'width':1280, 'height':800}, has_touch=True, locale='zh-CN', reduced_motion='reduce')
    peer.set_default_timeout(12000)
    other = browser.new_page()
    peer.on('pageerror', lambda ex: errors.append(str(ex)))
    peer.goto(origin+'/api/v1/protocol')
    uid = api(peer, '/auth/login', player)
    try:
        print('Mobile M2: CoC7', flush=True)
        coc(phone, peer, uid, origin, other)
        print('Mobile M2: TA', flush=True)
        ta(phone, peer, origin)
        print('Mobile M2: generic', flush=True)
        phone.goto(origin+'/workspace/tables/'+table)
        phone.wait_for_function('''id=>Object.keys(localStorage).some(k=>k.startsWith('agencyos.recent-room.v1.') && JSON.parse(localStorage[k]).id===id)''', arg=table)
        generic(phone, peer, table, uid, origin)
        assert not errors, errors
    except Exception:
        phone.screenshot(path=str(out/'failure.png'))
        peer.screenshot(path=str(out/'peer-failure.png'))
        print('Page errors:', errors)
        raise
    finally:
        other.close()
        peer.close()
    print('Mobile M2 OK: pagination, channels, drafts, private dice, CoC7, TA, two clients')
