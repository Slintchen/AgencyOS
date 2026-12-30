"""Production Web against verify-registration.mjs only; fixture and inbox arrive on stdin."""
import json
import re
import sys
from traceback import extract_tb
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright


WEB = 'http://127.0.0.1:5379'
API = WEB + '/api/v1'
SMTP = 'form[aria-label="配置发信邮箱"]'
POLICY = 'form[aria-label="注册邮箱验证"]'


def open_page(browser, mobile=False):
    page = browser.new_page(
        viewport={'width': 375, 'height': 667} if mobile else {'width': 1440, 'height': 900},
        is_mobile=mobile, has_touch=mobile, locale='zh-CN', reduced_motion='reduce',
        service_workers='block',
    )
    page.set_default_timeout(12000)
    page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(WEB + '/') else r.abort())
    page.route_web_socket(re.compile(r'^(?!ws://127\.0\.0\.1:5379/)'), lambda ws: ws.close())
    return page


def submit(page, button, path, status=200, mobile=False):
    with page.expect_response(API + path) as response:
        if mobile:
            button.tap()
        else:
            button.click()
    result = response.value
    if result.status != status:
        raise AssertionError(f'{path}: HTTP {result.status}')
    return result


def configure_mail(browser, gm):
    page = open_page(browser)
    page.goto(WEB + '/login/gm')
    page.get_by_role('button', name='不允许', exact=True).click()
    page.locator('input[name=email]').fill(gm['email'])
    page.locator('input[name=password]').fill(gm['password'])
    submit(page, page.locator('form button.os-enter'), '/auth/login')
    page.wait_for_url(WEB + '/workspace')
    page.goto(WEB + '/workspace/settings')
    page.get_by_role('button', name='发信邮箱', exact=True).click()
    toggle = page.locator(POLICY + ' input[name=emailVerification]')
    expect(toggle).to_be_disabled()
    form = page.locator(SMTP)
    form.locator('input[name=host]').fill('smtp.registration.test')
    form.locator('input[name=from]').fill('sender@registration.test')
    form.locator('input[name=username]').fill('sender')
    form.locator('input[name=password]').fill(uuid4().hex)
    form.locator('input[name=enabled]').check()
    form.locator('input[name=currentPassword]').fill(gm['password'])
    saved = submit(page, form.get_by_role('button', name='保存设置', exact=True), '/admin/smtp')
    assert saved.json()['data']['enabled'] is True
    expect(toggle).to_be_enabled()
    return page


def set_verification(page, gm, enabled):
    form = page.locator(POLICY)
    toggle = form.locator('input[name=emailVerification]')
    assert toggle.is_checked() != enabled
    toggle.set_checked(enabled)
    form.locator('input[name=currentPassword]').fill(gm['password'])
    result = submit(page, form.get_by_role('button', name='保存注册设置'), '/admin/registration-policy')
    assert result.request.method == 'PUT'
    assert result.json()['data']['emailVerification'] is enabled
    expect(form.locator('input[name=currentPassword]')).to_have_count(0)
    smtp_switch = page.locator(SMTP + ' input[name=enabled]')
    if enabled:
        expect(smtp_switch).to_be_disabled()
    else:
        expect(smtp_switch).to_be_enabled()


def register(browser, mobile, verified):
    page = open_page(browser, mobile)
    with page.expect_response(API + '/auth/registration-policy') as response:
        page.goto(WEB + ('/mobile/register' if mobile else '/register'))
    if response.value.status != 200:
        print('policy', response.value.request.method, response.value.status,
              response.value.json().get('error', {}).get('code'), file=sys.stderr)
    policy = response.value.json()['data']
    assert policy['emailVerification'] is verified and policy['humanVerification'] == 'off'
    email = uuid4().hex + '@registration.test'
    page.locator('input[name=displayName]').fill('手机注册' if mobile else '桌面注册')
    page.locator('input[name=email]').fill(email)
    page.locator('input[name=password]').fill(uuid4().hex)
    create = page.locator('form button.os-enter')
    expect(create).to_be_enabled()
    field = page.locator('input[name=code]')
    send = page.locator('button.registration-send')
    if verified:
        expect(field).to_be_visible()
        expect(field).to_have_attribute('autocomplete', 'one-time-code')
        assert field.evaluate('(input) => input.required && !input.checkValidity()')
        sent = submit(page, send, '/auth/register/code', mobile=mobile)
        assert sent.request.post_data_json == {'email': email}
        assert sent.json()['data'] == {'sent': True, 'retryAfterSeconds': policy['resendSeconds']}
        expect(page.locator('.registration-hint')).to_contain_text('验证码已发送')
        expect(send).to_be_disabled()
        expect(send).to_have_text(re.compile(r'\d+ 秒后重发'))
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
        # Read the actual rendered text, including leading zeroes; never echo it on failure.
        mail = json.loads(sys.stdin.readline())
        assert mail['to'] == email
        code, = re.findall(r'(?<!\d)[0-9]{6}(?!\d)', mail['text'])
        field.fill(code)
    else:
        expect(field).to_have_count(0)
        expect(send).to_have_count(0)
    result = submit(page, create, '/auth/register', 201, mobile)
    payload = result.request.post_data_json
    if verified:
        assert payload['code'] == code
    else:
        assert 'code' not in payload
    user = result.json()['data']['user']
    assert user['role'] == 'player' and user['email'] == email
    page.wait_for_url(WEB + ('/mobile' if mobile else '/workspace'))
    page.close()


def run():
    fixture = json.loads(sys.stdin.readline())
    assert fixture['web'] == WEB
    gm = fixture['gm']
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            register(browser, mobile=False, verified=False)
            admin = configure_mail(browser, gm)
            set_verification(admin, gm, True)
            register(browser, mobile=False, verified=True)
            register(browser, mobile=True, verified=True)
            set_verification(admin, gm, False)
            register(browser, mobile=True, verified=False)
        finally:
            browser.close()


if __name__ == '__main__':
    try:
        run()
    except Exception as error:
        # Playwright exception messages can include form values and DOM snapshots.
        frames = [f'{f.name}:{f.lineno}' for f in extract_tb(error.__traceback__) if f.filename == __file__]
        print('Registration failed:', type(error).__name__, *frames, file=sys.stderr)
        sys.exit(1)
