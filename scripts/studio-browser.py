"""STU-03–06: verify project exchange, maps, shelf, checks and releases through the UI and HTTP."""
import json
import os
import re
import sys
from copy import deepcopy
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright


def button(page, text):
    return page.get_by_role("button", name=text, exact=True)


def project_file(name, doc):
    return {"name": name, "mimeType": "application/json",
            "buffer": json.dumps(doc, ensure_ascii=False).encode()}


def export_project(page):
    button(page, "本地工程").click()
    with page.expect_download() as download:
        button(page, "导出完整工程（含资源和主持笔记）").click()
    button(page.get_by_role("dialog"), "关闭").click()
    return json.loads(download.value.path().read_text(encoding="utf-8"))


def import_copy(browser, url, doc):
    # No session, existing local project or connection to the author's IndexedDB.
    recipient = browser.new_page(locale="zh-CN", viewport={"width": 1366, "height": 980})
    try:
        recipient.goto(url)
        button(recipient, "本地工程").click()
        recipient.context.set_offline(True)
        recipient.once("dialog", lambda dialog: dialog.accept())
        recipient.locator('.project-files input[type="file"]').set_input_files(
            project_file("transfer.agency-studio.json", doc))
        expect(recipient.get_by_role("dialog")).to_have_count(0)
        button(recipient, "剧本信息与规则").click()
        expect(recipient.get_by_label("作者", exact=True)).to_have_value(doc["info"]["author"])
        expect(recipient.get_by_label("主规则").last).to_be_checked()
        if os.environ.get("STUDIO_SCREENSHOT") == "1":
            recipient.screenshot(path=".runtime/stu04.png")
        button(recipient, "取消").click()
        copy = export_project(recipient)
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
        doc = export_project(page)
        assert doc["formatVersion"] == 2 and doc["info"]["author"] == "离线作者"
        assert doc["rules"] == [{"module": "future-game", "edition": "2014"},
                                {"module": "future-game", "edition": "2024", "primary": True}]
        import_copy(page.context.browser, page.url, doc)
    finally:
        page.context.set_offline(False)
    page.reload()
    page.set_viewport_size({"width": 320, "height": 640})
    panel = open_rules()
    expect(panel.get_by_label("主规则").last).to_be_checked()
    expect(panel.get_by_label("作者")).to_have_value("离线作者")
    assert panel.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    button(panel, "移除规则标记 2").click()
    expect(panel.get_by_label("主规则")).to_be_checked()
    button(panel, "取消").click()
    page.set_viewport_size({"width": 1366, "height": 860})
    panel = open_rules()
    expect(panel.locator("fieldset")).to_have_count(2)
    button(panel, "取消").click()
    print("PASS offline editing, duplicate check, v2 export, reload and mobile cancellation")


def map_item(project):
    assert project["formatVersion"] == 3
    (item,) = [r for r in project["library"] if r["name"] == "灯塔守卫"]
    assert item["mapUse"] == "setup" and item["id"] in project["chapters"][0]["resources"]
    return item


def open_resource(page):
    page.locator(".assets [data-resource]").filter(has_text="灯塔守卫").first.click()
    expect(page.get_by_label("源稿用途", exact=True)).to_have_value("setup")


def standalone_draft(page, origin, key):
    # Use a readable draft: malformed data would activate the editor's overwrite protection.
    page.goto(origin + "/tactical-map.html")
    button(page, "棋子").first.click()
    button(page, "添加").first.click()
    pawn = page.get_by_label("棋子名", exact=True)
    pawn.fill("独立地图守卫")
    pawn.press("Enter")
    page.wait_for_function("key => localStorage.getItem(key)?.includes('独立地图守卫')", arg=key)
    return page.evaluate("key => localStorage.getItem(key)", key)


def new_event_column(workspace):
    button(workspace, "事件").click()
    button(workspace, "新建事件").click()
    button(workspace.get_by_role("dialog"), "手动触发").click()
    workspace.locator(".ev-map-row").last.click()
    workspace.get_by_label("触发方式", exact=True).select_option("enter_zone")
    workspace.locator("summary").filter(has_text="触发器与坐标").click()
    column = workspace.get_by_label("X · 列", exact=True)
    expect(column).to_have_value("0")
    return column


