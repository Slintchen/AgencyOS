"""Production bundle + isolated local accounts. Run verify-studio.mjs --mobile."""
import json
from pathlib import Path
import sys
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from mobile_rooms import check_rooms

origin = sys.argv[1]
assert origin == 'http://127.0.0.1:5368'
gm = json.load(sys.stdin)
out = Path('.runtime/mobile-m1')
out.mkdir(parents=True, exist_ok=True)
sizes = [(320, 568), (375, 667), (412, 915), (430, 932), (768, 1024), (844, 390), (390, 844)]
errors = []


def check(page, screen):
    logo = page.locator('.mob-brand img').evaluate('(image) => image.currentSrc || image.src')
    assert page.request.get(logo).body() == Path('apps/web/src/assets/run/logo.webp').read_bytes()
    for width, height in sizes:
        page.set_viewport_size({'width': width, 'height': height})
        bad = page.evaluate('''() => [...document.querySelectorAll('html, .mob-app, .mob-app a, .mob-app button, .mob-app label')]
          .filter(el => el.offsetWidth && (el.scrollWidth > el.clientWidth+1 ||
          (el.matches('a,button') && (el.offsetWidth < 44 || el.offsetHeight < 44))))
          .map(el => [el.className, el.offsetWidth, el.offsetHeight, el.scrollWidth])''')
        assert not bad, (width, screen, bad)
    page.evaluate('window.scrollTo(0, 0)')
    page.screenshot(path=str(out / (screen + '.png')), full_page=True)


def submit(page, account, expected):
    page.locator('[name=email]').fill(account['email'])
    page.locator('[name=password]').fill(account['password'])
    with page.expect_response(lambda r: r.url.endswith(('/auth/login','/auth/register'))) as sent:
        page.locator('.os-enter').tap()
    assert sent.value.status == expected, sent.value.status
    if expected < 300:
        # Do not emit a full form accessibility snapshot (including fixture secrets) on failure.
        page.locator('.mob-row[href]').first.wait_for(state='visible')


