using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;

namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private StackPanel? combatPanel;
    private static JsonObject[] CombatActors(JsonNode? combat) => combat?["actors"]?.AsArray().OfType<JsonObject>().ToArray() ?? [];
    private static ComboBox CombatWeapons(JsonNode? actor, string label = "武器") => Ui.Choice(label, actor?["weapons"]?.AsArray().OfType<JsonObject>().Select(w => (w.Number("slot").ToString(), w.Text("name") + " · " + w.Number("skill") + "% · " + w.Text("damage") + (w["firearm"]?.GetValue<bool>() == true ? " · 弹药 " + w.Number("rounds") + "/" + w.Number("capacity") + "（备弹 " + w.Number("reserve") + "）" + (w["jammed"]?.GetValue<bool>() == true ? " · 故障" : "") : ""))) ?? [], actor.Number("weapon").ToString());
    private Task SendCombatAsync(string prefix, JsonNode combat, string action, JsonObject? fields = null) => Guard(async () =>
    {
        await WriteCocPlayAsync(prefix, prefix + "/combat/commands", CocPlayControls.Command(combat, action, fields), prefix + "/combat");
        await RefreshCocPlayAsync(prefix);
    });
    private void RenderCocCombat(string prefix)
    {
        if (combatPanel is null) return;
        var value = Data(prefix + "/combat"); var signature = value?.ToJsonString() ?? "unloaded";
        if (value?["combat"]?["pending"].Text("phase") == "luck") signature += "|" + string.Join(',', Items(prefix + "/messages").Where(m => m["roll"].Text("combatId") == value["combat"].Text("combatId")).Select(m => m.ToJsonString())) + "|" + string.Join(',', CocCards(prefix).Select(c => c["resources"].Number("luck")));
        if (combatPanel.Tag as string == signature) return;
        combatPanel.Tag = signature; combatPanel.Children.Clear();
        var panel = combatPanel; var keeper = CocKeeper(prefix); var combat = value?["combat"];
        panel.Children.Add(Ui.Text("战斗轮", "TaSubtitle"));
        if (combat is null || combat.Text("status") == "ended")
        {
            panel.Children.Add(Ui.Text(combat is null ? "尚未进入战斗。" : "上次战斗已结束。"));
            if (keeper) panel.Children.Add(Ui.WriteButton("部署参战角色", () => Guard(() => ShowCombatSetupAsync(prefix))));
            return;
        }
        var state = combat.DeepClone(); var actors = CombatActors(state); var order = state["order"]!.AsArray().Select(n => n!.ToString()).ToArray();
        var currentKey = order.ElementAtOrDefault(state.Number("index")); var current = actors.FirstOrDefault(a => a.Text("key") == currentKey); var pending = state["pending"];
        string Name(string key) => actors.FirstOrDefault(a => a.Text("key") == key).Text("name", key);
        bool Controls(JsonObject? actor) => keeper || actor is not null && actor.Text("kind") == "investigator" && actor.Text("ownerId") == session.Current.User?.Id;
        panel.Children.Add(Ui.Text("第 " + state.Number("round") + " 轮 · " + (state["opening"] is null ? "敏捷顺序" : "突袭阶段") + " · " + (state.Text("mode") == "auto" ? "NPC 自律" : "KP 手操")));
        foreach (var a in order.Select(k => actors.First(a => a.Text("key") == k)).Concat(actors.Where(a => !order.Contains(a.Text("key")))))
            panel.Children.Add(Ui.Text((a.Text("key") == currentKey ? "▶ " : "") + a.Text("name") + " · " + a.Text("side") + " · DEX序 " + a.Number("initiative") + " · HP " + a.Number("hp") + "/" + a.Number("hpMax") + (a["major"]?.GetValue<bool>() == true ? " · 重伤" : "") + " · " + CombatCondition(a.Text("condition")) + (a["skipAttack"]?.GetValue<bool>() == true ? " · 放弃下一次攻击" : ""), "TaCaption"));
        if (pending is not null)
        {
            panel.Children.Add(Ui.Text(Name(pending.Text("attacker")) + " → " + Name(pending.Text("target")), "TaSubtitle"));
            if (pending.Text("phase") == "response")
            {
                panel.Children.Add(Ui.Text("等待防守方应对，守密人可代操作。"));
                var defender = actors.FirstOrDefault(a => a.Text("key") == pending.Text("target"));
                if (Controls(defender))
                {
                    var weapon = CombatWeapons(defender, "反击武器"); panel.Children.Add(weapon);
                    var attackWeapon = actors.FirstOrDefault(a => a.Text("key") == pending.Text("attacker"))?["weapons"]?.AsArray().OfType<JsonObject>().FirstOrDefault(w => w.Number("slot") == pending.Number("weapon"));
                    var firearm = attackWeapon?["firearm"]?.GetValue<bool>();
                    foreach (var (id, label) in new[] { ("dodge", "近战闪避"), ("fight_back", "近战反击"), ("dive", "枪击找掩体"), ("none", "不应对") })
                    {
                        if (firearm == true && id is "dodge" or "fight_back" || firearm == false && id == "dive") continue;
                        panel.Children.Add(Ui.WriteButton(label, () => SendCombatAsync(prefix, state, "respond", Json.Object(new { defense = id, weapon = int.TryParse(weapon.Selected(), out var slot) ? slot : defender.Number("weapon") }))));
                    }
                    panel.Children.Add(Ui.Text("近战与枪击适用范围由服务器校验。找掩体会放弃下一次攻击。", "TaCaption"));
                }
            }
            else
            {
                foreach (var (key, label) in new[] { ("attackRoll", "攻击"), ("defenseRoll", "应对") }) if (pending[key] is { } roll) panel.Children.Add(Ui.Text(label + "：" + roll.Number("value") + "/" + roll.Number("target") + " · " + RollLevel(roll.Text("level")) + (roll["malfunction"]?.GetValue<bool>() == true ? " · 火器故障" : "")));
                panel.Children.Add(Ui.Text("伤害尚未结算。可先在下方检定结果中燃运，再确认本人结果。", "TaCaption"));
                var confirmed = pending["confirmed"]!.AsArray().Select(n => n!.ToString()).ToArray();
                foreach (var (key, id) in new[] { ("attacker", "attackMessageId"), ("target", "defenseMessageId") })
                {
                    var message = Items(prefix + "/messages").FirstOrDefault(m => m.Text("id") == pending.Text(id));
                    if (message is not null && CocPlayControls.LuckLimit(message, CocCards(prefix), session.Current.User!.Id, state) > 0) panel.Children.Add(Ui.WriteButton(Name(pending.Text(key)) + " · 燃烧幸运", () => Guard(() => ShowLuckAsync(prefix, prefix, message))));
                }
                var mine = new[] { pending.Text("attacker"), pending.Text("target") }.Where(k => Controls(actors.FirstOrDefault(a => a.Text("key") == k))).ToArray();
                if (keeper || mine.Any(k => !confirmed.Contains(k))) panel.Children.Add(Ui.WriteButton(keeper ? "代双方确认并结算" : "确认本人结果，不再燃运", () => Guard(async () => { if (await Confirm("确认检定结果？", "确认后本人不能继续燃运；双方确认后才结算伤害。")) await SendCombatAsync(prefix, state, "confirm"); })));
                panel.Children.Add(Ui.Text("已确认：" + (confirmed.Length == 0 ? "无" : string.Join("、", confirmed.Select(Name))), "TaCaption"));
            }
        }
        else
        {
            panel.Children.Add(Ui.Text("当前行动：" + current.Text("name"), "TaSubtitle"));
            if (Controls(current))
            {
                var target = Ui.Choice("行动目标", new[] { ("", "未选择（急救默认自己）") }.Concat(actors.Where(a => a.Text("key") != currentKey).Select(a => (a.Text("key"), a.Text("name") + " · " + a.Text("side") + " · HP " + a.Number("hp")))));
                var weapon = CombatWeapons(current); var range = Ui.Choice("KP 确认的射程档", [("base", "基础射程"), ("long", "远程（困难）"), ("extreme", "极远（极难）"), ("point_blank", "抵近（奖励骰）")]);
                var bonus = Ui.Choice("奖励／惩罚骰", [("-2", "2 惩罚骰"), ("-1", "1 惩罚骰"), ("0", "无"), ("1", "1 奖励骰"), ("2", "2 奖励骰")], "0");
                panel.Children.Add(target); panel.Children.Add(weapon); panel.Children.Add(range); panel.Children.Add(bonus);
                var attack = Ui.WriteButton("攻击", () => SendCombatAsync(prefix, state, "attack", Json.Object(new { target = target.Selected(), weapon = int.Parse(weapon.Selected()), range = range.Selected(), bonus = int.Parse(bonus.Selected()) })), () => target.Selected().Length > 0 && weapon.Selected().Length > 0);
                var reload = Ui.WriteButton("装填弹药", () => SendCombatAsync(prefix, state, "reload", Json.Object(new { weapon = int.Parse(weapon.Selected()) })), () => current?["weapons"]?.AsArray().OfType<JsonObject>().Any(w => w.Number("slot").ToString() == weapon.Selected() && w["firearm"]?.GetValue<bool>() == true && w.Number("reserve") > 0 && w["jammed"]?.GetValue<bool>() != true) == true);
                var aid = Ui.WriteButton("急救", () => SendCombatAsync(prefix, state, "aid", Json.Object(new { target = target.Selected().Length > 0 ? target.Selected() : currentKey })), () => target.Selected().Length == 0 || actors.Any(a => a.Text("key") == target.Selected() && a.Text("side") == current.Text("side")));
                target.SelectionChanged += (_, _) => { Ui.UpdateAvailability(attack); Ui.UpdateAvailability(aid); }; weapon.SelectionChanged += (_, _) => { Ui.UpdateAvailability(attack); Ui.UpdateAvailability(reload); };
                panel.Children.Add(attack); panel.Children.Add(reload); panel.Children.Add(aid);
                var reason = Ui.Field("其他行动说明"); reason.MaxLength = 500; panel.Children.Add(reason);
                panel.Children.Add(Ui.WriteButton("记录并结束行动", () => SendCombatAsync(prefix, state, "pass", Json.Object(new { reason = reason.Text }))));
            }
        }
        if (keeper)
        {
            var tools = Ui.Stack();
            tools.Children.Add(Ui.WriteButton("切换为" + (state.Text("mode") == "auto" ? "手操" : "自律"), () => SendCombatAsync(prefix, state, "mode", Json.Object(new { mode = state.Text("mode") == "auto" ? "manual" : "auto" }))));
            tools.Children.Add(Ui.WriteButton(state["autoPaused"]?.GetValue<bool>() == true ? "继续自律" : "推进／跳过当前行动", () => SendCombatAsync(prefix, state, "next"), () => pending is null));
            var target = Ui.Choice("裁定对象", actors.Select(a => (a.Text("key"), a.Text("name"))));
            var condition = Ui.Choice("状态", new[] { "normal", "unconscious", "dying", "dead" }.Select(k => (k, CombatCondition(k)))); var reason = Ui.Field("裁定原因"); reason.MaxLength = 500;
            var weapon = Ui.Choice("排障武器", []); void FillWeapons() { var a = actors.FirstOrDefault(a => a.Text("key") == target.Selected()); weapon.Items.Clear(); foreach (var w in a?["weapons"]?.AsArray().OfType<JsonObject>() ?? []) weapon.Items.Add(new ComboBoxItem { Tag = w.Number("slot").ToString(), Content = w.Text("name") }); weapon.SelectedItem = weapon.Items.OfType<ComboBoxItem>().FirstOrDefault(i => i.Tag?.ToString() == a.Number("weapon").ToString()) ?? weapon.Items.FirstOrDefault(); } target.SelectionChanged += (_, _) => FillWeapons(); FillWeapons();
            tools.Children.Add(target); tools.Children.Add(condition); tools.Children.Add(reason);
            void RequireReason() { if (string.IsNullOrWhiteSpace(reason.Text)) throw new InvalidOperationException("请填写裁定原因。"); }
            tools.Children.Add(Ui.WriteButton("更新战斗状态", () => { RequireReason(); return SendCombatAsync(prefix, state, "condition", Json.Object(new { target = target.Selected(), condition = condition.Selected(), reason = reason.Text })); }));
            tools.Children.Add(weapon); tools.Children.Add(Ui.WriteButton("确认已排除故障", () => { RequireReason(); return SendCombatAsync(prefix, state, "repair", Json.Object(new { target = target.Selected(), weapon = int.Parse(weapon.Selected()), reason = reason.Text })); }));
            tools.Children.Add(Ui.WriteButton("结束战斗", () => Guard(async () => { if (await Confirm("结束战斗？", "战斗将封存，返回调查现场。")) await SendCombatAsync(prefix, state, "end"); }), () => pending is null));
            panel.Children.Add(Section("守密人控制", tools));
        }
        panel.Children.Add(Ui.Text("特殊怪物能力、战技、复杂连射、精确射程与重伤后果由 KP 确认。NPC 自律使用固定策略，遇到玩家应对或确认会暂停。", "TaCaption"));
        SetWriteAvailability(panel);
    }
    private static string CombatCondition(string value) => value switch { "normal" => "正常", "unconscious" => "昏迷", "dying" => "濒死", "dead" => "死亡", _ => value };

    private async Task ShowCombatSetupAsync(string prefix)
    {
        await store.ReadAsync(prefix + "/combat/options", true);
        var options = Data(prefix + "/combat/options")?["actors"]?.AsArray().OfType<JsonObject>().ToArray() ?? [];
        var mode = Ui.Choice("NPC 控制", [("manual", "守密人手动控制"), ("auto", "自律（固定策略）")]);
        var form = Ui.Stack(mode, Ui.Text("不同阵营互为敌方。请核对弹药，新武器默认满弹仓、零备弹。未补齐属性、技能和伤害的角色会显示原因。", "TaCaption"));
        var builders = new List<(CheckBox Selected, JsonObject Actor, Func<JsonObject> Build)>();
        foreach (var actor in options)
        {
            var eligible = actor["eligible"]?.GetValue<bool>() == true;
            var selected = new CheckBox { Content = actor.Text("name") + " · " + (actor.Text("kind") == "npc" ? "NPC" : "调查员"), IsEnabled = eligible };
            var detail = Ui.Stack(); detail.Visibility = Visibility.Collapsed;
            selected.Checked += (_, _) => detail.Visibility = Visibility.Visible; selected.Unchecked += (_, _) => detail.Visibility = Visibility.Collapsed;
            var item = Ui.Stack(selected, Ui.Text(eligible ? "DEX " + actor.Number("dex") + " · HP " + actor.Number("hp") + "/" + actor.Number("hpMax") : actor.Text("reason"), "TaCaption"), detail); form.Children.Add(Ui.Panel(item));
            if (!eligible) continue;
            var side = Ui.Field("阵营", actor.Text("kind") == "npc" ? "B" : "A"); side.MaxLength = 30;
            var weapon = CombatWeapons(actor, "初始武器"); var ready = new CheckBox { Content = "已准备此火器（DEX+50）" };
            var armor = PlayNumber("护甲", actor.Number("armor"), 0, 999); var attacks = PlayNumber("每轮攻击数", 1, 1, 10); var defense = Ui.Choice("自律近战应对", [("dodge", "闪避"), ("fight_back", "反击"), ("none", "不应对")]);
            void ReadyAvailability() { var firearm = actor["weapons"]!.AsArray().OfType<JsonObject>().FirstOrDefault(w => w.Number("slot").ToString() == weapon.Selected())?["firearm"]?.GetValue<bool>() == true; ready.IsEnabled = firearm; if (!firearm) ready.IsChecked = false; } weapon.SelectionChanged += (_, _) => ReadyAvailability(); ReadyAvailability();
            detail.Children.Add(side); detail.Children.Add(weapon); detail.Children.Add(ready); detail.Children.Add(armor);
            if (actor.Text("kind") == "npc") { detail.Children.Add(attacks); detail.Children.Add(defense); }
            var ammo = new List<(int Slot, NumberBox Rounds, NumberBox Reserve)>();
            foreach (var w in actor["weapons"]!.AsArray().OfType<JsonObject>().Where(w => w["firearm"]?.GetValue<bool>() == true))
            {
                var rounds = PlayNumber(w.Text("name") + " · 当前弹数", w.Number("rounds"), 0, w.Number("capacity")); var reserve = PlayNumber(w.Text("name") + " · 备用弹数", w.Number("reserve"), 0, 99999);
                detail.Children.Add(rounds); detail.Children.Add(reserve); ammo.Add((w.Number("slot"), rounds, reserve));
            }
            builders.Add((selected, actor, () => { if (string.IsNullOrWhiteSpace(side.Text)) throw new InvalidOperationException("参战角色须填写阵营。"); return Json.Object(new { kind = actor.Text("kind"), id = actor.Text("id"), side = side.Text.Trim(), weapon = int.Parse(weapon.Selected()), readyFirearm = ready.IsChecked == true, armor = PlayInt(armor), attacks = PlayInt(attacks), defense = defense.Selected(), ammo = ammo.Select(a => new { slot = a.Slot, rounds = PlayInt(a.Rounds), reserve = PlayInt(a.Reserve) }).ToArray() }); }));
        }
        var surprise = new CheckBox { Content = "先处理一次突袭" }; var opening = Ui.Stack(); opening.Visibility = Visibility.Collapsed;
        var attacker = Ui.Choice("突袭者", []); var target = Ui.Choice("突袭目标", []);
        void Choices() { foreach (var box in new[] { attacker, target }) { var prior = box.Selected(); box.Items.Clear(); foreach (var member in builders.Where(m => m.Selected.IsChecked == true)) box.Items.Add(new ComboBoxItem { Tag = member.Actor.Text("key"), Content = member.Actor.Text("name") }); box.SelectedItem = box.Items.OfType<ComboBoxItem>().FirstOrDefault(i => i.Tag?.ToString() == prior) ?? box.Items.FirstOrDefault(); } }
        foreach (var b in builders) { b.Selected.Checked += (_, _) => Choices(); b.Selected.Unchecked += (_, _) => Choices(); }
        surprise.Checked += (_, _) => { Choices(); opening.Visibility = Visibility.Visible; }; surprise.Unchecked += (_, _) => opening.Visibility = Visibility.Collapsed;
        var awareness = Ui.Choice("目标察觉（由 KP 先裁定）", [("unaware", "未察觉（不能应对）"), ("aware", "已察觉（正常应对）")]); var advantage = Ui.Choice("突袭优势", [("bonus", "一枚奖励骰"), ("automatic", "近战自动命中（保留大失败；远程仍检定）")]);
        opening.Children.Add(attacker); opening.Children.Add(target); opening.Children.Add(awareness); opening.Children.Add(advantage); form.Children.Add(surprise); form.Children.Add(opening);
        await ShowCocOperationAsync("部署参战角色", prefix, prefix + "/combat/start", form, () =>
        {
            var members = builders.Where(b => b.Selected.IsChecked == true).Select(b => b.Build()).ToArray();
            if (members.Length is < 2 or > 30 || members.Select(m => m.Text("side")).Distinct().Count() < 2) throw new InvalidOperationException("请选择 2–30 名角色，分属至少两个阵营。");
            var body = Json.Object(new { mode = mode.Selected(), members });
            if (surprise.IsChecked == true) { if (attacker.Selected().Length == 0 || target.Selected().Length == 0 || attacker.Selected() == target.Selected()) throw new InvalidOperationException("请选择不同的突袭者和目标。"); body["opening"] = Json.Object(new { attacker = attacker.Selected(), target = target.Selected(), awareness = awareness.Selected(), advantage = advantage.Selected() }); }
            return body;
        });
    }
}
