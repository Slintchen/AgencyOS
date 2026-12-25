"""STU-03/04/05: verify project exchange, opt-in checks and table releases through the UI and HTTP."""
import json
import os
import re
import sys
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright


def button(page, text):
    return page.get_by_role("button", name=text, exact=True)


def import_copy(browser, url, doc):
    # No session, existing local project or connection to the author's IndexedDB.
    recipient = browser.new_page(locale="zh-CN", viewport={"width": 1366, "height": 980})
    try:
        recipient.goto(url)
        button(recipient, "本地工程").click()
        recipient.context.set_offline(True)
        recipient.once("dialog", lambda dialog: dialog.accept())
        recipient.locator('.project-files input[type="file"]').set_input_files({
            "name": "transfer.agency-studio.json", "mimeType": "application/json",
            "buffer": json.dumps(doc, ensure_ascii=False).encode(),
        })
        expect(recipient.get_by_role("dialog")).to_have_count(0)
        button(recipient, "剧本信息与规则").click()
        expect(recipient.get_by_label("作者", exact=True)).to_have_value(doc["info"]["author"])
        expect(recipient.get_by_label("主规则").last).to_be_checked()
        if os.environ.get("STUDIO_SCREENSHOT") == "1":
            recipient.screenshot(path=".runtime/stu04.png")
        button(recipient, "取消").click()
        button(recipient, "本地工程").click()
        with recipient.expect_download() as download:
            button(recipient, "导出完整工程（含资源和主持笔记）").click()
        copy = json.loads(download.value.path().read_text(encoding="utf-8"))
        assert copy["id"] != doc["id"] and copy == {**doc, "id": copy["id"]}
        print("PASS fresh signed-out browser: offline import and re-export preserved all project fields")
    finally:
        recipient.context.close()


def edit_rules(page):
    def open_rules():
        button(page, "本地工程").click()
        button(page.get_by_role("dialog"), "剧本信息与规则").click()
        return page.get_by_role("dialog", name="剧本信息与规则")

    page.context.set_offline(True)
    try:
        panel = open_rules()
        expect(panel.locator("fieldset")).to_have_count(0)
        panel.get_by_label("作者").fill("离线作者")
        panel.get_by_label("作品版本").fill("1.2")
        panel.get_by_label("简介").fill("仅随完整工程交换")
        for i in range(2):
            button(panel, "添加规则").click()
            panel.get_by_label("模块代码").nth(i).fill("future-game")
            panel.get_by_label("版次").nth(i).fill("2014")
        button(panel, "应用到草稿").click()
        expect(panel.get_by_role("alert")).to_contain_text("重复")
        panel.get_by_label("版次").last.fill("2024")
        panel.get_by_label("主规则").last.check()
        button(panel, "应用到草稿").click()
        button(page, "保存草稿").click()
        expect(page.locator("header .status")).to_have_text(re.compile("^上次保存"))
        button(page, "本地工程").click()
        with page.expect_download() as download:
            button(page, "导出完整工程（含资源和主持笔记）").click()
        doc = json.loads(download.value.path().read_text(encoding="utf-8"))
        assert doc["formatVersion"] == 2 and doc["info"]["author"] == "离线作者"
        assert doc["rules"] == [{"module": "future-game", "edition": "2014"},
                                {"module": "future-game", "edition": "2024", "primary": True}]
        import_copy(page.context.browser, page.url, doc)
        button(page.get_by_role("dialog"), "关闭").click()
    finally:
        page.context.set_offline(False)
    page.reload()
    page.set_viewport_size({"width": 320, "height": 640})
    panel = open_rules()
    expect(panel.get_by_label("主规则").last).to_be_checked()
    expect(panel.get_by_label("作者")).to_have_value("离线作者")
    assert panel.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    button(panel, "删除规则 2").click()
    expect(panel.get_by_label("主规则")).to_be_checked()
    button(panel, "取消").click()
    page.set_viewport_size({"width": 1366, "height": 860})
    panel = open_rules()
    expect(panel.locator("fieldset")).to_have_count(2)
    button(panel, "取消").click()
    print("PASS offline editing, duplicate check, v2 export, reload and mobile cancellation")


