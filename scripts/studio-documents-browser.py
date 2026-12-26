"""STU-07: test the built, signed-out Studio in isolated Chromium profiles."""
import json
import re
import sys
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright


DESKTOP = {"width": 1366, "height": 860}
ORIGIN = "http://127.0.0.1:5317"
PRINT = "打印 / 另存 PDF"
PRIVATE = ["私稿", "暗线", "删节", "密录", "剧透", "秘藏", "sealed-rules", "分支去向", "主持笔记", "演出提示"]
INTERNAL = ["internal", "地图机关", "图集原件", "data:image", "iVBORw0KGgo", "agencyos.map.v1"]
LONG = "潮声起点" + "渡船划过青石桥，风吹动岸边芦苇，旧塔的灯又亮了。" * 180 + "潮声终点"
PLAIN = ('<img src="https://image.invalid/wave"> [航线](https://route.invalid/boat)\n'
         '![小船](https://boat.invalid/pic) https://text.invalid/port')

# Intercept only the print-dialog boundary, not document creation or rendering.
PRINT_HOOK = """() => {
    const append = Node.prototype.appendChild;
    Node.prototype.appendChild = function(node) {
        const result = append.call(this, node);
        if (node.matches?.('iframe[data-studio-print]')) {
            node.contentWindow.print = function() {
                const prefix = this.document.compatMode === 'CSS1Compat' ? '<!doctype html>' : '';
                window.printSnapshot = { html: prefix + this.document.documentElement.outerHTML,
                    title: this.document.title, parentTitle: window.document.title };
            };
        }
        return result;
    };
}"""


def button(parent, text):
    return parent.get_by_role("button", name=text, exact=True)


def compact(text):
    return "".join(text.split())


def verify(text, forbidden):
    value = compact(text)
    assert not any(token in value for token in forbidden), [t for t in forbidden if t in value]


def upload(page, project):
    button(page, "本地工程").click()
    page.once("dialog", lambda dialog: dialog.accept())
    page.locator('.project-files input[type="file"]').set_input_files({
        "name": "internal.agency-studio.json", "mimeType": "application/json",
        "buffer": json.dumps(project, ensure_ascii=False).encode(),
    })
    expect(page.get_by_role("dialog")).to_have_count(0)
    expect(page.get_by_label("章节标题", exact=True)).to_have_value(project["chapters"][0]["title"])


def backup(page):
    button(page, "本地工程").click()
    with page.expect_download() as download:
        button(page, "导出完整工程（含资源和主持笔记）").click()
    button(page.get_by_role("dialog"), "关闭").click()
    return json.loads(download.value.path().read_bytes())


