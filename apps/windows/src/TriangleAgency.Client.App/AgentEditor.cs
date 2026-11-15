using Microsoft.UI.Xaml.Controls;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;

namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private string? selectedAgent;
    private readonly Dictionary<string, CharacterDraft> agentDrafts = new();
    private void RenderAgentEditor(JsonObject card)
    {
        var gm = session.Current.User?.Role == "gm"; var id = card.Text("id");
        if (!agentDrafts.TryGetValue(id, out var edit) || !edit.Dirty && edit.Version != card.Number("version")) agentDrafts[id] = edit = ObserveDraft(new(Json.Object(new { id, version = card.Number("version"), profile = card.Copy(), stats = new { } })));
        var data = edit.Profile; var form = Ui.Stack();
        var basics = Ui.Stack();
        foreach (var (key, label) in new[] { ("name", "姓名"), ("codename", "代号"), ("pronouns", "代词"), ("appearance", "外观"), ("notes", "个人备注") }) basics.Children.Add(BindField(edit, data, key, label, key is "appearance" or "notes"));
        foreach (var (key, label, group) in new[] { ("anomaly", "异常共鸣", "anomalies"), ("reality", "现实", "realities"), ("competency", "职能", "competencies") })
        {
            var choices = taCatalog?[group]?.AsArray().OfType<JsonObject>().ToArray() ?? [];
            var field = Ui.Choice(label, new[] { ("", "尚未选定") }.Concat(choices.Select(c => (c.Text("id"), c.Text("zh", c.Text("name"))))), data.Text(key));
            field.SelectionChanged += (_, _) => _ = Guard(async () =>
            {
                if (field.Selected() == data.Text(key)) return;
                if (key == "anomaly")
                {
                    if (data["abilities"] is JsonArray { Count: > 0 } && !await Confirm("替换异常共鸣？", "将用所选异常的三项初始能力替换现有能力列表，包括已有练习记录。")) { field.SelectedItem = field.Items.OfType<ComboBoxItem>().FirstOrDefault(i => i.Tag?.ToString() == data.Text(key)); return; }
                    var abilities = new JsonArray(); var selected = choices.FirstOrDefault(c => c.Text("id") == field.Selected());
                    foreach (var item in selected?["abilities"]?.AsArray().OfType<JsonObject>() ?? []) { var ability = item["template"]!.AsObject().Copy(); ability["id"] = Guid.NewGuid().ToString(); abilities.Add(ability); }
                    data["abilities"] = abilities;
                }
                data[key] = field.Selected(); edit.Changed(); if (key == "anomaly") RenderCachedPage();
            });
            basics.Children.Add(field);
        }
        form.Children.Add(Section("身份与 ARC", basics));
        var qa = Ui.Stack(Ui.Text("首次建卡时 QA 总额为 9；之后由总经理管理额度，玩家通过外勤操作消耗。", "TaCaption"));
        var initial = card["qualities"]!.AsObject().All(q => q.Value.Number("max") == 0); var editableQa = gm || initial;
        foreach (var (key, label) in QualityNames)
        {
            var q = data["qualities"]![key]!.AsObject(); var max = BindNumber(edit, q, "max", label + " · 上限", 0, 9); max.IsEnabled = editableQa;
            var current = BindNumber(edit, q, "current", "可用 QA", 0, 9); current.IsEnabled = gm;
            if (!gm && initial) max.ValueChanged += (_, e) => { if (double.IsFinite(e.NewValue)) { q["current"] = (int)e.NewValue; current.Value = e.NewValue; } };
            qa.Children.Add(Ui.Row(max, current));
        }
        form.Children.Add(Section("九项素质与 QA", qa));
        var narrative = Ui.Stack(); foreach (var (key, label) in new[] { ("realityTrigger", "现实触发"), ("burnoutRelease", "力竭释放"), ("primeDirective", "首要指令") }) narrative.Children.Add(BindField(edit, data, key, label, true));
        form.Children.Add(Section("现实与职能", narrative));
        var abilityPanel = Ui.Stack();
        foreach (var ability in data["abilities"]?.AsArray().OfType<JsonObject>() ?? [])
        {
            var entry = Ui.Stack(BindField(edit, ability, "name", "能力名称"));
            var quality = Ui.Choice("绑定素质", new[] { ("", "未指定") }.Concat(QualityNames), ability.Text("quality")); quality.SelectionChanged += (_, _) => { ability["quality"] = quality.Selected(); edit.Changed(); }; entry.Children.Add(quality);
            foreach (var (key, label) in new[] { ("trigger", "触发"), ("onSuccess", "成功效果"), ("onFailure", "失败后果"), ("extraEffect", "额外的 3") }) entry.Children.Add(BindField(edit, ability, key, label, true));
            var practiced = new CheckBox { Content = "已练习", IsChecked = ability["practiced"]?.GetValue<bool>() == true }; practiced.Click += (_, _) => { ability["practiced"] = practiced.IsChecked == true; edit.Changed(); }; entry.Children.Add(practiced); abilityPanel.Children.Add(Section(ability.Text("name"), entry));
        }
        form.Children.Add(Section("异常能力与练习", abilityPanel));
        form.Children.Add(AgentExtras(edit));
        if (gm)
        {
            var admin = Ui.Stack(); foreach (var (key, label) in new[] { ("agencyTitle", "职级"), ("agencyStanding", "机构信誉") }) admin.Children.Add(BindField(edit, data, key, label));
            foreach (var (key, label) in new[] { ("commendations", "嘉奖"), ("demerits", "处分"), ("additionalBurnout", "额外力竭"), ("mvpCount", "MVP 次数"), ("probationCount", "留用察看次数") }) admin.Children.Add(BindNumber(edit, data, key, label, key == "commendations" ? -999999 : 0, key == "additionalBurnout" ? 100 : key is "mvpCount" or "probationCount" ? 999 : 999999)); form.Children.Add(Section("总经理核定", admin));
        }
        if (store.IsReadOnly) LockEditor(form); page.Children.Add(Ui.Panel(form));
        if (edit.Version != card.Number("version")) page.Children.Add(Ui.Text("服务器已出现新版本。当前草稿保留，请重新加载并核对，不会自动覆盖。", "TaCaption"));
        page.Children.Add(Ui.Row(Ui.WriteButton("保存特工档案", () => Guard(async () =>
        {
            ValidateNumbers(form); var body = new JsonObject { ["version"] = edit.Version };
            var keys = new[] { "name", "codename", "pronouns", "appearance", "notes", "anomaly", "reality", "competency", "realityTrigger", "burnoutRelease", "primeDirective", "abilities", "relationships", "requisitions", "customTracks", "customCounters", "onboarding", "sanctionedBehaviors" }.Concat(editableQa ? new[] { "qualities" } : []).Concat(gm ? new[] { "agencyTitle", "agencyStanding", "commendations", "demerits", "additionalBurnout", "mvpCount", "probationCount" } : []);
            foreach (var key in keys) if (data[key] is { } value) body[key] = value.DeepClone();
            await store.WriteAsync(HttpMethod.Patch, gm ? "/gm/characters/" + id : "/characters/me", body, gm ? "/gm/characters" : "/characters/me"); agentDrafts.Remove(id); await FlushRecoveryAsync(); RenderCachedPage(); status.Text = "特工档案已保存。";
        })), Ui.Button("放弃草稿并加载最新档案", () => Guard(async () => { if (edit.Dirty && !await Confirm("放弃草稿？", "未保存的档案输入将被清除。")) return; agentDrafts.Remove(id); await FlushRecoveryAsync(); await LoadAsync(); }))));
    }
}