def edit_map(page):
    workspace = page.locator(".studio-map-workspace")
    pawn = workspace.get_by_label("棋子名", exact=True)
    button(page, "准备地图离线编辑").click()
    expect(page.locator(".studio-map-readiness")).to_contain_text("地图离线编辑已就绪", timeout=45000)
    page.context.set_offline(True)
    try:
        button(page, "关联资源").first.click()
        button(page, "新建本地资源").click()
        page.get_by_label("资源名称", exact=True).fill("灯塔守卫")
        use = page.get_by_label("源稿用途", exact=True)
        expect(use).to_have_value("reference")
        use.select_option("setup")
        button(page, "新建地图").click()
        button(workspace, "棋子").first.click()
        button(workspace, "添加").first.click()
        pawn.fill("灯塔守卫甲")
        expect(pawn).to_be_focused()
        pawn.press("Control+s")
        expect(workspace).to_have_count(0)

        # Reopen from local storage without reloading the app while offline.
        button(page, "本地工程").click()
        button(page, "新建剧本").click()
        page.locator('.project-name input[name="title"]').fill("临时切换")
        button(page, "创建并编辑").click()
        expect(page.get_by_label("章节标题", exact=True)).to_have_value("第一幕")
        button(page, "本地工程").click()
        page.locator(".project-list button").filter(has_text="雾港来信").click()
        open_resource(page)
        button(page, "编辑地图").click()
        button(workspace, "棋子").first.click()
        workspace.locator(".tm-person").first.click()
        expect(pawn).to_have_value("灯塔守卫甲")
        with page.expect_download() as download:
            button(workspace, "导出地图").click()
        source = json.loads(download.value.path().read_text(encoding="utf-8"))
        assert source["scenes"][0]["scene"]["pawns"][0]["name"] == "灯塔守卫甲"

        # Event-grid coordinates are also committed on blur, not on every keystroke.
        column = new_event_column(workspace)
        column.fill("999")
        column.press("Control+s")
        expect(workspace.locator(".tm-chapter-bar [role=alert]")).to_contain_text("输入无效")
        expect(column).to_be_focused()
        expect(column).to_have_value("999")
        column.fill("3")
        expect(column).to_be_focused()
        column.press("Control+s")
        expect(workspace).to_have_count(0)
    finally:
        page.context.set_offline(False)
    page.reload()
    source = map_item(export_project(page))["mapSource"]
    assert source["scenes"][0]["scene"]["pawns"][0]["name"] == "灯塔守卫甲"
    assert source["book"]["events"][0]["triggers"][0]["x"] == 3
    open_resource(page)
    button(page, "编辑地图").click()
    column = new_event_column(workspace)
    column.fill("3")
    page.once("dialog", lambda dialog: dialog.dismiss())
    with page.expect_event("dialog") as conflict:
        column.press("Control+s")
    assert "已有事件格" in conflict.value.message
    expect(column).to_have_value("0")
    button(workspace, "棋子").first.click()
    workspace.locator(".tm-person").first.click()
    pawn.fill("灯塔守卫乙")
    expect(pawn).to_be_focused()
    button(workspace, "保存并返回牢房醒来").click()
    expect(workspace).to_have_count(0)
    page.reload()
    doc = export_project(page)
    source = map_item(doc)["mapSource"]
    assert source["scenes"][0]["scene"]["pawns"][0]["name"] == "灯塔守卫乙"
    assert [event["triggers"][0]["x"] for event in source["book"]["events"]] == [3, 0]
    print("PASS focused Ctrl+S, offline reopen, export, invalid and conflicting cells, button save and reload")
    return doc


