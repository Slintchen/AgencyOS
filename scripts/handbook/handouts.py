"""F2: private receipts, explicit sharing and persistent player snapshots."""
import json

from playwright.sync_api import expect

from .common import API, DESKTOP, ORIGIN, PANEL, api, button, open_reader, widths
from .story import HANDOUTS, KEY, PAIR, TABLE


def check_handouts(ctx):
    host, alice, bob, gm = ctx.host, ctx.alice, ctx.bob, ctx.gm
    studio = f"/coc7/scenarios/{ctx.table}/studio"
    resources, board = studio + "/resources", f"/tables/{ctx.table}/board"
    recipients = {KEY: [ctx.alice_id], PAIR: [ctx.alice_id, ctx.bob_id], TABLE: []}
    names = ["调查员甲", "调查员乙"]
    gm.set_viewport_size(DESKTOP)
    gm.bring_to_front()
    assert gm.url == ORIGIN + "/coc/rooms/" + ctx.table
    expect(gm.get_by_text("您当前以平台 GM 旁观者身份查看本次调查")).to_be_visible()
    expect(gm.locator(PANEL)).to_have_count(0)
    api(gm, resources, status=403)
    empty = api(gm, board)
    assert not empty["objects"]

    host.set_viewport_size(DESKTOP)
    panel = open_reader(host, ctx.table, keeper=True)
    night = host.get_by_role("switch", name="夜间模式")
    if night.get_attribute("aria-checked") != "true":
        night.click()
    expect(host.locator(".abyss-app")).to_have_attribute("data-night", "true")
    form = panel.locator(".abyss-clue-delivery")
    inbox = panel.locator(".abyss-clue-inbox")
    send, pin = API + studio + "/clues", API + board + "/ops"
    writes = []

    def observe(request):
        if request.method == "POST" and request.url in (send, pin):
            writes.append(request.url)

    host.on("request", observe)
    for key, ids in recipients.items():
        name, detail = HANDOUTS[key]
        choice = form.get_by_label("本章线索", exact=True)
        expect(choice).to_be_enabled()
        choice.select_option(value=key)
        expect(form.get_by_role("radio", name="指定玩家")).to_be_checked()
        expect(form.get_by_role("checkbox")).to_have_count(2)
        if ids:
            for who in names[:len(ids)]:
                form.get_by_role("checkbox", name=who, exact=True).check()
        else:
            form.get_by_role("radio", name="全桌").check()
        button(form, "预览发放").click()
        preview = form.locator(".abyss-clue-preview")
        expect(preview).to_contain_text(detail)
        expect(preview).to_contain_text("私密 · 仅指定玩家" if ids else "全桌 · 当前在席玩家")
        expect(preview).to_contain_text(names[0])
        if key == KEY:
            expect(preview).not_to_contain_text(names[1])
            widths(host, form)
            button(form, "取消").click()
            expect(preview).to_have_count(0)
            assert not api(host, resources)["clues"] and not writes
            button(form, "预览发放").click()
        else:
            expect(preview).to_contain_text(names[1])
        button(form, "确认发放").click()
        row = inbox.locator("article").filter(has_text=name)
        expect(row).to_contain_text(detail)
        expect(row.locator("small")).to_contain_text("私密" if ids else "全桌")
        if ids:
            expect(button(row, "预览上板")).to_have_count(0)
        if key == KEY:
            assert api(bob, resources) == {"clues": []}

    # Compare projections by receipt ID, not by the order of two close timestamps.
    receipts = api(host, resources)["clues"]
    assert len(receipts) == 3
    projected = {}
    for entry in receipts:
        key = entry["resourceId"]
        assert (entry["name"], entry["detail"]) == HANDOUTS[key]
        assert entry["audience"] == ("table" if key == TABLE else "private")
        assert sorted(entry.get("recipientIds", [])) == sorted(recipients[key])
        projected[key] = {k: entry[k] for k in ("id", "name", "detail", "audience", "createdAt")}
    assert projected.keys() == recipients.keys() and len({v["id"] for v in projected.values()}) == 3
    players = [(alice, [KEY, PAIR, TABLE]), (bob, [PAIR, TABLE])]

    def check_players():
        for page, keys in players:
            view = api(page, resources)
            view["clues"].sort(key=lambda clue: clue["id"])
            expected = sorted((projected[k] for k in keys), key=lambda clue: clue["id"])
            assert view == {"clues": expected}

    check_players()
    assert api(gm, board) == empty and writes == [send] * 3
    api(gm, resources, status=403)
    for name, detail in HANDOUTS.values():
        expect(gm.locator("body")).not_to_contain_text(name)
        expect(gm.locator("body")).not_to_contain_text(detail)
    button(inbox, "预览上板").click()
    share = inbox.locator(".abyss-clue-board-preview")
    expect(share).to_contain_text(HANDOUTS[TABLE][1])
    expect(share).to_contain_text("旁观者也能看到")
    button(share, "取消").click()
    expect(share).to_have_count(0)
    assert api(gm, board) == empty and writes == [send] * 3
    button(inbox, "预览上板").click()
    widths(host, share)
    host.set_viewport_size({"width": 320, "height": 740})
    button(share, "确认上板").click()
    expect(inbox).to_contain_text("已添加到共享线索板。")
    host.set_viewport_size(DESKTOP)
    host.remove_listener("request", observe)
    assert writes == [send] * 3 + [pin]
    shared = api(gm, board)
    (card,) = shared["objects"]
    assert (card["kind"], card["id"]) == ("card", projected[TABLE]["id"])
    assert (card["title"], card["body"]) == HANDOUTS[TABLE]
    payload = json.dumps(shared, ensure_ascii=False)
    for secret in (*HANDOUTS[KEY], *HANDOUTS[PAIR], "recipientIds", "resourceId"):
        assert secret not in payload

    # This chapter has no clue resources: only prior deliveries can populate the inbox.
    last = ctx.edition["chapters"][2]
    panel.get_by_label("章节目录", exact=True).select_option(value=last["id"])
    button(panel, "切换到此章").click()
    button(panel, "确认切章").click()
    expect(panel.locator(".abyss-handbook header")).to_contain_text("当前章节：" + last["title"])
    check_players()
    for page, keys in players:
        reader = open_reader(page, ctx.table)
        expect(reader.locator(".abyss-studio-reading h3")).to_have_text(last["title"])
        received = reader.locator(".abyss-clue-inbox")
        expect(received.locator("article")).to_have_count(len(keys))
        for key in keys:
            name, detail = HANDOUTS[key]
            item = received.locator("article").filter(has_text=name)
            expect(item).to_contain_text(detail)
            expect(item.locator("small")).to_contain_text("全桌" if key == TABLE else "私密")
        expect(received.locator("button")).to_have_count(0)
        if page is bob:
            for secret in HANDOUTS[KEY]:
                expect(page.locator("body")).not_to_contain_text(secret)
        widths(page, received)

    gm.bring_to_front()
    button(gm, "线索板").click()
    visible = gm.locator(".cb-drawer .cb-card")
    expect(visible).to_have_count(1)
    expect(visible).to_be_visible()
    for text in HANDOUTS[TABLE]:
        expect(visible).to_contain_text(text)
    for secret in (*HANDOUTS[KEY], *HANDOUTS[PAIR]):
        expect(gm.locator("body")).not_to_contain_text(secret)
    expect(gm.locator(PANEL)).to_have_count(0)
    print("PASS handouts: private 1/2, table, explicit board + GM, cancel, snapshots, night 320px")
