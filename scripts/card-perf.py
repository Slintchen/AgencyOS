"""Isolated D&D editor benchmark. Run through verify-card-perf.mjs only."""
import asyncio
import json
from pathlib import Path
from statistics import median
import sys
from playwright.async_api import async_playwright

cfg = json.load(sys.stdin)
origin = cfg['web']
assert origin == 'http://127.0.0.1:5376'
mode = sys.argv[1] if len(sys.argv) > 1 else 'verify'
assert mode in ('baseline', 'probe', 'verify', 'recovery')
out = Path('.runtime/card-perf')
out.mkdir(exist_ok=True, parents=True)


async def seat(browser, i, year):
    user = cfg['users'][i]
    ctx = await browser.new_context(locale='zh-CN', viewport={'width': 1440, 'height': 960})
    p = await ctx.new_page()
    p.set_default_timeout(18000)
    errors, encodings = [], {}
    p.on('pageerror', lambda error: errors.append(str(error)[:100]))
    def observe(r):
        if '/module-web/' in r.url:
            encodings[r.url.split('#')[0]] = r.headers.get('content-encoding', 'identity')
            if r.status >= 400:
                errors.append(r.status)
    p.on('response', observe)
    await p.add_init_script('''{
        window.longTasks=[];
        window.stages={};
        addEventListener('click', e=>{if(e.target.closest('.sheet-pages [role=tab]')) stages.tabClick=Math.round(performance.now())},true);
        for(const event of ['DOMContentLoaded','load','dnd-card-style-ready','dnd-card-stage','dnd-card-ready','dnd-card-startup'])
            addEventListener(event,e=>{stages[event+(typeof e.detail==='string'?':'+e.detail:'')]=Math.round(performance.now())});
        new PerformanceObserver(list=>longTasks.push(...list.getEntries().map(e=>e.duration))).observe({type:'longtask'});
        addEventListener('message', e=>{
            if(window.events && e.data?.type==='agencyos:card-v1')events[e.data.ready?'ready':'reply']=performance.now()-events.start;
        });
        addEventListener('click', e=>{if(e.target.closest('button')?.innerText.trim()==='编辑角色卡') window.events={start:performance.now()}},true);
    }''')
    await p.goto(origin + '/login')
    await p.locator('[name=email]').fill(user['email'])
    await p.locator('[name=password]').fill(user['password'])
    await p.get_by_role('button', name='不允许', exact=True).click()
    async with p.expect_response(lambda r: r.url.endswith('/auth/login')) as login:
        await p.locator('button.os-enter').click()
    status = (await login.value).status
    assert status == 200, ('login', status)
    await p.wait_for_url(lambda url: '/login' not in url)
    cards = user['cards'][year]
    await p.goto(origin + '/workspace/sheets/' + cards[0]['id'])
    edit = p.get_by_role('button', name='编辑角色卡', exact=True)
    await edit.wait_for()
    assert not encodings, 'module preload before click'
    return ctx, p, edit, cards, encodings, errors


async def measure(state, idx=0):
    ctx, p, edit, cards, encodings, errors = state
    await edit.click()
    name = cards[idx]['name']
    # Hit-test both documents on the first usable frame. Send a real pointer
    # event, not DOM .click(), and include the resulting render in the timer.
    target = await p.wait_for_function('''name=>{
        const f=document.querySelector('.card-workshop iframe'), d=f?.contentDocument;
        if(!d || f.inert || !f.checkVisibility({visibilityProperty:true})) return;
        const field=d.querySelector('[aria-label="角色姓名"]:not([readonly]):not(:disabled)');
        const button=d.querySelector('.sheet-pages button:nth-child(2):enabled');
        if(!field?.checkVisibility() || field.value!==name || !button ||
           d.querySelector('.character-tabs [aria-selected=true]')?.textContent!==name) return;
        const b=button.getBoundingClientRect(), r=f.getBoundingClientRect();
        const x=b.left+b.width/2, y=b.top+b.height/2, px=r.left+f.clientLeft+x, py=r.top+f.clientTop+y;
        if(document.elementFromPoint(px,py)!==f || !button.contains(d.elementFromPoint(x,y)))return;
        return [px,py,Math.round(performance.now()-events.start)];
    }''',arg=name)
    x, y, info_at = await target.json_value()
    await p.mouse.click(x,y)
    frame = next(f for f in p.frames if '/module-web/' in f.url)
    await frame.wait_for_function('''()=>document.querySelector('.paper[role=tabpanel] .features-page-grid')?.checkVisibility() &&
        document.querySelector('.sheet-pages button:nth-child(2)[aria-selected=true]')?.id===document.querySelector('.paper[role=tabpanel]')?.getAttribute('aria-labelledby')''')
    info = await p.evaluate('''()=>({ms: Math.round(performance.now()-events.start),ready:Math.round(events.ready),reply:Math.round(events.reply),
      shell:performance.getEntriesByType('resource').filter(e=>e.startTime>=events.start && !e.name.includes('/module-web/')).reduce((s,e)=>s+e.transferSize,0)})''')
    timing = await frame.evaluate('''()=>({tasks:longTasks,files:[...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')].filter(e=>e.name.startsWith(location.origin+'/api/module-web/')).map(e=>({url:e.name.split('#')[0],start:Math.round(e.startTime),first:Math.round(e.responseStart),end:Math.round(e.responseEnd),bytes:e.transferSize,raw:e.decodedBodySize}))})''')
    for f in timing['files']:
        url = f.pop('url')
        f.update(file=url.split('/')[-1] or 'index.html', encoding=encodings.get(url, 'cached'))
    assert not errors, errors
    info.update(timing, stages=await frame.evaluate('stages'), visible=info_at, total=info['shell'] + sum(f['bytes'] for f in timing['files']))
    if mode=='probe': print(info['stages'])
    return info


