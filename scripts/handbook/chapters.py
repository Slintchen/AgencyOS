"""F2: read and change chapters, then recover a lost narration receipt."""
import re

from playwright.sync_api import expect

from .common import API, ORIGIN, PANEL, api, button, open_reader, widths
from .story import LETTER, NOTICE, START, WELL, public_text


def _player(ctx, chapter, version, notice=None):
    panel = open_reader(ctx.alice, ctx.table)
    reading = panel.locator(".abyss-studio-reading")
    expect(reading.locator("h3")).to_have_text(chapter["title"])
    expect(reading.locator(":scope > p")).to_have_text(public_text(chapter))
    expect(panel).not_to_contain_text(re.compile("KP-|主持笔记|章节目录|预览朗读"))
    visible = {"id": chapter["id"], "title": chapter["title"], "text": public_text(chapter)}
    if notice:
        visible["resources"] = [notice]
        expect(reading.locator("dt")).to_have_text([notice["name"]])
        expect(reading.locator("dd")).to_have_text([notice["detail"]])
    else:
        expect(reading.locator("dl")).to_have_count(0)
    assert api(ctx.alice, f"/tables/{ctx.table}/scenario") == {"version": version, "chapter": visible}
    if version == 0:
        widths(ctx.alice, panel)


def _switch(book, title):
    button(book, "切换到此章").click()
    button(book, "确认切章").click()
    expect(book.locator("header strong")).to_have_text(f"r1 · 当前章节：{title}")


def check_chapters(ctx):
    host, gm, table = ctx.host, ctx.gm, ctx.table
    first, second, last = ctx.edition["chapters"]
    notice = next(item for item in ctx.edition["library"] if item["id"] == NOTICE)
    progress = f"/tables/{table}/scenario"
    base = f"/coc7/scenarios/{table}"

    def messages():
        return api(ctx.alice, base + "/messages")["items"]

    before = messages()

    def unchanged():
        assert messages() == before
        assert api(host, base + "/studio/resources")["clues"] == []

    gm.bring_to_front()
    gm.goto(ORIGIN + "/coc/rooms/" + table)
    # The first room navigation also cold-loads the app in the source preview.
    try:
        expect(gm.get_by_text("您当前以平台 GM 旁观者身份查看本次调查")).to_be_visible(timeout=20_000)
    except AssertionError:
        print("Observer startup:", gm.url, gm.locator("body").inner_text()[:400], ctx.errors)
        raise
    expect(gm.locator(PANEL)).to_have_count(0)
    api(gm, progress, status=403)
    _player(ctx, first, 0, notice)

    panel = open_reader(host, table, keeper=True)
    book = panel.locator(".abyss-handbook")
    page = book.locator(".abyss-handbook-page")
    private = page.locator(".abyss-handbook-private")
    directory = book.get_by_label("章节目录", exact=True)
    expect(book.locator("header small")).to_have_text(ctx.edition["title"])
    expect(directory).to_have_value(START)
    expect(page.locator(":scope > p")).to_have_text(public_text(first))
    expect(page.locator(":scope > dl dd")).to_have_text([notice["detail"]])
    expect(private.locator("p")).to_have_text(first["hostNotes"])
    expect(private).to_contain_text("【KP-GUARD】")
    expect(private).not_to_contain_text(notice["detail"])
    widths(host, panel)
    print("PASS 375/320px: keeper notes, player passage and observing GM stay separate")

    button(private, "预览分支：拆开蜡封").click()
    expect(directory).to_have_value(LETTER)
    expect(page.locator(":scope > p")).to_have_text(public_text(second))
    expect(button(book, "预览朗读")).to_have_count(0)
    button(book, "下一章").click()
    expect(directory).to_have_value(WELL)
    expect(page.locator("h3")).to_have_text("仅预览：" + last["title"])
    button(book, "上一章").click()
    button(book, "切换到此章").click()
    button(book.get_by_role("group", name="确认切章"), "取消").click()
    expect(button(book, "确认切章")).to_have_count(0)
    expect(directory).to_have_value(LETTER)
    assert api(host, progress)["version"] == 0
    unchanged()

    _switch(book, second["title"])
    _player(ctx, second, 1)
    unchanged()
    book = open_reader(host, table, keeper=True).locator(".abyss-handbook")
    book.get_by_label("章节目录", exact=True).select_option(START)
    _switch(book, first["title"])
    _player(ctx, first, 2, notice)
    unchanged()
    print("PASS preview/cancel and confirmed A → B → A: no automatic messages or clues")

    panel = open_reader(host, table, keeper=True)
    read = panel.get_by_role("region", name="本章朗读")
    button(read, "预览朗读").click()
    expect(read.locator(".abyss-handbook-copy")).to_have_text(public_text(first))
    button(read, "取消").click()
    expect(button(read, "确认全桌朗读")).to_have_count(0)
    unchanged()

    # Let the server finish the real POST, then drop only its reply to the UI.
    url = API + base + "/studio/narrate"
    lost = []

    def lose_reply(route):
        lost.append((route.request.post_data, route.fetch(max_redirects=0)))
        route.abort()

    host.route(url, lose_reply, times=1)
    button(read, "预览朗读").click()
    button(read, "确认全桌朗读").click()
    expect(read.get_by_role("alert")).to_contain_text("结果尚未确认")
    [(body, response)] = lost
    assert response.status == 200
    receipt = response.json()["data"]
    delivered = messages()
    assert len(delivered) == len(before) + 1
    [line] = [item for item in delivered if item["id"] == receipt["messageId"]]
    assert (line["kind"], line["presentation"], line["visibility"]) == ("text", "narration", "table")
    assert line["content"] == public_text(first)
    with host.expect_response(url) as retry:
        button(read, "按原请求重试").click()
    expect(read.get_by_role("status")).to_have_text("已将本章正文发到全桌聊天。")
    assert retry.value.request.post_data == body and retry.value.json()["data"] == receipt
    assert messages() == delivered
    assert api(host, base + "/studio/resources")["clues"] == []
    print("PASS cancelled narration and lost reply: identical retry, one public passage only")
