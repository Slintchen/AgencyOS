"""Mobile Playwright helpers for CoC7 chase and narrative combat flows."""
from playwright.sync_api import expect


def encounters(kp, player, fits):
    """Run chase (start -> player view -> end) and narrative combat (start -> round -> end)."""
    steps = []

    # 1. KP opens Chase setup and starts a 2-unit on-foot chase.
    kp.get_by_role("button", name="开启追逐").click()
    kp_chase = kp.get_by_role("dialog", name="追逐")
    setup = kp_chase.locator(".coc-chase-kp-setup")
    setup.wait_for(state="visible")
    units = setup.locator("fieldset.coc-chase-kp-unit")
    units.nth(0).locator('select[name="driver"]').select_option(index=1)
    setup.get_by_role("button", name="添加单元").click()
    units.nth(1).locator('select[name="driver"]').select_option(index=1)
    fits(kp, 'chase-setup')
    setup.get_by_role("button", name="开始追逐").click()
    kp_chase.locator(".coc-chase-status").filter(has_text="第 1 轮").wait_for(state="visible")
    steps.append("chase_started")

    # 2. Player views the active chase and checks mobile layout.
    player.get_by_role("button", name="查看追逐").click()
    p_chase = player.get_by_role("dialog", name="追逐")
    p_chase.locator(".coc-chase-status").filter(has_text="第 1 轮").wait_for(state="visible")
    p_chase.locator(".coc-chase-unit").first.wait_for(state="visible")
    fits(player, "chase")
    p_chase.get_by_role("button", name="关闭窗口").click()
    p_chase.wait_for(state="hidden")
    steps.append("chase_player_viewed")

    # 3. KP ends the chase and closes the modal.
    kp_chase.get_by_role("button", name="结束追逐").click()
    kp_chase.get_by_role("button", name="确认结束").click()
    kp_chase.locator(".coc-chase-status").filter(has_text="追逐已结束").wait_for(state="visible")
    kp_chase.get_by_role("button", name="关闭窗口").click()
    kp_chase.wait_for(state="hidden")
    steps.append("chase_ended")

    # 4. KP deploys pure narrative (纯口胡) combat with 2 actors on different sides.
    kp_combat = kp.locator(".abyss-combat-panel")
    kp_combat.get_by_role("button", name="进入战斗模式").click()
    c_modal = kp.get_by_role("dialog", name="部署参战角色")
    c_modal.wait_for(state="visible")
    c_modal.locator("select").filter(has=kp.locator('option[value="narrative"]')).select_option(
        "narrative"
    )
    actors = c_modal.locator("fieldset fieldset").filter(
        has=kp.locator('input[type="checkbox"]:not(:disabled)')
    )
    actors.nth(0).locator('input[type="checkbox"]').check()
    actors.nth(1).locator('input[type="checkbox"]').check()
    actors.nth(1).get_by_label("阵营").fill("B")
    fits(kp, 'deploy')
    c_modal.get_by_role("button", name="确认并开始战斗").click()
    c_modal.wait_for(state="hidden")
    kp_combat.get_by_text("第 1 轮").wait_for(state="visible")
    expect(kp_combat.get_by_role('button', name='纯口胡')).to_have_attribute('aria-pressed','true')
    fits(kp, 'keeper-combat')
    steps.append("combat_narrative_started")

    # 5. KP advances one full round (2 actors -> Round 2).
    advance = kp_combat.get_by_role("button", name="记录并推进")
    acting = kp_combat.locator('.abyss-combat-order li.current b')
    first = acting.inner_text()
    advance.click()
    expect(acting).not_to_have_text(first)
    advance.click()
    kp_combat.get_by_text("第 2 轮").wait_for(state="visible")
    steps.append("combat_round_advanced")

    # 6. Player sees Round 2 narrative combat without KP console controls.
    p_combat = player.locator(".abyss-combat-panel")
    p_combat.get_by_text("第 2 轮").wait_for(state="visible")
    expect(p_combat).to_contain_text('纯口胡')
    assert p_combat.locator(".abyss-keeper-console").count() == 0
    fits(player, "combat")
    steps.append("combat_player_verified")

    # 7. KP ends combat (accepting window.confirm).
    kp.once("dialog", lambda d: d.accept())
    kp_combat.get_by_role("button", name="结束战斗").click()
    kp_combat.get_by_text("上次战斗已结束。").wait_for(state="visible")
    steps.append("combat_ended")

    return steps
