"""F1 browser regression. Run via verify-coc7-studio.mjs, never against an existing campaign."""
import json
import re
import sys
from urllib.parse import parse_qs, urlsplit
from uuid import UUID, uuid4

from playwright.sync_api import expect, sync_playwright


ORIGIN = "http://127.0.0.1:5347"
API = ORIGIN + "/api/v1"
CREATE = API + "/coc7/scenarios"
STUDIO = ORIGIN + "/studio-lab.html"
DESKTOP = {"width": 1366, "height": 860}
PANEL = "details.abyss-studio-chapter"
SOURCE = "雾港来信·守密人底稿"
PUBLIC = ["钟声从走廊尽头传来。", "信封上沾着潮湿的海盐。"]
NOTES = ["暗格藏在钟摆后。", "灯塔看守故意写错了日期。"]


def button(base, name):
    return base.get_by_role("button", name=name, exact=True)


def api(page, path, data=None, *, method="GET", status=200):
    token = page.evaluate("sessionStorage.getItem('triangle.agency.session')")
    response = page.request.fetch(
        API + path, method=method, data=data, max_redirects=0,
        headers={"Authorization": "Bearer " + token} if token else {},
    )
    assert response.status == status, (method, path, response.status, response.json().get("error"))
    return response.json().get("data")


