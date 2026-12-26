"""F2 browser regression. Run only through verify-coc7-studio.mjs --handbook."""
import json
import sys
from types import SimpleNamespace
from uuid import uuid4

from playwright.sync_api import sync_playwright

from handbook.chapters import check_chapters
from handbook.common import API, DESKTOP, ORIGIN, api
from handbook.handouts import check_handouts
from handbook.people import check_people
from handbook.story import START, check_release, project


def account(browser, errors, name=None, login=None):
    page = browser.new_page(locale="zh-CN", viewport=DESKTOP)
    page.set_default_timeout(20_000)
    page.on("pageerror", lambda error: errors.append(error.stack or str(error)))
    page.on("response", lambda r: errors.append(f"{r.status} {r.request.method} {r.url.split('?')[0]}")
            if r.status == 429 or r.status >= 500 else None)
    page.goto(API + "/protocol")
    if login:
        session = api(page, "/auth/login", login, method="POST")
    else:
        session = api(page, "/auth/register", {
            "email": uuid4().hex + "@handbook.test", "displayName": name, "password": uuid4().hex,
        }, method="POST", status=201)
    page.evaluate("token => sessionStorage.setItem('triangle.agency.session', token)", session["token"])
    assert session["user"]["role"] == ("gm" if login else "player")
    return page, session["user"]["id"]


def publish(host):
    body = project()
    draft = api(host, "/scenario-studio", {"module": "coc7", **body}, method="POST", status=201)
    edition = api(host, f"/scenario-studio/{draft['id']}/releases", {"revision": 1}, method="POST")
    check_release(edition, body)
    return edition


def start(ctx, title, seats):
    api(ctx.gm, "/grants", {"userId": ctx.kp_id, "module": "coc7"}, method="POST", status=201)
    table = api(ctx.host, "/coc7/scenarios", {
        "title": title, "capacity": 2, "scenarioReleaseId": ctx.edition["id"], "operationId": str(uuid4()),
    }, method="POST", status=201)["id"]
    base = "/coc7/scenarios/" + table
    for player, user_id, name in seats:
        batch = api(player, "/coc7/generation-batches", method="POST", status=201)
        card = api(player, "/coc7/characters", {
            "batchId": batch["id"], "choice": 0, "method": "random",
            "profile": {"name": name, "age": 25, "occupationId": "occ-2"},
        }, method="POST", status=201)
        api(player, base + "/join", {"characterId": card["id"]}, method="POST")
        api(ctx.host, base + "/reviews/" + user_id, {
            "characterId": card["id"], "cardVersion": card["version"], "decision": "approved",
        }, method="POST")
    active = api(ctx.host, base + "/start", method="POST")
    assert active["status"] == "active"
    progress = api(ctx.host, f"/tables/{table}/scenario")
    assert progress["release"]["id"] == ctx.edition["id"]
    assert (progress["chapter"]["id"], progress["version"]) == (START, 0)
    return table


def run(browser, login):
    ctx = SimpleNamespace(errors=[])
    ctx.gm, _ = account(browser, ctx.errors, login=login)
    ctx.host, ctx.kp_id = account(browser, ctx.errors, "普通守密人")
    ctx.alice, ctx.alice_id = account(browser, ctx.errors, "调查员甲")
    ctx.bob, ctx.bob_id = account(browser, ctx.errors, "调查员乙")
    ctx.edition = publish(ctx.host)
    alice = (ctx.alice, ctx.alice_id, "调查员甲")
    bob = (ctx.bob, ctx.bob_id, "调查员乙")
    ctx.table = start(ctx, "甲桌", [alice, bob])
    ctx.other = start(ctx, "乙桌", [alice])
    assert ctx.table != ctx.other
    check_chapters(ctx)
    check_people(ctx)
    check_handouts(ctx)
    assert not ctx.errors, ctx.errors


if __name__ == "__main__":
    if not __debug__ or sys.argv[1:] != [ORIGIN] or sys.stdin.isatty():
        raise SystemExit("Run node --import tsx scripts/verify-coc7-studio.mjs --handbook with assertions enabled")
    credentials = json.load(sys.stdin)
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(headless=True)
        try:
            run(chromium, credentials)
        finally:
            chromium.close()
