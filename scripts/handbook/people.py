"""KP creates or links an NPC once; injuries and equipment stay with that table."""
import json

from playwright.sync_api import expect

from .common import api, button, open_reader
from .story import GUARD, GUARD_NAME, LETTER, PILOT, START


def check_people(ctx):
    host = ctx.host
    people = {p["id"]: p for p in ctx.edition["library"] if p["kind"] == "人物"}
    base = f"/coc7/scenarios/{ctx.table}"
    progress = f"/tables/{ctx.table}/scenario"

    def change_chapter(target):
        current = api(host, progress)
        api(host, progress, {"version": current["version"], "chapterId": target}, method="PATCH")

    def open_person(panel, resource):
        person = people[resource]
        cast = panel.get_by_role("region", name="本章人物", exact=True)
        title = host.get_by_text(f"人物 · {person['name']}", exact=True)
        card = cast.locator("details").filter(has=title)
        card.locator("summary").click()
        expect(card.get_by_text(person["detail"], exact=True)).to_be_visible()
        return card

    def gm_roster(table):
        rows = api(ctx.gm, f"/coc7/scenarios/{table}/npcs")
        visible = json.dumps(rows, ensure_ascii=False)
        for secret in ("【KP-", "resourceId", "_studio", GUARD, PILOT):
            assert secret not in visible, (table, secret)
        return rows

    def create_guard(table):
        card = open_person(open_reader(host, table, keeper=True), GUARD)
        button(card, "创建本桌 NPC").click()
        expect(card.get_by_label("NPC 姓名", exact=True)).to_have_value(GUARD_NAME)
        expect(card.get_by_label("NPC 说明", exact=True)).to_have_value("")
        button(card, "确认创建并关联").click()
        expect(card.get_by_text(f"已关联：{GUARD_NAME}")).to_be_visible()
        guard, = gm_roster(table)
        assert guard["name"] == GUARD_NAME and guard["description"] == ""
        assert "hp" not in guard and "hpMax" not in guard and not guard["armor"]
        return guard

    def check_injured_guard(panel):
        card = open_person(panel, GUARD)
        expect(card.get_by_text(f"已关联：{GUARD_NAME} · HP 7/12")).to_be_visible()
        expect(button(card, "创建本桌 NPC")).to_have_count(0)
        assert wounded in gm_roster(ctx.table)

    guard = create_guard(ctx.table)
    path = f"{base}/npcs/{guard['id']}"
    healthy = api(host, path, {**guard, "hpMax": 12, "hp": 12}, method="PATCH")
    assert healthy["hp"] == healthy["hpMax"] == 12
    wounded = api(host, path, {**healthy, "hp": 7, "armor": "皮甲"}, method="PATCH")
    assert wounded["hp"] == 7 and wounded["armor"] == "皮甲"

    other = create_guard(ctx.other)
    assert other["id"] != guard["id"]
    existing = api(host, base + "/npcs", {
        "name": "老船工", "description": "本桌旧档案", "hp": 4, "hpMax": 8,
    }, method="POST", status=201)

    change_chapter(LETTER)
    try:
        panel = open_reader(host, ctx.table, keeper=True)
        check_injured_guard(panel)
        pilot = open_person(panel, PILOT)
        button(pilot, "关联本桌 NPC").click()
        pilot.get_by_role("combobox").select_option(value=existing["id"])
        button(pilot, "确认关联").click()
        expect(pilot.get_by_text("已关联：老船工 · HP 4/8")).to_be_visible()
    finally:
        change_chapter(START)

    panel = open_reader(host, ctx.table, keeper=True)
    check_injured_guard(panel)
    expect(open_person(panel, PILOT).get_by_text("已关联：老船工 · HP 4/8")).to_be_visible()
    bindings = api(host, base + "/studio/resources")["npcs"]
    assert {b["resourceId"]: b["npcId"] for b in bindings} == {
        GUARD: guard["id"], PILOT: existing["id"],
    }
    rows = gm_roster(ctx.table)
    assert len(rows) == 2 and wounded in rows and existing in rows
    assert gm_roster(ctx.other) == [other]
    assert api(host, progress)["chapter"]["id"] == START
    print("PASS 人物新建与关联、跨章保留伤势装备、跨桌独立、GM 档案无私稿")
