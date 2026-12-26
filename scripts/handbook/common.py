"""Shared F2 browser helpers, restricted to the launcher's isolated service."""
from playwright.sync_api import expect


ORIGIN = "http://127.0.0.1:5352"
API = ORIGIN + "/api/v1"
DESKTOP = {"width": 1366, "height": 860}
PANEL = "details.abyss-studio-chapter"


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


def open_reader(page, table, keeper=False):
    page.bring_to_front()
    url = ORIGIN + "/coc/rooms/" + table
    if page.url != url:
        page.goto(url)
    panel = page.locator(PANEL)
    toggle = panel.locator(":scope > summary")
    expect(toggle).to_have_text("主持手册" if keeper else "本章见闻")
    # Reopen just the reader. Reloading every room tool repeatedly would exhaust
    # the keeper's per-minute request allowance before checking deliveries.
    if panel.get_attribute("open") is not None:
        toggle.click()
        expect(panel.locator(".abyss-handbook, .abyss-studio-reading")).to_have_count(0)
    toggle.click()
    expect(panel.locator(".abyss-handbook-page > p" if keeper else "h3")).to_be_visible()
    return panel
