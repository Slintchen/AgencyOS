"""Run pack.py first. Exercise the delivered HTML offline, without server credentials."""
from pathlib import Path
from playwright.sync_api import sync_playwright

out = Path(__file__).resolve().parents[2] / '.runtime' / 'm0-check'
target = (out / 'AgencyOS-M0.html').as_uri()
sizes = [(390, 844), (320, 568), (375, 667), (412, 915), (430, 932), (768, 1024), (844, 390)]


def test(browser, w, h):
    context = browser.new_context(viewport={'width': w, 'height': h}, is_mobile=True,
                                  has_touch=True, offline=True, reduced_motion='reduce')
    p = context.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.on('request', lambda r: errors.append(r.url[:80]) if r.url.startswith('http') else None)
    p.set_default_timeout(2900)
    p.goto(target)
    p.wait_for_selector('.hero')

    def check(name):
        p.wait_for_function('Array.from(document.images).every(i => i.complete && i.naturalWidth)')
        bad = p.evaluate('''() => Array.from(document.querySelectorAll('#app, .scroll, dialog[open], button'))
          .filter(el => el.clientWidth && (el.scrollWidth > el.clientWidth+1 ||
            (el.tagName==='BUTTON' && (el.offsetWidth<44 || el.offsetHeight<44))))
          .map(el=>[el.className,el.dataset.do,el.scrollWidth,el.clientWidth,el.offsetHeight])''')
        assert not bad, (w, h, name, bad)
        if w == 390:
            p.screenshot(path=str(out / (name + '.png')))
        assert not errors, errors

    def tap(action):
        p.locator(f'[data-do="{action}"]:visible').last.tap()

    def closed():
        p.locator('dialog').wait_for(state='hidden')

    check('home')
    if p.evaluate('document.fullscreenEnabled'):
        tap('fullscreen'); p.wait_for_function('!!document.fullscreenElement')
        tap('fullscreen'); p.wait_for_function('!document.fullscreenElement')
    tap('tables'); check('tables')
    tap('filter:三角机构'); assert p.locator('.row').count() == 1
    tap('filter:全部'); tap('room:0'); check('bell')
    box = p.locator('input')
    box.fill('检查钟楼')
    tap('rolePanel'); check('card'); tap('pick:1'); tap('roll'); check('roll')
    tap('throw'); closed(); assert '聆听' in p.locator('.result').inner_text()
    assert box.input_value() == '检查钟楼'
    p.reload(); p.wait_for_selector('input'); assert box.input_value() == '检查钟楼'
    box.tap(); p.set_viewport_size({'width':w, 'height':max(240,h-320)})
    p.wait_for_function('''() => document.querySelector('input').getBoundingClientRect().bottom <= visualViewport.height+1''')
    check('typing')
    box.fill('<b>原文</b>'); p.locator('[type=submit]').tap()
    assert p.locator('article p').last.inner_text() == '<b>原文</b>'
    p.set_viewport_size({'width':w,'height':h})
    box.tap(); tap('roll'); tap('back'); closed()
    tap('book'); check('book'); tap('chapter:1'); tap('preview:clue'); tap('book')
    assert p.locator('.feed .clue').count() == 1
    tap('preview:clue'); tap('publish'); closed(); tap('paper:1'); check('paper')
    assert '退潮' in p.locator('.note').inner_text()
    p.go_back(); closed(); tap('book'); tap('preview:read'); tap('publish'); closed()
    assert '倒影' not in p.locator('.feed').inner_text() and '灯光' in p.locator('.feed').inner_text()
    box.fill('留下草稿'); tap('back'); p.wait_for_selector('.row')
    for i, name in [(1,'agency'),(2,'spire')]:
        tap('room:'+str(i)); check(name); assert not box.input_value()
        tap('roll'); tap('throw'); closed(); assert p.locator('.result').count() == 1
        tap('back'); p.wait_for_selector('.row')
    tap('room:0'); assert box.input_value() == '留下草稿'
    tap('back'); p.wait_for_selector('.row'); tap('role'); tap('card:2'); tap('roll'); tap('throw')
    assert '星陨尖塔' in p.locator('header').inner_text()
    assert not errors, errors
    context.close()
    print(w,h,'OK',flush=True)


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    for size in sizes:
        test(browser, *size)
    browser.close()
