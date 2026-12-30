"""Correctness checks for the isolated card benchmark; never timed."""


async def check_editor(browser, cfg, seat, measure, leave):
    origin = cfg['web']
    for year in ('2014', '2024'):
        state = await seat(browser, 0, year)
        ctx, p, edit, cards, _, errors = state
        await measure(state)
        frame = next(f for f in p.frames if '/module-web/' in f.url)
        await frame.locator('[data-sheet-tab="主要"]').click()
        changed = '保存复验' + year
        await frame.locator('[aria-label="角色姓名"]:visible').fill(changed)
        await frame.locator('[aria-label="角色姓名"]:visible').blur()
        await p.get_by_role('button', name='核对并保存').click()
        await p.locator('dialog.workshop-review').get_by_text(changed, exact=True).first.wait_for()
        async with p.expect_response(lambda r: r.request.method == 'PATCH' and cards[0]['id'] in r.url) as saved:
            await p.get_by_role('button', name='保存到原角色卡').click()
        assert (await saved.value).ok
        await edit.wait_for()
        await p.reload()
        await p.get_by_role('heading', name=changed, exact=True).wait_for()
        cards[0]['name'] = changed
        await measure(state)
        await leave(state)
        print(year, 'PATCH and reload OK')

        # The old account's book remains in this browser. Check the new user's
        # visible tabs, not just the selected name. Do not clear local storage.
        await p.goto(origin + '/workspace')
        menu = p.get_by_role('button', name='切换侧边菜单')
        await p.locator('#platform-navigation').wait_for(state='attached')
        if await menu.is_visible():
            await menu.click()
        async with p.expect_response(lambda r: r.url.endswith('/auth/logout')) as logout:
            await p.get_by_role('button', name='退出登录').click()
        assert (await logout.value).ok
        other = cfg['users'][1]
        await p.goto(origin + '/login')
        await p.locator('[name=email]').fill(other['email'])
        await p.locator('[name=password]').fill(other['password'])
        deny = p.get_by_role('button', name='不允许', exact=True)
        if await deny.is_visible():
            await deny.click()
        await p.locator('button.os-enter').click()
        await p.wait_for_url(lambda url: '/login' not in url)
        other_cards = other['cards'][year]
        await p.goto(origin + '/workspace/sheets/' + other_cards[0]['id'])
        await measure((ctx, p, edit, other_cards, {}, errors))
        frame = next(f for f in p.frames if '/module-web/' in f.url)
        assert changed not in await frame.locator('.character-tabs').inner_text()
        await leave(state)
        print(year, 'account switch OK')
        await ctx.close()

    state = await seat(browser, 2, '2024')
    ctx, p, edit, cards, _, errors = state
    await p.route('**/card-core-*.js', lambda route: route.abort('internetdisconnected'), times=1)
    await edit.click()
    await p.get_by_text('角色卡程序加载失败', exact=False).wait_for(timeout=9000)
    await p.get_by_role('button', name='重试', exact=True).click()
    await p.locator('.card-workshop iframe:visible:not([inert])').wait_for()
    frame = next(f for f in p.frames if '/module-web/' in f.url)
    await frame.wait_for_function('''name=>document.querySelector('[aria-label="角色姓名"]')?.value===name''', arg=cards[0]['name'])
    await leave(state)
    await ctx.close()
    print('Interrupted download and retry OK')
