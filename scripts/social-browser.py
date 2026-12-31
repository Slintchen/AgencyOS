"""SOC-01D: production Web and five real users on verify-social.mjs's loopback fixture."""
import json
import re
import sys
from traceback import extract_tb
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright


WEB = 'http://127.0.0.1:5386'
API = WEB + '/api/v1'
COC = '/coc7/scenarios'
PREVIEW = '/table-admissions/preview'
SECRET = '仅守密人知道的秘密结局'


def button(scope, name):
    return scope.get_by_role('button', name=name, exact=True)


def result(response, status):
    if response.status != status:
        print('Unexpected HTTP status:', response.status, 'expected', status,
              response.url.split('?')[0], file=sys.stderr)
        raise AssertionError()
    return response.json().get('data') if status < 300 else None


class Seat:
    def __init__(self, browser, login, mobile=False, gm=False):
        self.mobile = mobile
        self.home = '/mobile' if mobile else '/workspace'
        self.errors = []
        context = browser.new_context(
            viewport={'width': 390, 'height': 844} if mobile else {'width': 1440, 'height': 900},
            locale='zh-CN', is_mobile=mobile, has_touch=mobile, reduced_motion='reduce',
            service_workers='block',
        )
        context.route('**/*', lambda r: r.continue_() if r.request.url.startswith(WEB + '/') else r.abort())
        context.route_web_socket(re.compile(r'^(?!ws://127\.0\.0\.1:5386/)'), lambda ws: ws.close())
        p = self.p = context.new_page()
        p.set_default_timeout(15000)
        p.on('pageerror', lambda _: self.errors.append('pageerror'))
        p.goto(WEB + ('/mobile/me' if mobile else '/login/gm' if gm else '/login'))
        self.click(button(p, '不允许'))
        p.locator('[name=email]').fill(login['email'])
        p.locator('[name=password]').fill(login['password'])
        data = self.submit(p.locator('form button.os-enter'), '/auth/login')
        self.id = data['user']['id']
        self.name = data['user']['displayName']
        self.headers = {'authorization': 'Bearer ' + data['token']}
        assert data['user']['role'] == ('gm' if gm else 'player')
        p.wait_for_url(WEB + self.home)
        expect(p.get_by_role('button', name=re.compile('^好友与邀请'))).to_be_visible()

    def click(self, control):
        if self.mobile:
            control.tap()
        else:
            control.click()

    def submit(self, control, path, status=200):
        with self.p.expect_response(lambda r: r.url == API + path and r.request.method == 'POST') as sent:
            self.click(control)
        return result(sent.value, status)

    def api(self, path, body=None, status=200):
        response = self.p.request.fetch(
            API + path, method='GET' if body is None else 'POST', data=body,
            headers=self.headers, max_redirects=0, timeout=15000,
        )
        return result(response, status)

    def center(self, tab=None):
        self.p.goto(WEB + self.home)
        self.click(self.p.get_by_role('button', name=re.compile('^好友与邀请')))
        panel = self.p.get_by_role('dialog', name='好友与邀请', exact=True)
        expect(panel.get_by_test_id('social-friend-code')).to_be_visible()
        if tab:
            self.click(panel.get_by_role('button', name=re.compile('^' + tab)))
        return panel

    def preview(self, room, code=None):
        panel = self.center('房间邀请')
        if code:
            panel.get_by_label('房间邀请码', exact=True).fill(code)
            control = button(panel, '用邀请码加入')
        else:
            card = panel.get_by_role('article').filter(has_text=room['title'])
            control = button(card, '查看并报名')
        data = self.submit(control, PREVIEW)
        assert data['room']['id'] == room['id'] and data['admission']
        assert data['room'].get('ruleSet') == room.get('ruleSet')
        assert SECRET not in str(data)
        for obj in (data, data['room']):
            assert not {'participants', 'players', 'hosts', 'keeperNotes', 'messages', 'scenarioReleaseId'} & obj.keys()
        view = self.p.get_by_role('dialog', name='查看并报名', exact=True)
        expect(view).to_contain_text(room['title'])
        assert view.evaluate('(el) => el.scrollWidth <= el.clientWidth + 1')
        self.no_persistence(data['admission'], code)
        return view

    def no_persistence(self, *values):
        # Keep the comparison in-page; neither storage nor temporary credentials enter the log.
        assert self.p.evaluate('''values => values.every(value =>
          ![location.href, JSON.stringify(localStorage), JSON.stringify(sessionStorage)]
            .some(text => text.includes(value)))''', [s for s in values if s])

    def investigator(self, name):
        batch = self.api('/coc7/generation-batches', {}, 201)
        return self.api('/coc7/characters', {
            'batchId': batch['id'], 'method': 'random', 'choice': 0,
            'profile': {'name': name, 'age': 27, 'occupationId': 'occ-2'},
        }, 201)


