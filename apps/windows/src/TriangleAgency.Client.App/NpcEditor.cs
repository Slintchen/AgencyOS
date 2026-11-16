using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;

namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private void NpcEditor(JsonObject? current = null, JsonObject? imported = null)
    {
        if (selectedScenario is null || session.Current.User?.Role != "gm") return;
        var scenario = selectedScenario; var formKey = "coc7.npc:" + scenario + ":" + (current?.Text("id") ?? "new"); var saved = Form(formKey); if (imported is not null) { saved["imported"] = imported.Copy(); ScheduleRecovery(); } imported ??= saved["imported"] as JsonObject;
        var original = new JsonObject(); foreach (var key in new[] { "name", "description", "notes", "stats", "hp", "hpMax", "san", "mp", "armor", "move", "build", "damageBonus", "skills", "weapons", "sourceText" }) if ((imported ?? current)?[key] is { } value) original[key] = value.DeepClone();
        original["name"] ??= ""; original["stats"] ??= new JsonObject(); original["skills"] ??= new JsonArray(); original["weapons"] ??= new JsonArray();
        var input = original.Copy(); foreach (var pair in saved["changes"]?.AsObject() ?? []) input[pair.Key] = pair.Value?.DeepClone();
        var edit = new CharacterDraft(Json.Object(new { id = current?.Text("id") ?? "new", version = saved.Number("version", current?.Number("version") ?? 0), profile = input, stats = new { } }));
        edit.Edited += () => { var changes = new JsonObject(); foreach (var pair in edit.Profile) if (!JsonNode.DeepEquals(original[pair.Key], pair.Value)) changes[pair.Key] = pair.Value?.DeepClone(); saved["changes"] = changes; saved["version"] = edit.Version; ScheduleRecovery(); };
        page.Children.Clear(); var form = Ui.Stack(Ui.Text(current is null ? "新增 NPC（可仅填已知资料）" : "编辑 NPC · v" + edit.Version, "TaSubtitle"));
        foreach (var (key, label) in new[] { ("name", "姓名"), ("description", "描述"), ("notes", "守密人私密备注"), ("armor", "护甲"), ("move", "移动力"), ("build", "体格"), ("damageBonus", "伤害加值") }) form.Children.Add(BindField(edit, edit.Profile, key, label, key is "description" or "notes"));
        var numbers = Ui.Stack(); foreach (var (key, label) in StatNames) numbers.Children.Add(BindNumber(edit, edit.Profile["stats"]!.AsObject(), key, label, 0, 999));
        foreach (var (key, label) in new[] { ("hp", "生命"), ("hpMax", "生命上限"), ("san", "理智"), ("mp", "魔法" ) }) numbers.Children.Add(BindNumber(edit, edit.Profile, key, label, 0, key == "san" ? 99 : 9999)); form.Children.Add(Section("已知属性与状态", numbers));
        form.Children.Add(Section("技能", AgentList(edit, "skills", 100, () => Json.Object(new { id = Guid.NewGuid().ToString(), name = "技能", value = 25 }), [("name", "技能名称")], [("value", "百分比", 0, 999)], [])));
        form.Children.Add(Section("武器", AgentList(edit, "weapons", 40, () => Json.Object(new { id = Guid.NewGuid().ToString(), name = "武器", skill = "", value = 25, damage = "1D3", ammo = "0", malfunction = "100", impale = false, notes = "" }), [("name", "武器名称"), ("skill", "对应技能"), ("damage", "伤害公式"), ("ammo", "弹容量（火器填写整数）"), ("malfunction", "故障值"), ("notes", "说明")], [("value", "成功率", 0, 999)], [("impale", "可穿刺")])));
        page.Children.Add(Ui.Panel(form)); page.Children.Add(Ui.WriteButton("保存 NPC", () => Guard(async () => { ValidateNumbers(form); var body = edit.Profile.Copy(); if (current is not null) body["version"] = edit.Version; var path = "/coc7/scenarios/" + scenario + "/npcs"; await store.WriteAsync(current is null ? HttpMethod.Post : HttpMethod.Patch, path + (current is null ? "" : "/" + current.Text("id")), body, path); await CompleteFormAsync(formKey); RenderCachedPage(); })));
        page.Children.Add(Ui.Button("返回 NPC 档案", () => RenderCachedPage()));
    }
    private async Task ReviewInvestigator(JsonObject scenario, JsonObject participant, JsonObject card)
    {
        if (dialogOpen) return; dialogOpen = true;
        try
        {
            var content = Ui.Stack(); CardSummary(card, content); var note = Ui.Field("审核意见", participant["review"].Text("note"), true); content.Children.Add(note);
            var dialog = new ContentDialog { XamlRoot = root.XamlRoot, Title = "审核角色卡 · v" + card.Number("version"), Content = new ScrollViewer { Content = content, MaxHeight = 480 }, PrimaryButtonText = "通过审核", SecondaryButtonText = "退回修改", CloseButtonText = "返回", IsPrimaryButtonEnabled = !store.IsReadOnly, IsSecondaryButtonEnabled = !store.IsReadOnly, DefaultButton = ContentDialogButton.Close };
            var result = await dialog.ShowAsync(); if (result == ContentDialogResult.None) return;
            await store.WriteAsync(HttpMethod.Post, "/coc7/scenarios/" + scenario.Text("id") + "/reviews/" + participant.Text("userId"), Json.Object(new { characterId = card.Text("id"), cardVersion = card.Number("version"), decision = result == ContentDialogResult.Primary ? "approved" : "changes_requested", note = note.Text }), "/coc7/scenarios"); RenderCachedPage();
        }
        finally { dialogOpen = false; }
    }
    private UIElement NpcRollControls(JsonObject npc)
    {
        var kind = Ui.Choice("NPC 检定", [("attribute", "属性"), ("skill", "技能"), ("weapon", "武器"), ("sanity", "理智"), ("damage", "伤害")]); var key = Ui.Choice("项目", StatNames);
        void Fill() { var rows = kind.Selected() is "weapon" or "damage" ? npc["weapons"]?.AsArray().OfType<JsonObject>().Select(w => (w.Text("id"), w.Text("name"))) ?? [] : kind.Selected() == "skill" ? npc["skills"]?.AsArray().OfType<JsonObject>().Select(s => (s.Text("id"), s.Text("name"))) ?? [] : StatNames; key.Items.Clear(); foreach (var (id, label) in rows) key.Items.Add(new ComboBoxItem { Content = label, Tag = id }); if (key.Items.Count > 0) key.SelectedIndex = 0; }
        kind.SelectionChanged += (_, _) => Fill(); var purpose = Ui.Field("NPC 行动目的"); var audience = Ui.Choice("可见范围", [("keeper", "仅守密人"), ("table", "向全桌公告")]); var result = Ui.Text("", "TaCaption");
        return Ui.Stack(kind, key, purpose, audience, Ui.WriteButton("NPC 检定", () => Guard(async () => { var message = await store.WriteAsync(HttpMethod.Post, "/coc7/scenarios/" + selectedScenario + "/npcs/" + npc.Text("id") + "/rolls", Json.Object(new { kind = kind.Selected(), key = key.Selected(), purpose = purpose.Text, audience = audience.Selected() })); result.Text = message.Text("content"); })), result);
    }
}