def fixture(page, source):
    png = page.evaluate("""() => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 16;
        canvas.getContext('2d').fillRect(0, 0, 16, 16);
        return canvas.toDataURL('image/png');
    }""")
    chart = {"id": "internal-map", "name": "港口舆图", "kind": "地图", "detail": "灯塔在北岸",
             "image": png, "requires": ["internal-map-capability"]}
    if source:
        scene = {layer: [0] for layer in ("ground", "rugs", "objects", "props", "blocked")}
        scene.update(name="地图机关", width=1, height=1, pawns=[], secrets=[0])
        chart.update(mapUse="setup", mapSource={
            "format": "agencyos.map.v1", "active": "internal-scene", "images": {},
            "scenes": [{"id": "internal-scene", "scene": scene}],
            "sheets": [{"name": "图集原件", "size": 16, "columns": 1, "rows": 1, "url": png}],
        })
    else:
        setup = next(r["setup"] for r in backup(page)["library"] if "setup" in r)
        setup["events"][0]["secretNotes"] = "地图机关"
        chart["setup"] = setup
    return {
        "formatVersion": 3 if source else 2, "id": "internal-book", "title": "私稿雾港",
        "info": {"author": "密录作者", "description": "私稿简介", "version": "私稿版本"},
        "rules": [{"module": "sealed-rules", "primary": True}],
        "outline": "暗线大纲", "appendix": "暗线附录",
        "library": [chart,
                    {"id": "internal-shared", "kind": "人物", "name": "渡口使者", "detail": "蓝衣水手"},
                    {"id": "internal-locked", "kind": "线索", "name": "秘藏钥匙", "detail": "秘藏密道"},
                    {"id": "internal-unused", "kind": "线索", "name": "秘藏孤本", "detail": "秘藏暗号"}],
        "chapters": [
            {"id": "internal-first", "title": "江上来客", "resources": ["internal-shared"],
             "publicResources": ["internal-shared"],
             "blocks": [{"id": "internal-prose", "kind": "公开描述", "text": LONG}]},
            {"id": "internal-current", "title": "桥边相逢",
             "resources": ["internal-shared", "internal-map", "internal-locked"],
             "publicResources": ["internal-map"], "blocks": [
                 {"id": "internal-body", "kind": "公开描述", "text": "浓雾散尽\n\n" + PLAIN},
                 {"id": "internal-notes", "kind": "主持笔记", "text": "暗线伏击"},
                 {"id": "internal-talk", "kind": "人物对白", "text": "船将启航"},
                 {"id": "internal-stage", "kind": "演出提示", "text": "暗线锣响"},
                 {"id": "internal-choice", "kind": "分支选择", "text": "登上渡船", "target": "internal-end"},
             ]},
            {"id": "internal-end", "title": "剧透终章", "resources": [],
             "blocks": [{"id": "internal-end-text", "kind": "公开描述", "text": "删节结局"}]},
        ],
    }


def check_word(path, text, forbidden):
    # Inspect every ZIP part (including metadata and relationships), not just visible runs.
    with ZipFile(path) as doc:
        assert doc.testzip() is None
        verify(str(doc.comment), forbidden)
        for part in doc.namelist():
            verify(part, forbidden)
            assert part.endswith((".xml", ".rels")), part
            content = doc.read(part)
            root = ET.fromstring(content)
            verify(content.decode() + "".join(root.itertext()), forbidden)
            for element in root.iter():
                assert element.get("TargetMode") != "External", part
                assert element.tag.split("}")[-1] not in {
                    "hyperlink", "instrText", "fldSimple", "object", "drawing", "vanish", "altChunk",
                }, element.tag
        body = ET.fromstring(doc.read("word/document.xml"))
        assert compact("".join(body.itertext())) == compact(text), path


def print_document(page, panel, path, stem, text, forbidden):
    original = page.title()
    page.evaluate("window.printSnapshot = null")
    button(panel, PRINT).click()
    page.wait_for_function("window.printSnapshot !== null")
    captured = page.evaluate("window.printSnapshot")
    assert captured["title"] == captured["parentTitle"] == stem, captured["title"]
    expect(page).to_have_title(original)
    verify(captured["html"], forbidden)
    frame = page.locator("iframe[data-studio-print]")
    expect(frame).to_have_count(1)
    proof = page.context.new_page()
    try:
        proof.set_content(captured["html"])
        assert compact(proof.locator("body").inner_text()) == compact(text)
        expect(proof.locator("img, a, script, iframe, link, object, embed, svg, canvas")).to_have_count(0)
        proof.pdf(path=path, prefer_css_page_size=True, display_header_footer=False)
    finally:
        proof.close()
    frame.evaluate("el => el.contentWindow.dispatchEvent(new Event('afterprint'))")
    expect(frame).to_have_count(0)


def open_panel(page):
    button(page, "本地工程").click()
    button(page, "文档出版").click()
    panel = page.get_by_role("dialog", name="文档出版")
    expect(button(panel, "玩家讲义")).to_have_attribute("aria-pressed", "true")
    return panel