def run(browser, origin):
    errors, uploads, launches, links, checks = [], [], [], [], []

    def observe(request):
        if request.is_navigation_request() and "handoff=" in request.url:
            links.append(request.url)
        if request.method not in ("POST", "PUT"):
            return
        if "/api/v1/scenario-studio" in request.url:
            if request.url.endswith("/scenario-studio/check"):
                checks.append(request.post_data_json)
            else:
                uploads.append(request.method)
            if {"formatVersion", "info", "rules"}.intersection(request.post_data_json):
                errors.append("Local metadata in private release request")
        if request.url.endswith("/api/v1/tables"):
            launches.append(request.post_data_json.get("scenarioReleaseId"))

    def register(name):
        page = browser.new_page(locale="zh-CN", viewport={"width": 1366, "height": 860})
        page.set_default_timeout(12000)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", observe)
        page.goto(origin + "/register")
        page.locator("input[name=displayName]").fill(name)
        page.locator("input[name=email]").fill(uuid4().hex + "@studio.test")
        page.locator("input[name=password]").fill(uuid4().hex)
        button(page, "创建账号").click()
        page.wait_for_url(lambda url: "/register" not in url)
        return page

    host, player = register("剧本作者"), register("玩家")
    picker = host.locator("#new-table-edition")
    submit = host.locator(".platform-modal form button[type=submit]")

    def studio():
        host.goto(origin + "/studio-lab.html")
        return host.get_by_label("章节标题", exact=True)

    def panel():
        button(host, "发布私有快照").click()
        host.get_by_label("规则模块").select_option("dice-chat")
        expect(host.locator(".release-rule-hint")).to_contain_text("仍可发布")
        target = host.get_by_label("发布到")
        expect(target).to_be_enabled()
        expect(target).to_have_value("")
        return target

    def publish(label):
        with host.expect_response(lambda r: r.request.method == "POST" and r.url.endswith("/releases")) as res:
            button(host, label).click()
        assert res.value.ok
        data = res.value.json()["data"]
        expect(host.locator(".release-id")).to_have_text(data["id"])
        return data["draftId"], data["id"]

    def launch(title, release, previous):
        expect(picker).to_have_value(release)
        assert launches == previous and release not in links[-1]
        host.locator("#new-table-title").fill(title)
        submit.click()
        host.wait_for_url("**/workspace/tables/*")
        assert launches == previous + [release]
        return host.url

    def chapter(page, title, progress, edition=None):
        section = page.locator("details.table-chapter")
        with page.expect_response("**/scenario") as res:
            section.locator("summary").click()
        data = res.value.json()["data"]
        expect(section.locator("summary")).to_contain_text(title)
        assert (data["chapter"]["title"], data["version"]) == (title, progress)
        if edition:
            release, revision, name = edition
            expect(section).to_contain_text(f"本桌固定版本：{name} · r{revision}")
            assert data["release"]["id"] == release
        else:
            assert "release" not in data
            expect(section).not_to_contain_text(re.compile("本桌固定版本|主持笔记|右耳失聪"))
            expect(section).to_contain_text("生锈的铜钥匙")

    expect(studio()).to_have_value("牢房醒来")
    edit_rules(host)
    button(host, "保存草稿").click()
    expect(host.locator("header .status")).to_contain_text("上次保存")
    panel()
    assert not uploads and not checks
    draft, first = publish("确认上传并发布")
    old = (first, 1, "雾港来信")
    button(host, "前往开桌表单").click()
    a = launch("甲桌", first, [])
    player.goto(a)
    button(player, "加入本桌").click()
    player.locator('button[title="拉出沙盘"]').wait_for()
    expect(player.locator(".table-chapter")).to_have_count(0)
    host.reload()
    button(host, "开始本桌").click()
    expect(button(host, "开始本桌")).not_to_be_visible()
    chapter(host, "牢房醒来", 0, old)
    host.get_by_label("目标章节").select_option(label="3 · 灯塔来信")
    button(host, "切换章节").click()
    expect(host.locator(".table-chapter summary")).to_contain_text("灯塔来信")
    player.reload()
    chapter(player, "灯塔来信", 1)

    studio().fill("码头")
    host.locator(".directory .book").click()
    host.locator('input[aria-label="剧本名称"]').fill("雾港新篇")
    button(host, "完成").click()
    button(host, "保存草稿").click()
    expect(host.locator("header .status")).to_have_text(re.compile("^上次保存"))
    panel().select_option(draft)
    expect(button(host, "确认更新并发布")).to_be_disabled()
    assert uploads == ["POST", "POST"] and not checks
    host.set_viewport_size({"width": 320, "height": 640})
    with host.expect_response("**/scenario-studio/check") as response:
        button(host, "仅上传检查").click()
    assert response.value.ok and response.value.json()["data"] == {"module": "dice-chat", "valid": True}
    dialog = host.get_by_role("dialog", name="发布私有快照")
    expect(dialog).to_contain_text("服务器检查通过。未保存草稿、未发布。")
    assert dialog.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    if os.environ.get("STUDIO_SCREENSHOT") == "1":
        host.screenshot(path=".runtime/stu05-check-320.png")
    assert len(checks) == 1 and checks[0]["chapters"][0]["title"] == "码头"
    assert not {"id", "revision", "draftId"}.intersection(checks[0])
    expect(host.get_by_label("发布到")).to_have_value(draft)
    expect(host.get_by_label("我已核对目标，确认整稿替换")).not_to_be_checked()
    expect(button(host, "确认更新并发布")).to_be_disabled()
    assert uploads == ["POST", "POST"] and launches == [first]
    host.set_viewport_size({"width": 1366, "height": 860})
    print("PASS mobile check: no implicit upload, save, replacement consent, publication or launch")
    host.get_by_label("我已核对目标，确认整稿替换").check()
    updated, second = publish("确认更新并发布")
    assert updated == draft and second != first
    button(host, "前往开桌表单").click()
    expect(picker).to_have_value(second)
    picker.select_option(first)
    expect(host.locator("#new-table-release-help")).to_contain_text("雾港来信 · r1 · 首章：牢房醒来")
    picker.select_option(second)
    expect(host.locator("#new-table-release-help")).to_contain_text("雾港新篇 · r2 · 首章：码头")
    b = launch("乙桌", second, [first])

    expect(studio()).to_have_value("码头")
    panel().select_option(draft)
    host.locator(".release-history summary").click()
    rows = host.locator(".release-row")
    expect(rows).to_have_count(2)
    button(rows.filter(has_text="牢房醒来"), "用此版开桌").click()
    c = launch("丙桌", first, [first, second])
    assert len({a, b, c}) == 3 and uploads == ["POST", "POST", "PUT", "POST"]
    for room, title, progress, edition in [(a, "灯塔来信", 1, old), (b, "码头", 0, (second, 2, "雾港新篇")), (c, "牢房醒来", 0, old)]:
        host.goto(room)
        chapter(host, title, progress, edition)
        print(f"PASS r{edition[1]} {title} progress={progress}")

    assert len(links) == 3
    host.goto(links[-1])
    host.locator("#new-table-title").fill("不应自动开桌")
    expect(host.locator(".release-picker")).to_contain_text("工作室选版已失效")
    expect(submit).to_be_disabled()
    button(host, "改开普通桌").click()
    expect(submit).to_be_enabled()
    assert len(launches) == 3 and len(checks) == 1 and not errors, errors
    print("PASS author confirmation, player view, history, explicit launch and single-use handoff")


if __name__ == "__main__":
    if not __debug__ or sys.argv[1:] != ["http://127.0.0.1:5309"]:
        raise SystemExit("Run node scripts/verify-studio.mjs with Python assertions enabled")
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(headless=True)
        try:
            run(chrome, sys.argv[1])
        finally:
            chrome.close()
