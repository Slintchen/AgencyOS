using Microsoft.UI.Xaml.Controls;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;

namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private readonly Dictionary<string, JsonObject> formDrafts = new();
    private JsonObject Form(string key) { if (!formDrafts.TryGetValue(key, out var form)) formDrafts[key] = form = new(); return form; }
    private TextBox FormField(string form, string key, string label, string initial = "", bool multiline = false)
    {
        var data = Form(form); var field = Ui.Field(label, data[key]?.ToString() ?? initial, multiline); field.TextChanged += (_, _) => { data[key] = field.Text; ScheduleRecovery(); }; return field;
    }
    private ComboBox FormChoice(string form, string key, string label, IEnumerable<(string, string)> options, string initial)
    {
        var data = Form(form); var field = Ui.Choice(label, options, data[key]?.ToString() ?? initial); field.SelectionChanged += (_, _) => { data[key] = field.Selected(); ScheduleRecovery(); }; return field;
    }
    private async Task CompleteFormAsync(string key) { formDrafts.Remove(key); await FlushRecoveryAsync(); }
    private async Task ResumeFormAsync(string key)
    {
        if (key.StartsWith("ta.mission:") || key.StartsWith("coc7.scenario:"))
        {
            var coc = key.StartsWith("coc7."); var id = key[(key.IndexOf(':') + 1)..]; var path = coc ? "/coc7/scenarios" : "/missions";
            await store.ReadAsync(path, true); var current = id == "new" ? null : Items(path).FirstOrDefault(m => m.Text("id") == id);
            if (id != "new" && current is null) throw new InvalidOperationException("该任务已不存在，或你已无权查看。");
            MissionForm(coc, current);
        }
        else if (key.StartsWith("ta.report:", StringComparison.Ordinal)) { await store.ReadAsync("/missions", true); var mission = Items("/missions").FirstOrDefault(m => m.Text("id") == key[10..]); if (mission is null) throw new InvalidOperationException("无权查看该任务，或任务已不存在。"); await ReportForm(mission); }
        else if (key.StartsWith("coc7.npc:", StringComparison.Ordinal))
        {
            var parts = key[9..].Split(':'); selectedScenario = parts[0]; var path = "/coc7/scenarios/" + selectedScenario + "/npcs";
            await store.ReadAsync(path, true); var current = parts[1] == "new" ? null : Items(path).FirstOrDefault(n => n.Text("id") == parts[1]);
            if (parts[1] != "new" && current is null) throw new InvalidOperationException("该 NPC 已不存在，或你已无权查看。");
            NpcEditor(current);
        }
        else if (key.EndsWith(".mail", StringComparison.Ordinal)) { await store.ReadAsync("/mail/contacts", true); ComposeMail(); }
        else if (key.EndsWith(".announcement", StringComparison.Ordinal)) { RenderAnnouncements(); status.Text = "点击发布公告即可继续填写已恢复的草稿。"; }
        else { status.Text = "请返回对应页面继续这份输入。"; }
    }
}