def friendship(host, friend, other):
    panel = host.center()
    code = panel.get_by_test_id('social-friend-code').inner_text()
    assert re.fullmatch(r'F-[A-Z0-9]{4}-[A-Z0-9]{4}', code)
    panel = friend.center()
    panel.get_by_label('好友码', exact=True).fill(code)
    friend.submit(button(panel, '发送申请'), '/friends')
    inbox = host.center('好友申请')
    row = inbox.get_by_role('article').filter(has_text=friend.name)
    host.submit(button(row, '同意'), '/friends')
    panel = other.center()
    panel.get_by_label('好友码', exact=True).fill(code)
    other.submit(button(panel, '发送申请'), '/friends')
    inbox = host.center('好友申请')
    host.submit(button(inbox.get_by_role('article').filter(has_text=other.name), '同意'), '/friends')
    friends = host.api('/social')['friends']
    assert {f['id'] for f in friends} == {friend.id, other.id}
    assert all(set(f) == {'id', 'displayName'} for f in friends)
    expect(friend.center().get_by_role('article').filter(has_text=host.name)).to_be_visible()
    print('PASS friends: mobile request, desktop acceptance, second friend without invitation')


def path_of(room):
    return (COC if 'keeperId' in room else '/tables') + '/' + room['id']


def check_lists(seats, room, members):
    coc = 'keeperId' in room
    path = COC + '/page' if coc else '/tables'
    for seat in seats:
        public = seat.api(path)
        if coc:
            public = public['items'] + seat.api(COC)
        assert room['id'] not in str(public) and room['title'] not in str(public)
        mine = seat.api(path + '?scope=mine')
        rows = mine['items'] if coc else mine
        assert (room['id'] in {r['id'] for r in rows}) == (seat in members)
        if seat not in members:
            seat.api(path_of(room), status=404)
        else:
            assert seat.api(path_of(room))['title'] == room['title']