async def leave(state):
    _, p, edit, *_ = state
    await p.get_by_role('button', name='返回纸面卡', exact=True).click()
    await edit.wait_for()


async def switch(state):
    _, p, _, cards, *_ = state
    frame = next(f for f in p.frames if '/module-web/' in f.url)
    await frame.locator('[data-sheet-tab="主要"]').click()
    return await frame.evaluate('''async name=>{
        const button=[...document.querySelectorAll('.character-tabs button')].find(b=>b.textContent===name);
        const now=performance.now();button.click();
        do{
            await new Promise(requestAnimationFrame);
            const current=document.querySelector('.character-tabs [aria-selected=true]')?.textContent;
            const fields=[...document.querySelectorAll('[aria-label="角色姓名"]')].filter(e=>e.checkVisibility());
            if(current===name && fields.length===1 && fields[0].value===name)return Math.round(performance.now()-now);
        }while(performance.now()-now<3000);
        throw Error('wrong active character');
    }''', cards[0]['name'])


async def main():
    runs = []
    def log(year, kind, info):
        runs.append(dict(year=year, kind=kind, **info))
        print(year, kind, info['ms'], info.get('total'), info.get('ready'), info.get('reply'), info.get('visible'))
        (out / (mode+'.json')).write_text(json.dumps(runs, indent=2), encoding='utf8')
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(args=['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
        print(browser.version)
        if mode == 'recovery':
            from card_recovery import check_editor
            await check_editor(browser, cfg, seat, measure, leave)
            await browser.close()
            return
        first_batch = asyncio.get_running_loop().time()
        for year, count in [('2024', {'baseline':3,'verify':5,'probe':1}[mode]), ('2014', 2 if mode=='verify' else 0)]:
            for n in range(count):
                state = await seat(browser, n, year)
                log(year, 'cold', await measure(state))
                await leave(state)
                log(year, 'warm', await measure(state))
                if mode!='baseline':
                    await leave(state)
                    if n == 0:
                        await state[1].reload()
                        log(year, 'reload', await measure(state))
                        await leave(state)
                    await state[1].goto(origin + '/workspace/sheets/' + state[3][1]['id'])
                    log(year, 'second', await measure(state, 1))
                    log(year, 'switch', {'ms': await switch(state)})
                await state[0].close()
        if mode=='verify':
            for n in range(3):
                # 15 logins/minute on the unmodified API. Pace fixture setup,
                # never the simultaneous clicks. No sharing auth or cache.
                if n == 1:
                    await asyncio.sleep(max(0, first_batch + 65 - asyncio.get_running_loop().time()))
                states = await asyncio.gather(*(seat(browser, i, '2024') for i in range(5)))
                group = await asyncio.gather(*(measure(state) for state in states))
                for row in group:
                    log('2024', 'group'+str(n), row)
                await asyncio.gather(*(state[0].close() for state in states))
        await browser.close()
    if mode!='baseline':
        for year in {r['year'] for r in runs}:
            for kind, limit in [('cold',4000), ('warm',800), ('switch',300)]:
                assert median(r['ms'] for r in runs if r['kind']==kind and r['year']==year)<=limit, (kind,year)
        assert all(r['ms']<=8000 for r in runs if r['kind'].startswith('group'))
        assert all(r.get('total',0)<=1500000 for r in runs)


asyncio.run(main())