def run(browser, output, cases, source):
    requests, errors = [], []
    context = browser.new_context(locale="zh-CN", viewport=DESKTOP, service_workers="block")
    context.set_default_timeout(12000)
    context.on("weberror", lambda error: errors.append(str(error.error)))
    page = context.new_page()
    page.goto(ORIGIN + "/studio-lab.html")
    expect(page.get_by_label("章节标题", exact=True)).to_have_value("牢房醒来")
    page.evaluate("document.fonts.ready")
    page.evaluate(PRINT_HOOK)
    # A v3 import decodes its images in the map loader. In the v2 run go offline
    # directly after boot, before even opening Local project or loading a map.
    if source:
        upload(page, fixture(page, True))
    context.set_offline(True)
    context.on("request", lambda req: requests.append(req.url) if re.match(r"https?:", req.url) else None)
    page.on("websocket", lambda socket: requests.append(socket.url))
    if not source:
        upload(page, fixture(page, False))
    page.locator(".directory nav button").filter(has_text="桥边相逢").click()
    expect(page.get_by_label("章节标题", exact=True)).to_have_value("桥边相逢")
    before = backup(page)
    internal = INTERNAL + [before["id"]]
    if not source:
        page.set_viewport_size({"width": 1366, "height": 680})
    panel = open_panel(page)
    boxes = panel.get_by_role("checkbox")
    article = panel.locator("article.studio-print-document")

    def selected(*expected):
        expect(boxes).to_have_count(3)
        assert [i for i in range(3) if boxes.nth(i).is_checked()] == list(expected)

    def layout(width):
        page.set_viewport_size({"width": width, "height": 680})
        assert panel.evaluate("""el => [el, document.documentElement,
            ...el.querySelectorAll('button, article')].every(node =>
              node.scrollWidth <= node.clientWidth + 1)"""), width
        page.screenshot(path=output / f"preview-{width}.png")

    def publish(name, host=False, multi=False):
        audience = "host" if host else "player"
        expect(article).to_have_attribute("data-audience", audience)
        expect(article.locator("img, a, script, iframe, svg, audio, video, canvas")).to_have_count(0)
        text = article.inner_text()
        required = ["桥边相逢", "浓雾散尽", PLAIN, "船将启航", "登上渡船", "港口舆图", "灯塔在北岸"]
        forbidden = list(internal)
        if multi:
            required.extend(["江上来客", LONG, "渡口使者", "蓝衣水手"])
            assert text.index("江上来客") < text.index("桥边相逢")
            assert text.count("蓝衣水手") == 1
        else:
            forbidden.extend(["江上来客", "潮声起点", "渡口使者", "蓝衣水手"])
        if host:
            required.extend(["私稿雾港", "请勿分发给玩家", "密录作者", "暗线大纲", "暗线附录", "暗线伏击",
                             "暗线锣响", "分支去向", "剧透终章", "删节结局", "秘藏密道", "秘藏孤本", "本章未授权"])
            stem = "主持稿 - 私稿雾港"
        else:
            required.append("玩家讲义")
            forbidden.extend(PRIVATE)
            assert not re.search(r"第\s*\d+\s*章", text)
            if multi:
                assert text.index("蓝衣水手") < text.index("桥边相逢")
            stem = "玩家讲义"
        for token in required:
            assert compact(token) in compact(text), (name, token[:24])
        verify(article.evaluate("el => el.outerHTML"), forbidden)
        for operation, suffix in (("导出 Markdown", ".md"), ("导出 Word", ".docx")):
            with page.expect_download() as event:
                button(panel, operation).click()
            assert event.value.suggested_filename == stem + suffix, event.value.suggested_filename
            event.value.save_as(output / (name + suffix))
        verify((output / (name + ".md")).read_text(encoding="utf-8-sig"), forbidden)
        check_word(output / (name + ".docx"), text, forbidden)
        print_document(page, panel, output / (name + ".pdf"), stem, text, forbidden)
        cases[name] = {"text": text, "forbidden": forbidden, "long": multi}
        print(f"PASS {name}: preview, download names, DOCX parts, print frame and cleanup")

    selected(1)
    if source:
        publish("v3-map")
    else:
        # A click would auto-scroll a clipped button into view and hide the regression.
        for action in ("导出 Markdown", "导出 Word", PRINT):
            control = button(panel, action)
            expect(control).to_be_visible()
            expect(control).to_be_in_viewport(ratio=1)
            assert control.evaluate("el => el.checkVisibility({opacityProperty: true})"), action
        assert panel.evaluate("el => el.scrollTop === 0 && el.scrollLeft === 0")
        print("PASS 1366x680: all default handout actions fully visible before interaction")
        layout(1366)
        publish("default")
        button(panel, "全选章节").click()
        button(panel, "取消").click()
        selected(1)
        button(panel, "全选章节").click()
        button(panel, "确认全选").click()
        selected(0, 1, 2)
        expect(article).to_contain_text("删节结局")
        button(panel, "清空选择").click()
        selected()
        expect(article).to_have_count(0)
        for action in ("导出 Markdown", "导出 Word", PRINT):
            expect(button(panel, action)).to_be_disabled()
        button(panel, "仅当前章").click()
        selected(1)
        layout(375)
        button(panel, "主持稿").click()
        selected(1)
        expect(article).to_contain_text("剧透终章")
        expect(article).not_to_contain_text("删节结局")
        button(panel, "全选章节").click()
        selected(0, 1, 2)
        publish("host", host=True, multi=True)
        page.pdf(path=output / "top-level.pdf", display_header_footer=False)
        cases["top-level"] = {"forbidden": internal + PRIVATE + ["桥边相逢", "浓雾散尽"]}
        button(panel, "玩家讲义").click()
        selected(1)
        verify(article.inner_text(), PRIVATE + ["江上来客", "蓝衣水手"])
        boxes.nth(0).check()
        selected(0, 1)
        layout(320)
        publish("multi", multi=True)
        button(panel, "主持稿").click()
        page.keyboard.press("Escape")
        expect(panel).to_have_count(0)
        panel = open_panel(page)
        selected(1)
        verify(article.inner_text(), PRIVATE + ["江上来客", "蓝衣水手"])
    button(panel, "关闭").click()
    page.set_viewport_size(DESKTOP)
    assert backup(page) == before, "Publication or cancellation modified the manuscript"
    if not source:
        old = {key: before[key] for key in ("id", "title", "outline", "chapters", "appendix", "library")}
        old["title"] = "旧版雾港"
        upload(page, old)
        page.get_by_label("章节标题", exact=True).fill("重写开场")
        button(page, "保存草稿").click()
        expect(page.locator("header .status")).to_have_text(re.compile("^上次保存"))
        button(page, "本地工程").click()
        page.locator(".project-list button").filter(has_text="私稿雾港").click()
        expect(page.get_by_role("dialog")).to_have_count(0)
        button(page, "本地工程").click()
        page.locator(".project-list button").filter(has_text="旧版雾港").click()
        expect(page.get_by_label("章节标题", exact=True)).to_have_value("重写开场")
        saved = backup(page)
        assert saved["formatVersion"] == 2 and saved["library"] == old["library"]
        print("PASS cancellation, no mutation, legacy project save and offline reopen")
    assert not requests and not errors, (requests, errors)
    context.close()
    print(f"PASS format {before['formatVersion']}: no HTTP/WebSocket requests or page errors while offline")


if __name__ == "__main__":
    if not __debug__ or len(sys.argv) != 3 or sys.argv[1] != ORIGIN:
        raise SystemExit("Run node scripts/verify-studio-documents.mjs with Python assertions enabled")
    directory = Path(sys.argv[2])
    checks = {}
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(headless=True)
        try:
            print("Chromium", chromium.version)
            for with_source in (False, True):
                run(chromium, directory, checks, with_source)
        finally:
            chromium.close()
    (directory / "checks.json").write_text(json.dumps(checks, ensure_ascii=False), encoding="utf-8")