def account(browser, errors, name=None, login=None):
    page = browser.new_page(locale="zh-CN", viewport=DESKTOP)
    page.set_default_timeout(20_000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(API + "/protocol")
    if login:
        session = api(page, "/auth/login", login, method="POST")
    else:
        session = api(page, "/auth/register", {
            "email": uuid4().hex + "@studio.test", "displayName": name, "password": uuid4().hex,
        }, method="POST", status=201)
    page.evaluate("token => sessionStorage.setItem('triangle.agency.session', token)", session["token"])
    assert session["user"]["role"] == ("gm" if login else "player")
    return page, session["user"]["id"]


def widths(page, node):
    for width in (375, 320):
        page.set_viewport_size({"width": width, "height": 740})
        expect(node).to_be_visible()
        sizes = node.evaluate("""el => [document.documentElement, el].map(item => {
            const rect = item.getBoundingClientRect();
            return [rect.left, rect.right, item.scrollWidth - item.clientWidth];
        })""")
        for left, right, overflow in sizes:
            assert left >= -1 and right <= width + 1 and overflow <= 1, (width, sizes)
    page.set_viewport_size(DESKTOP)


def manuscript(host):
    # A text-only project: no map, NPC, tactical editor, rule markers or existing user files.
    chapters = []
    for i, title in enumerate(["牢房醒来", "灯塔来信"]):
        chapters.append({
            "id": str(uuid4()), "title": title, "resources": [], "blocks": [
                {"id": str(uuid4()), "kind": "公开描述", "text": PUBLIC[i]},
                {"id": str(uuid4()), "kind": "主持笔记", "text": NOTES[i]},
            ],
        })
    project = {"title": SOURCE, "outline": "主持大纲", "appendix": "", "library": [],
               "formatVersion": 2, "rules": [], "info": {}, "chapters": chapters}
    host.goto(STUDIO)
    button(host, "本地工程").click()
    host.once("dialog", lambda dialog: dialog.accept())
    host.locator('.project-files input[type="file"]').set_input_files({
        "name": "fog.agency-studio.json", "mimeType": "application/json",
        "buffer": json.dumps(project, ensure_ascii=False).encode(),
    })
    expect(host.get_by_role("dialog")).to_have_count(0)
    expect(host.get_by_label("章节标题", exact=True)).to_have_value("牢房醒来")


def release_panel(host, draft=None):
    button(host, "发布私有快照").click()
    panel = host.get_by_role("dialog", name="发布私有快照")
    panel.get_by_label("规则模块").select_option("coc7")
    target = panel.get_by_label("发布到")
    expect(target).to_be_enabled()
    expect(target).to_have_value("")
    if draft:
        target.select_option(draft)
    return panel


def publish(host, draft=None):
    panel = release_panel(host, draft)
    confirm = button(panel, "确认更新并发布" if draft else "确认上传并发布")
    if draft:
        expect(confirm).to_be_disabled()
        panel.get_by_label("我已核对目标，确认整稿替换").check()
    with host.expect_response(lambda r: r.request.method == "POST" and r.url.endswith("/releases")) as res:
        confirm.click()
    assert res.value.ok
    edition = res.value.json()["data"]
    assert edition["module"] == "coc7" and edition["title"] == SOURCE
    assert len(edition["chapters"]) == 2
    expect(panel.locator(".release-id")).to_have_text(edition["id"])
    widths(host, panel)
    button(panel.locator(".export-actions"), "用此版发起调查").click()
    return edition


def launch(host, edition, title, links, launches, *, retry=False, previous=None):
    picker = host.locator("#new-table-edition")
    expect(picker).to_have_value(edition["id"])
    host.wait_for_url(ORIGIN + "/coc/scenarios")
    link = urlsplit(links[-1])
    params = parse_qs(link.query)
    assert link.path == "/coc/scenarios" and set(params) == {"create", "handoff"}
    assert params["create"] == ["1"] and UUID(params["handoff"][0])
    assert edition["id"] not in links[-1]
    dialog = host.locator(".abyss-modal")
    name = dialog.get_by_placeholder("例如：雨夜来信")
    summary = dialog.get_by_label("剧本简介")
    expect(name).to_have_value("")
    expect(summary).to_have_value("")
    name.fill(title)
    summary.fill("公开招募介绍")
    if previous:
        picker.select_option(previous["id"])
        expect(dialog.locator("#new-table-release-help")).to_contain_text("r1 · 首章：牢房醒来")
        picker.select_option(edition["id"])
        expect(dialog.locator("#new-table-release-help")).to_contain_text("r2 · 首章：码头")
        expect(name).to_have_value(title)
    widths(host, dialog)
    # Each preceding handoff produced one operation, even if the browser retried it.
    assert len({body["operationId"] for body in launches}) == len(links) - 1, "Unexpected automatic launch"
    submit = button(dialog, "发布调查启事")
    lost = []
    if retry:
        # Complete the real POST at the server, but make the browser see a failed connection.
        def disconnect(route):
            if route.request.method != "POST":
                route.continue_()
                return
            response = route.fetch(max_redirects=0)
            lost.append((response.status, response.json()["data"]["id"]))
            route.abort("failed")

        host.route(CREATE, disconnect)
        submit.click()
        expect(dialog.locator(".abyss-error")).to_contain_text("尚未确认是否已发布")
        host.unroute(CREATE, disconnect)
        expect(name).to_have_value(title)
        expect(picker).to_have_value(edition["id"])
    with host.expect_response(lambda r: r.url == CREATE and r.request.method == "POST") as res:
        submit.click()
    assert res.value.status == (200 if retry else 201), (title, res.value.status)
    table = res.value.json()["data"]
    assert table["title"] == title and table["summary"] == "公开招募介绍"
    assert table["status"] == "recruiting" and table["hasScenario"]
    assert not {"scenarioReleaseId", "_studio", "releaseId", "operationId"}.intersection(table)
    assert launches[-1]["scenarioReleaseId"] == edition["id"] and UUID(launches[-1]["operationId"])
    notice = json.dumps([table, launches[-1]], ensure_ascii=False)
    assert all(private not in notice for private in [SOURCE, *NOTES, *PUBLIC, "主持大纲"])
    if retry:
        assert lost == [(201, table["id"])] and launches[0] == launches[1]
        print("PASS lost first response: identical operation returned the original investigation")
    expect(dialog).to_have_count(0)
    return table["id"]


def start(host, player, player_id, table):
    batch = api(player, "/coc7/generation-batches", method="POST", status=201)
    card = api(player, "/coc7/characters", {
        "batchId": batch["id"], "choice": 0, "method": "random",
        "profile": {"name": "雾港访客", "age": 25, "occupationId": "occ-2"},
    }, method="POST", status=201)
    base = "/coc7/scenarios/" + table
    enrolled = api(player, base + "/join", {"characterId": card["id"]}, method="POST")
    assert not enrolled.get("hasScenario")
    api(player, f"/tables/{table}/scenario", status=403)
    api(host, base + "/reviews/" + player_id, {
        "characterId": card["id"], "cardVersion": card["version"], "decision": "approved",
    }, method="POST")
    assert api(host, base + "/start", method="POST")["status"] == "active"


def read_room(page, table, edition, index, *, keeper=False):
    page.bring_to_front()
    page.goto(ORIGIN + "/coc/rooms/" + table)
    panel = page.locator(PANEL)
    toggle = panel.locator(":scope > summary")
    summary = "本章见闻"
    if keeper:
        module = next(m for m in api(page, "/modules")["modules"] if m["id"] == "coc7")
        summary = "主持手册" if "coc7.studio-handbook-v1" in module["capabilities"] else "当前章节"
    expect(toggle).to_have_text(summary)
    toggle.click()
    current = edition["chapters"][index]
    if summary == "主持手册":
        book = panel.locator(".abyss-handbook")
        header = book.locator(":scope > header")
        expect(header.locator("small")).to_have_text(SOURCE)
        expect(header.locator("strong")).to_have_text(f"r{edition['revision']} · 当前章节：{current['title']}")
        expect(book.locator(".abyss-handbook-page > p")).to_have_text(PUBLIC[index])
        expect(book.locator(".abyss-handbook-private > p")).to_have_text(NOTES[index])
        expect(book.get_by_label("章节目录", exact=True)).to_have_value(current["id"])
        expect(button(book, "切换到此章")).to_have_count(0)
        expect(button(book, "确认切章")).to_have_count(0)
    else:
        expect(panel.locator("h3")).to_have_text(current["title"])
        expect(panel.locator("button, select, form")).to_have_count(0)
        if keeper:
            expect(panel).to_contain_text(f"{SOURCE} · r{edition['revision']}")
            expect(panel).to_contain_text(NOTES[index])
    expect(panel).to_contain_text(PUBLIC[index])
    expect(panel).not_to_contain_text(PUBLIC[1 - index])
    if not keeper:
        expect(panel).not_to_contain_text(re.compile("|".join([*NOTES, SOURCE, "主持笔记", "主持大纲"])))
        result = api(page, f"/tables/{table}/scenario")
        assert set(result) == {"version", "chapter"} and result["chapter"]["text"] == PUBLIC[index]
    widths(page, panel)
    toggle.click()
    expect(panel.locator("h3, .abyss-handbook")).to_have_count(0)


def chapter_polling(page, table, other, login):
    page.bring_to_front()
    page.clock.install()
    page.goto(ORIGIN + "/coc/rooms/" + table)
    panel = page.locator(PANEL)
    toggle = panel.locator("summary")
    alert = panel.get_by_role("alert")
    expect(toggle).to_have_text("本章见闻")
    page.clock.pause_at(page.evaluate("new Date(Date.now() + 1000).toISOString()"))
    toggle.click()
    expect(panel.locator("h3")).to_have_text("灯塔来信")
    expect(panel).to_contain_text(PUBLIC[1])

    # Start counting after the first real read. Successful reads always go to the real server.
    url = f"{API}/tables/{table}/scenario"
    other_url = f"{API}/tables/{other}/scenario"
    document = page.evaluate_handle("document")
    reads = []
    page.on("request", lambda req: reads.append(req.url) if req.url in (url, other_url) else None)

    def advance(target, ms, notice=None):
        if notice:
            page.route(target, lambda route: route.fulfill(
                status=429, headers={"Retry-After": "60"},
                json={"error": {"code": "TEST_RATE_LIMIT", "message": notice}},
            ), times=1)
        with page.expect_response(lambda r: r.url == target) as res:
            page.clock.fast_forward(ms)
        assert res.value.status == (429 if notice else 200), (ms, res.value.status)
        if notice:
            expect(alert).to_be_visible()
            expect(alert).to_contain_text(notice)
            expect(button(alert, "重新读取")).to_be_disabled()
            expect(panel.locator("h3")).to_have_count(0)

    def quiet(ms, count):
        page.clock.fast_forward(ms)
        # Drain network events from this timer turn without sleeping or hiding the tab.
        assert page.evaluate("async url => (await fetch(url, {cache:'no-store'})).ok", API + "/protocol")
        assert page.evaluate("original => original === document && !document.hidden", document)
        assert len(reads) == count, (ms, count, reads)

    notices = ["读章请求较多，请等待 60 秒。", "本章仍在限流，请再等 60 秒。"]
    quiet(9_999, 0)
    for count, notice in enumerate(notices, 1):
        advance(url, 1, notice)
        for ms in (10_000, 49_999):
            quiet(ms, count)
            expect(alert).to_be_visible()
            expect(alert).to_contain_text(notice)
    advance(url, 1)
    expect(alert).to_have_count(0)
    expect(panel.locator("h3")).to_have_text("灯塔来信")
    expect(panel).to_contain_text(PUBLIC[1])
    assert len(reads) == 3
    print("PASS visible player: two 429 explanations, no read at 10s or 59.999s, recovered at 60s")

    # Recovery restores the ordinary cadence. Closing must cancel the new retry, not just hide it.
    advance(url, 10_000, notices[0])
    toggle.click()
    expect(panel.locator('[role="alert"], h3')).to_have_count(0)
    quiet(60_001, 4)
    toggle.click()
    expect(panel.locator("h3")).to_have_text("灯塔来信")

    def enter_other():
        # Use in-app links: a document reload would cancel the old reader for us.
        page.locator('.abyss-sidebar nav a[href="/coc/scenarios"]').click()
        page.locator(f'a[href="/coc/scenarios/{other}"]').click()
        page.locator(f'.abyss-scenario-header a[href="/coc/rooms/{other}"]').click()
        expect(page.locator(".abyss-field-header h1")).to_have_text("乙桌")
        page.clock.pause_at(page.evaluate("new Date(Date.now() + 1000).toISOString()"))

    # Hold A's next read across the SPA transition. Chromium must abort it, even if it could finish.
    pending = []
    page.route(url, lambda route: pending.append(route), times=1)
    with page.expect_request(url) as old:
        page.clock.fast_forward(10_000)
    count = len(reads)
    with page.expect_event("requestfailed", predicate=lambda req: req == old.value) as cancelled:
        page.clock.resume()
        enter_other()
        pending[0].continue_()
    assert cancelled.value.failure == "net::ERR_ABORTED", cancelled.value.failure
    expect(toggle).to_have_text("本章见闻")
    expect(panel.locator('[role="alert"], h3')).to_have_count(0)
    quiet(60_001, count)
    toggle.click()
    expect(panel.locator("h3")).to_have_text("码头")
    expect(panel).to_contain_text(PUBLIC[0])
    expect(panel).not_to_contain_text(PUBLIC[1])
    assert reads[count:] and set(reads[count:]) == {other_url}
    print("PASS collapse cancels retry; switching rooms aborts the pending read and shows B only")

    # Expire the session while the player has a retry pending, then sign in on the very same tab.
    advance(other_url, 10_000, notices[1])
    count = len(reads)
    page.route(API + "/auth/me", lambda route: route.fulfill(
        status=401, json={"error": {"code": "UNAUTHORIZED", "message": "登录已失效"}},
    ), times=1)
    with page.expect_response(API + "/auth/me", timeout=5000) as expired:
        page.evaluate("window.dispatchEvent(new Event('focus'))")
    assert expired.value.status == 401
    page.clock.resume()
    expect(page).to_have_url(ORIGIN + "/login")
    page.get_by_role("link", name="平台 GM 登录").click()
    expect(panel).to_have_count(0)
    button(page, "不允许").click()
    page.locator('input[name="email"]').fill(login["email"])
    page.locator('input[name="password"]').fill(login["password"])
    button(page, "进入管理系统").click()
    page.locator('.module-card-footer a[href="/coc"]').click()
    enter_other()
    expect(page.get_by_text("您当前以平台 GM 旁观者身份查看本次调查", exact=False)).to_be_visible()
    quiet(60_001, count)
    expect(panel).to_have_count(0)
    expect(page.locator("body")).not_to_contain_text(re.compile("|".join([*notices, *PUBLIC, *NOTES])))
    print("PASS account switch cancels retry; no previous chapter or alert for observing GM")


def run(browser, login):
    errors, links, launches, writes = [], [], [], []
    gm, _ = account(browser, errors, login=login)
    host, keeper_id = account(browser, errors, "普通守密人")
    player, player_id = account(browser, errors, "调查员玩家")
    # One spare grant leaves the form available to test an already consumed handoff.
    for _ in range(4):
        api(gm, "/grants", {"userId": keeper_id, "module": "coc7"}, method="POST", status=201)

    def observe(request):
        if request.is_navigation_request() and "handoff=" in request.url:
            links.append(request.url)
        if request.method == "POST" and request.url == CREATE:
            launches.append(request.post_data_json)
        if request.method != "GET" and (request.url == API + "/tables" or request.url.endswith("/scenario")):
            writes.append((request.method, request.url))

    for page in (host, player, gm):
        page.on("request", observe)
    manuscript(host)
    first = publish(host)
    assert first["revision"] == 1
    a = launch(host, first, "甲桌", links, launches, retry=True)
    start(host, player, player_id, a)
    read_room(host, a, first, 0, keeper=True)
    read_room(player, a, first, 0)
    gm.bring_to_front()
    gm.goto(ORIGIN + "/coc/rooms/" + a)
    expect(gm.get_by_text("您当前以平台 GM 旁观者身份查看本次调查", exact=False)).to_be_visible()
    expect(gm.locator(PANEL)).to_have_count(0)
    api(gm, f"/tables/{a}/scenario", status=403)
    print("PASS 375/320px: current KP, enrolled player and observing GM are distinct")

    # An independent client advances A. No F1 browser should write progress.
    api(host, f"/tables/{a}/scenario", {
        "version": 0, "chapterId": first["chapters"][1]["id"],
    }, method="PATCH")
    host.bring_to_front()
    host.goto(STUDIO)
    title = host.get_by_label("章节标题", exact=True)
    expect(title).to_have_value("牢房醒来")
    title.fill("码头")
    button(host, "保存草稿").click()
    expect(host.locator("header .status")).to_contain_text("上次保存")
    second = publish(host, first["draftId"])
    assert second["draftId"] == first["draftId"] and second["revision"] == 2
    assert second["id"] != first["id"]
    b = launch(host, second, "乙桌", links, launches, previous=first)
    host.goto(STUDIO)
    expect(title).to_have_value("码头")
    panel = release_panel(host, first["draftId"])
    panel.locator(".release-history summary").click()
    rows = panel.locator(".release-row")
    expect(rows).to_have_count(2)
    widths(host, panel)
    button(rows.filter(has_text="牢房醒来"), "用此版发起调查").click()
    c = launch(host, first, "丙桌", links, launches)
    assert len({a, b, c}) == len(set(links)) == len(links) == 3
    for table, edition, chapter, version in [
        (a, first, "灯塔来信", 1), (b, second, "码头", 0), (c, first, "牢房醒来", 0),
    ]:
        progress = api(host, f"/tables/{table}/scenario")
        assert progress["release"]["id"] == edition["id"]
        assert (progress["chapter"]["title"], progress["version"]) == (chapter, version)
        print(f"PASS r{edition['revision']} {chapter} progress={version}")
    read_room(host, a, first, 1, keeper=True)
    read_room(player, a, first, 1)

    host.goto(links[-1])
    dialog = host.locator(".abyss-modal")
    expect(dialog).to_contain_text("工作室选版已失效")
    field = dialog.get_by_placeholder("例如：雨夜来信")
    field.fill("保留未提交的招募")
    submit = button(dialog, "发布调查启事")
    expect(submit).to_be_disabled()
    widths(host, dialog)
    button(dialog, "改开普通桌").click()
    expect(field).to_have_value("保留未提交的招募")
    expect(submit).to_be_enabled()
    grants = api(gm, "/grants")
    assert len(grants) == 4 and {g["usedTableId"] for g in grants} == {a, b, c, None}
    assert len(launches) == 4 and len({body["operationId"] for body in launches}) == 3
    start(host, player, player_id, b)
    chapter_polling(player, a, b, login)
    assert not errors and not writes, (errors, writes)
    print("PASS consumed handoff did not downgrade; exactly three grants used; no Web chapter writes")


if __name__ == "__main__":
    if not __debug__ or sys.argv[1:] != [ORIGIN] or sys.stdin.isatty():
        raise SystemExit("Run node --import tsx scripts/verify-coc7-studio.mjs with assertions enabled")
    credentials = json.load(sys.stdin)
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(headless=True)
        try:
            run(chromium, credentials)
        finally:
            chromium.close()