def logout(page):
    page.locator('.mob-nav a[href="/mobile/me"]').tap()
    with page.expect_response('**/auth/logout'):
        page.get_by_role('button', name='退出登录').tap()
    expect(page.locator('input[name=email]')).to_be_visible()
    expect(page).to_have_url(origin + '/mobile')


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True,
                              has_touch=True, locale='zh-CN', reduced_motion='reduce')
    # Chromium 92 on Honor Play: successful responses must still reach the directory.
    ctx.add_init_script('''delete Object.hasOwn; delete Array.prototype.at;
        delete Crypto.prototype.randomUUID; delete AbortSignal.prototype.throwIfAborted;
        delete URLSearchParams.prototype.size;
        delete CanvasRenderingContext2D.prototype.roundRect;
        delete AbortSignal.any; delete AbortSignal.timeout;
        // Chromium 92 reports the SVG drawing bounds instead of the viewport.
        window.ResizeObserver = class extends ResizeObserver {
          constructor(callback) {
            super((entries, observer) => callback(entries.map(e =>
              e.target.matches('svg.cb-canvas') ? {target:e.target,contentRect:e.target.getBBox()} : e
            ), observer));
          }
        };''')
    p = ctx.new_page()
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.set_default_timeout(9000)
    p.goto(origin+'/mobile/me')
    expect(p.get_by_role('heading', name='用户登录')).to_be_visible()
    check(p,'login')
    p.get_by_role('button',name='不允许').tap()
    p.get_by_role('link',name='注册账号').tap()
    p.locator('[name=displayName]').fill('雾港调查员')
    player = {'email':uuid4().hex+'@studio.test', 'password':uuid4().hex}
    submit(p,player,201)
    expect(p.locator('.mob-heading')).to_contain_text('雾港调查员')
    expect(p.locator('.mob-hero')).to_contain_text('选择规则')
    check(p,'first')
    p.get_by_role('button',name='切换夜间模式').tap()
    if p.evaluate('document.fullscreenEnabled'):
        p.get_by_role('button',name='进入全屏').tap()
        p.get_by_role('button',name='退出全屏').tap()
    p.locator('.mob-hero a').tap()
    p.get_by_role('searchbox').fill('missing-module')
    expect(p.get_by_role('status')).to_contain_text('没有匹配')
    p.get_by_role('searchbox').fill('dice-chat')
    expect(p.locator('.mob-row')).to_have_count(1)
    expect(p.locator('.mob-row')).to_have_attribute('href','/workspace/modules/dice-chat/overview')
    p.get_by_role('searchbox').clear()
    check(p,'modules')
    logout(p)
    p.get_by_role('link',name='平台 GM 登录').tap()
    expect(p.locator('h1')).to_have_text('平台 GM 登录')
    expect(p.locator('.auth-cookie-consent')).to_have_count(0)
    submit(p,gm,200)
    title='第七声雾钟 · 测试桌'
    # Visit the actual table to set the bookmark via the regular room lifecycle.
    table = p.evaluate('''async title => {
      const response = await fetch('/api/v1/tables',{method:'POST', headers:{'Content-Type':'application/json',
        Authorization:'Bearer '+sessionStorage.getItem('triangle.agency.session')},
        body:JSON.stringify({module:'dice-chat',title,operationId:crypto.randomUUID()})});
      if (!response.ok) throw Error('table creation: '+response.status);
      return (await response.json()).data.id;
    }''',title)
    p.goto(origin+'/workspace/tables/'+table)
    p.wait_for_function('''id => Object.keys(localStorage).some(k=>k.startsWith('agencyos.recent-room.v1.') && JSON.parse(localStorage[k]).id===id)''',arg=table)
    p.goto(origin+'/mobile')
    expect(p.locator('.mob-hero a')).to_have_attribute('href','/workspace/tables/'+table)
    expect(p.locator('.mob-hero')).to_contain_text(title)
    check(p,'resume')
    p.reload()
    expect(p.locator('.mob-hero')).to_contain_text(title)
    check_rooms(browser, p, player, table, origin, errors)
    p.goto(origin+'/mobile')
    expect(p.locator('.mob-hero')).to_contain_text(title)
    p.route('**/api/v1/tables/'+table,lambda route:route.fulfill(status=403,json={'error':{'message':'已离桌'}}))
    p.get_by_role('button',name='刷新列表').tap()
    expect(p.locator('.mob-hero')).to_contain_text('选择规则')
    p.unroute('**/api/v1/tables/'+table)
    logout(p)
    submit(p,player,200)
    expect(p.locator('.mob-heading')).to_contain_text('雾港调查员')
    expect(p.locator('.mob-app')).not_to_contain_text(title)
    p.locator('.mob-nav a[href="/mobile/me"]').tap()
    check(p,'account')
    p.get_by_role('link',name='切换到完整版').tap()
    expect(p.locator('.platform-app')).to_be_visible()
    p.locator('.platform-menu-btn').tap()
    p.locator('.platform-nav .mobile-entry').tap()
    expect(p.locator('.mob-heading')).to_contain_text('雾港调查员')
    logout(p)
    # Opt in explicitly; a new tab should restore the user without a copied session token.
    p.get_by_label('保持登录').tap()
    p.get_by_role('button', name='允许 Cookies', exact=True).tap()
    p.get_by_label('保持登录').check()
    p.route('**/api/v1/auth/login', lambda r: r.fulfill(status=503,json={'error':{'message':'模拟服务暂不可用'}}))
    submit(p,player,503)
    expect(p.get_by_role('alert')).to_be_visible()
    p.unroute('**/api/v1/auth/login')
    submit(p,player,200)
    restored=ctx.new_page()
    with restored.expect_response('**/api/v1/auth/restore') as response:
        restored.goto(origin+'/mobile')
    assert response.value.ok
    expect(restored.locator('.mob-heading')).to_contain_text('雾港调查员')
    restored.close()
    desk = browser.new_page(viewport={'width':1366,'height':850})
    desk.goto(origin+'/login')
    expect(desk.locator('.os-welcome')).to_be_visible()
    expect(desk.locator('.mobile-entry')).to_be_hidden()
    assert not errors, errors
    print('Mobile M1 OK: seven sizes, registration, GM/player login, resume, refresh denial, switch, desktop')
    browser.close()