def coc_check(seats):
    host, friend, other, stranger, gm = seats
    first = friend.investigator('原卡侦探')
    second = stranger.investigator('副本侦探')
    bystander = other.investigator('候场侦探')
    p = host.p
    p.goto(WEB + '/coc/scenarios?create=1')
    p.get_by_label('剧本名称', exact=True).fill('雾中孤岛')
    p.get_by_label('守密人私密笔记', exact=True).fill(SECRET)
    password = p.locator('input[type=password]')
    password.fill('clear-me')
    p.get_by_label('可见范围').select_option('unlisted')
    expect(password).to_have_count(0)
    room = host.submit(button(p, '创建非公开调查'), COC, 201)
    assert room['visibility'] == 'unlisted' and not room['private'] and room['keeperNotes'] == SECRET
    path = path_of(room)
    table = '/tables/' + room['id']
    p.wait_for_url(WEB + '/coc/scenarios/' + room['id'] + '**')
    check_lists(seats, room, [host])
    other.api(path + '/join', {'characterId': bystander['id']}, 404)
    panel = p.get_by_role('dialog', name='邀请好友', exact=True)
    expect(panel).to_be_visible()
    row = panel.get_by_role('article').filter(has_text=friend.name)
    host.submit(button(row, '发送邀请'), table + '/invitations')
    assert not other.api('/social')['received'] and not gm.api('/social')['received']
    sent = friend.api('/social')['received']
    assert len(sent) == 1 and sent[0]['room']['id'] == room['id']
    other.api(PREVIEW, {'invitationId': sent[0]['id']}, 404)
    print('PASS CoC7: unlisted creation, public and personal lists, directed invitation')

    form = friend.preview(room)
    friend.api(path, status=404)
    assert host.api(path)['participants'] == []
    radio = form.get_by_role('radio', name=re.compile('原卡侦探'))
    friend.click(radio)
    expect(form).not_to_contain_text('副本侦探')
    host.submit(button(row, '撤回邀请'), '/table-invitations/' + sent[0]['id'] + '/dismiss')
    friend.submit(button(form, '以此身份加入调查'), path + '/join', 404)
    assert host.api(path)['participants'] == []
    host.submit(button(row, '发送邀请'), table + '/invitations')
    form = friend.preview(room)
    friend.click(form.get_by_role('radio', name=re.compile('原卡侦探')))
    joined = friend.submit(button(form, '以此身份加入调查'), path + '/join')
    entry, = joined['participants']
    assert entry['userId'] == friend.id and entry['characterId'] == first['id']
    assert entry['review']['status'] == 'pending' and 'keeperNotes' not in joined
    assert not friend.api('/social')['received']
    print('PASS CoC7: mobile preview, withdrawal, re-invitation, own original pending review')

    code_path = table + '/invite-code'
    code = host.submit(button(panel, '生成邀请码'), code_path)['code']
    expect(panel.get_by_test_id('social-room-code')).to_have_text(code)
    assert re.fullmatch(r'R-([A-Z0-9]{4}-){2}[A-Z0-9]{4}', code)
    stale = stranger.api(PREVIEW, {'code': code})
    button(panel, '更换邀请码').click()
    fresh = host.submit(button(panel, '确认更换邀请码'), code_path)['code']
    assert fresh != code
    expect(panel.get_by_test_id('social-room-code')).to_have_text(fresh)
    host.no_persistence(code, fresh)
    stranger.api(PREVIEW, {'code': code}, 404)
    stranger.api(path + '/join', {'characterId': second['id'], 'admission': stale['admission']}, 404)
    form = stranger.preview(room, fresh)
    stranger.click(form.get_by_role('radio', name=re.compile('副本侦探')))
    expect(form).not_to_contain_text('原卡侦探')
    stranger.click(form.get_by_role('radio', name=re.compile('复制参团')))
    joined = stranger.submit(button(form, '复制并加入调查'), path + '/join')
    entry, = [v for v in joined['participants'] if v['userId'] == stranger.id]
    assert entry['characterId'] != second['id'] and entry['review']['status'] == 'pending'
    button(panel, '关闭邀请码').click()
    host.submit(button(panel, '确认关闭邀请码'), code_path)
    other.api(PREVIEW, {'code': fresh}, 404)
    assert stranger.api('/social')['friends'] == []
    check_lists(seats, room, [host, friend, stranger])
    host.click(button(panel, '关闭'))
    # Closing the invitation panel must refresh the KP's roster without a reload.
    for player in (friend, stranger):
        row = p.locator('.abyss-roster').filter(has_text=player.name)
        host.click(button(row, '审核角色卡'))
        reviewed = host.submit(button(p, '通过当前版本'), path + '/reviews/' + player.id)
        expect(row).to_contain_text('已通过')
    assert reviewed['canStart']
    stranger.p.goto(WEB + '/coc/scenarios?scope=mine')
    link = stranger.p.locator(f'a[href="/coc/scenarios/{room["id"]}"]')
    expect(link).to_contain_text(room['title'])
    stranger.click(link)
    expect(stranger.p.get_by_role('heading', name=room['title'], exact=True)).to_be_visible()
    print('PASS CoC7: rotation, stale preview denied, copied card, KP review and return after closure')


def generic_join(seat, room, form, sheet=None):
    if sheet:
        picker = form.locator('#preview-join-sheet')
        picker.select_option(sheet['id'])
        # Each applicant owns both editions, but only the matching one can be selected.
        options = picker.locator('option:not([value=""])')
        expect(options).to_have_count(1)
        expect(options).to_contain_text(room['ruleSet'])
    joined = seat.submit(button(form, '加入本桌'), path_of(room) + '/join')
    assert joined['access']['member']
    player, = [v for v in joined['players'] if v['id'] == seat.id]
    assert player['sheetId'] == (sheet['id'] if sheet else None)
    seat.p.wait_for_url(WEB + '/workspace/tables/' + room['id'])