def replace_map(page, doc):
    original = map_item(doc)
    replacement = deepcopy(original["mapSource"])
    replacement["scenes"][0]["scene"]["name"] = "新导入场景"
    png = page.evaluate("""() => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 16;
        canvas.getContext('2d').fillRect(0, 0, 16, 16);
        return canvas.toDataURL('image/png');
    }""")
    replacement["sheets"] = [{"name": "灯塔图集", "size": 16, "rows": 1, "columns": 1, "url": png}]
    workspace = page.locator(".studio-map-workspace")
    for accept in (False, True):
        open_resource(page)
        with page.expect_file_chooser() as chooser:
            button(page, "导入并替换源稿").click()
        chooser.value.set_files(project_file("replacement.agency-map.json", replacement))
        prompts = []

        def answer(dialog):
            prompts.append(dialog.message)
            if accept:
                dialog.accept()
            else:
                dialog.dismiss()

        page.once("dialog", answer)
        button(workspace, "保存并返回牢房醒来").click()
        if not accept:
            expect(workspace.get_by_role("alert")).to_contain_text("已取消保存")
            page.once("dialog", lambda dialog: dialog.accept())
            button(workspace.locator(".tm-chapter-bar"), "取消").click()
            button(page.locator(".resource-editor"), "取消").click()
        expect(workspace).to_have_count(0)
        (prompt,) = prompts
        assert all(s in prompt for s in ("灯塔守卫", "随稿生成实桌模板", "牢房醒来")), prompt
        page.reload()
        saved = export_project(page)
        if not accept:
            assert saved == doc, "Cancelling map replacement changed the original project"
    updated = map_item(saved)
    assert updated["id"] == original["id"] and updated["mapSource"]["sheets"] == replacement["sheets"]
    assert updated["mapSource"]["scenes"][0]["scene"]["name"] == "新导入场景"
    print("PASS cancel preserved the project; confirmed replacement kept setup use and chapter link")
    return saved


def shelf_roundtrip(page, origin, doc):
    broken = deepcopy(doc)
    sheet = map_item(broken)["mapSource"]["sheets"][0]
    prefix, encoded = sheet["url"].split(",", 1)
    # Keep the signature and valid 16×16 dimensions, but only 24 bytes (32 Base64 characters).
    sheet["url"] = prefix + "," + encoded[:32]
    page.goto(origin + "/workspace/profile")
    shelf = page.locator(".book-shelf.mine")
    button(shelf, "上传剧本").click()
    requests = []

    def observe(request):
        if request.url.split("?", 1)[0].endswith("/api/v1/bookshelf"):
            requests.append(request.method)

    page.on("request", observe)
    project = shelf.locator("input[name=project]")
    project.set_input_files(project_file("broken.agency-studio.json", broken))
    button(shelf, "加入书架").click()
    expect(shelf.get_by_role("alert")).to_contain_text(re.compile("灯塔守卫.*PNG 解码失败"))
    assert not requests, requests
    expect(shelf.locator("progress")).to_have_attribute("value", "0")
    print("PASS truncated PNG rejected by resource name before any shelf request")

    valid = project_file("complete.agency-studio.json", doc)
    project.set_input_files(valid)
    button(shelf, "加入书架").click()
    expect(shelf.get_by_role("status")).to_contain_text("已加入个人书架")
    button(shelf, "管理").click()
    assert requests.count("POST") == 1, requests
    with page.expect_download() as download:
        button(shelf, "下载工程").click()
    assert download.value.path().read_bytes() == valid["buffer"]
    button(shelf, "管理").click()
    button(shelf, "下载并导入工作室").click()
    page.wait_for_url(origin + "/studio-lab.html")
    restored = export_project(page)
    assert restored["id"] != doc["id"] and restored == {**doc, "id": restored["id"]}
    print("PASS valid v3 shelf upload, byte-exact download and Studio import with embedded PNG")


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

    author = register("地图作者")
    try:
        standalone = "agencyos:tactical-map:local:v1"
        before = standalone_draft(author, origin, standalone)
        author.goto(origin + "/studio-lab.html")
        doc = edit_map(author)
        updated = replace_map(author, doc)
        shelf_roundtrip(author, origin, updated)
        assert author.evaluate("key => localStorage.getItem(key)", standalone) == before
        assert len(uploads) == 4 and len(checks) == 1 and not errors, errors
        print("PASS standalone map draft untouched and no additional private release requests")
    finally:
        author.context.close()


if __name__ == "__main__":
    if not __debug__ or sys.argv[1:] != ["http://127.0.0.1:5309"]:
        raise SystemExit("Run node scripts/verify-studio.mjs with Python assertions enabled")
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(headless=True)
        try:
            run(chrome, sys.argv[1])
        finally:
            chrome.close()