def create_generic(host, title, edition=None):
    module = 'dnd5e' if edition else 'dice-chat'
    p = host.p
    p.goto(WEB + '/workspace/modules/' + module + '/tables')
    host.click(button(p, '发起新桌'))
    form = p.get_by_role('dialog', name='发起新桌')
    form.locator('#new-table-title').fill(title)
    if edition:
        form.locator(f'[name=ruleSet][value="{edition}"]').check()
    password = form.locator('#new-table-password')
    password.fill('clear-me')
    form.locator('[name=visibility][value=unlisted]').check()
    expect(password).to_have_count(0)
    form.locator('[name=visibility][value=public]').check()
    expect(password).to_have_value('')
    form.locator('[name=visibility][value=unlisted]').check()
    room = host.submit(button(form, '创建非公开桌'), '/tables', 201)
    assert room['visibility'] == 'unlisted' and not room['private']
    assert room['module'] == module and room.get('ruleSet') == edition
    p.wait_for_url(WEB + '/workspace/tables/' + room['id'])
    panel = p.get_by_role('dialog', name='邀请好友', exact=True)
    expect(panel).to_contain_text(title)
    return room, panel


def generate_code(host, room, panel):
    code = host.submit(button(panel, '生成邀请码'), path_of(room) + '/invite-code')['code']
    expect(panel.get_by_test_id('social-room-code')).to_have_text(code)
    host.no_persistence(code)
    return code


def resume(seat, room):
    # Wait for the real room lifecycle to save its return target, then revalidate it on the home page.
    seat.p.wait_for_function('''id => Object.keys(localStorage).some(k =>
      k.startsWith('agencyos.recent-room.v1.') && JSON.parse(localStorage[k]).id === id)''',
                             arg=room['id'])
    seat.p.goto(WEB + seat.home)
    target = '/workspace/tables/' + room['id']
    link = seat.p.locator(('.mob-hero' if seat.mobile else '.module-directory-resume') + ' a')
    expect(link).to_have_attribute('href', target)
    seat.click(link)
    seat.p.wait_for_url(WEB + target)
    expect(seat.p.locator('h1').filter(has_text=room['title'])).to_be_attached()


def dnd_check(seats):
    host, friend, other, stranger, _ = seats
    for edition, player in [('2014', friend), ('2024', stranger)]:
        sheets = {year: player.api('/sheets', {
            'module': 'dnd5e', 'kind': 'adventurer' + year,
            'name': '远征者' + year, 'values': {},
        }, 201) for year in ['2014', '2024']}
        room, controls = create_generic(host, '远征雪山' + edition, edition)
        path = path_of(room)
        code = None
        if player == friend:
            panel = host.center()
            row = panel.get_by_role('article').filter(has_text=player.name)
            button(row, '邀请好友').click()
            row.get_by_role('combobox').select_option(room['id'])
            host.submit(button(row, '发送邀请'), path + '/invitations')
        else:
            code = generate_code(host, room, controls)
        form = player.preview(room, code)
        player.api(path, status=404)
        assert host.api(path)['players'] == []
        expect(form.locator('#preview-join-password')).to_have_count(0)
        generic_join(player, room, form, sheets[edition])
        if code:
            host.click(button(controls, '关闭邀请码'))
            host.submit(button(controls, '确认关闭邀请码'), path + '/invite-code')
            other.api(PREVIEW, {'code': code}, 404)
        check_lists(seats, room, [host, player])
        resume(player, room)
        print('PASS D&D', edition, 'code' if code else 'invitation', 'edition filtering and seat')


def dice_check(seats):
    host, friend, other, stranger, gm = seats
    lobby = WEB + '/workspace/modules/dice-chat/tables'
    room, controls = create_generic(host, '周末秘密骰局')
    path = path_of(room)
    for outsider in [other, stranger, gm]:
        outsider.api(path + '/join', {}, 404)
    code = generate_code(host, room, controls)
    view = friend.preview(room, code)
    generic_join(friend, room, view)
    check_lists(seats, room, [host, friend])
    for seat in seats:
        seat.p.goto(lobby)
        expect(seat.p.get_by_role('button', name=re.compile('^好友与邀请'))).to_be_visible()
        link = seat.p.locator(f'a[href="/workspace/tables/{room["id"]}"]')
        expect(button(seat.p, '公共大厅')).to_have_attribute('aria-pressed', 'true')
        expect(seat.p.get_by_text('暂无符合条件的桌', exact=True)).to_be_visible()
        expect(link).to_have_count(0)
        if seat not in (host, friend):
            continue
        seat.click(button(seat.p, '我的团'))
        if seat == host:
            seat.click(button(seat.p, '我主持的'))
        seat.click(link)
        seat.p.wait_for_url(WEB + '/workspace/tables/' + room['id'])
    print('PASS dice-chat: desktop launch, mobile code join, both personal return paths')
    return code


def password_check(seats):
    host, friend, _, stranger, _ = seats
    password = uuid4().hex
    # Legacy request: no visibility and no admission on an ordinary join.
    room = host.api('/tables', {'module': 'dice-chat', 'title': '旧公开密码桌', 'password': password}, 201)
    path = path_of(room)
    for seat in seats:
        public, = [r for r in seat.api('/tables') if r['id'] == room['id']]
        assert public['private'] and public.get('visibility', 'public') == 'public'
    stranger.api(path + '/join', {}, 403)
    stranger.p.goto(WEB + '/workspace/modules/dice-chat/tables')
    card = stranger.p.locator('section.p-card').filter(has_text=room['title'])
    expect(card).to_contain_text('公开 · 需密码')
    stranger.click(card.get_by_role('link', name='进入本桌'))
    stranger.p.locator('#join-table-pw').fill(password)
    assert stranger.submit(button(stranger.p, '加入本桌'), path + '/join')['access']['member']
    row = host.center().get_by_role('article').filter(has_text=friend.name)
    host.click(button(row, '邀请好友'))
    row.get_by_role('combobox').select_option(room['id'])
    host.submit(button(row, '发送邀请'), path + '/invitations')
    view = friend.preview(room)
    field = view.locator('#preview-join-password')
    field.fill('invalid')
    friend.submit(button(view, '加入本桌'), path + '/join', 403)
    expect(view.get_by_role('alert')).to_be_visible()
    field.fill(password)
    generic_join(friend, room, view)
    print('PASS public password table: ordinary and invited players must still provide password')


def branch_check(seats, room_code):
    host, _, employee, stranger, _ = seats
    path = '/ta/branches'
    host.p.goto(WEB + path)
    button(host.p, '成立分公司').click()
    host.p.get_by_label('分公司名称').fill('雾港分公司')
    branch = host.submit(button(host.p, '确认成立'), path, 201)
    assert re.fullmatch(r'[0-9a-f]{20}', branch['invite'])
    stranger.api(PREVIEW, {'code': branch['invite']}, 404)
    employee.api(path + '/join', {'invite': room_code}, 400)
    employee.p.goto(WEB + path)
    employee.p.get_by_label('公司邀请码').fill(branch['invite'])
    joined = employee.submit(button(employee.p, '确认加入'), path + '/join')
    assert joined['id'] == branch['id'] and not joined['manager'] and joined['invite'] is None
    assert branch['id'] in {v['id'] for v in employee.api(path)}
    assert branch['id'] not in {v['id'] for v in host.api('/social')['hosting']}
    print('PASS Triangle Agency: branch creation and membership; separate invitation codes')


def run():
    fixture = json.loads(sys.stdin.readline())
    assert fixture['web'] == WEB and len(fixture['users']) == 5
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=['--no-proxy-server', '--disable-background-networking',
                                           '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
        try:
            seats = [Seat(browser, user, mobile=i in (1, 2), gm=i == 4)
                     for i, user in enumerate(fixture['users'])]
            assert len({s.id for s in seats}) == 5
            friendship(*seats[:3])
            coc_check(seats)
            dnd_check(seats)
            code = dice_check(seats)
            password_check(seats)
            branch_check(seats, code)
            assert not any(s.errors for s in seats)
            print('PASS SOC-01D: five isolated accounts; desktop and touch Chromium')
        finally:
            browser.close()


if __name__ == '__main__':
    try:
        run()
    except Exception as error:
        # Playwright exceptions can include a form value, invitation code or rendered DOM.
        frames = [f'{f.name}:{f.lineno}' for f in extract_tb(error.__traceback__) if f.filename == __file__]
        print('SOC-01D failed:', type(error).__name__, *frames, file=sys.stderr)
        sys.exit(1)
