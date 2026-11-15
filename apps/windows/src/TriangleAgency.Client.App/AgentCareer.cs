using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;

namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private static readonly (string, string)[] TrackNames = [("competency", "职能"), ("reality", "现实"), ("anomaly", "异常")];
    private UIElement AgentList(CharacterDraft edit, string key, int cap, Func<JsonObject> create, (string, string)[] texts, (string, string, int, int)[] numbers, (string, string)[] flags)
    {
        var values = edit.Profile[key]!.AsArray(); var entries = Ui.Stack(); var panel = Ui.Stack(entries);
        void Render()
        {
            entries.Children.Clear();
            foreach (var entry in values.OfType<JsonObject>().ToArray())
            {
                var row = Ui.Stack(); foreach (var (field, label) in texts) row.Children.Add(BindField(edit, entry, field, label, field is "effect" or "description" or "bonus"));
                foreach (var (field, label, min, max) in numbers) row.Children.Add(BindNumber(edit, entry, field, label, min, max));
                foreach (var (field, label) in flags) { var flag = new CheckBox { Content = label, IsChecked = entry[field]?.GetValue<bool>() == true }; flag.Click += (_, _) => { entry[field] = flag.IsChecked == true; edit.Changed(); }; row.Children.Add(flag); }
                row.Children.Add(Ui.Button("移除此条目", () => { values.Remove(entry); edit.Changed(); Render(); })); entries.Children.Add(Ui.Panel(row));
            }
        }
        Render(); panel.Children.Add(Ui.Button("添加条目", () => { if (values.Count >= cap) { status.Text = "已达到该类条目数量上限。"; return; } values.Add(create()); edit.Changed(); Render(); })); return panel;
    }
    private UIElement AgentExtras(CharacterDraft edit)
    {
        return Ui.Stack(
            LazySection("关系与连接", () => AgentList(edit, "relationships", 30, () => Json.Object(new { id = Guid.NewGuid().ToString(), name = "新关系", playedBy = "", description = "", connection = 0, networked = false, bonus = "", active = false }), [("name", "姓名"), ("playedBy", "扮演者"), ("description", "关系描述"), ("bonus", "连接奖励")], [("connection", "连接", 0, 9)], [("networked", "已加入关系网"), ("active", "本期生效")])),
            LazySection("补给与装备", () => AgentList(edit, "requisitions", 100, () => Json.Object(new { id = Guid.NewGuid().ToString(), name = "新补给", effect = "", uses = 0, maxUses = 0, code = "" }), [("name", "名称"), ("effect", "效果"), ("code", "来源代码")], [("uses", "剩余次数", 0, 999), ("maxUses", "次数上限", 0, 999)], [])),
            LazySection("自定义轨道", () => AgentList(edit, "customTracks", 20, () => Json.Object(new { id = Guid.NewGuid().ToString(), name = "新轨道", capacity = 5, value = 0 }), [("name", "轨道名称")], [("capacity", "格数", 1, 30), ("value", "已标记", 0, 999)], [])),
            LazySection("自定义计数器", () => AgentList(edit, "customCounters", 4, () => Json.Object(new { id = Guid.NewGuid().ToString(), name = "新计数器", max = 5, value = 0 }), [("name", "名称")], [("max", "上限", 0, 999), ("value", "当前", 0, 999)], [])),
            LazySection("认可行为", () => { var panel = Ui.Stack(); var values = edit.Profile["sanctionedBehaviors"]!.AsArray(); for (var i = 0; i < 3; i++) { var slot = i; var field = Ui.Field("行为 " + (i + 1), values.ElementAtOrDefault(i)?.ToString() ?? "", true); field.TextChanged += (_, _) => { while (values.Count <= slot) values.Add(""); values[slot] = field.Text; edit.Changed(); }; panel.Children.Add(field); } return panel; }),
            LazySection("入职问答", () => { var panel = Ui.Stack(); var values = edit.Profile["onboarding"]!.AsObject(); foreach (var pair in values.ToArray()) panel.Children.Add(BindField(edit, values, pair.Key, pair.Key, true)); var key = Ui.Field("添加问答条目名称"); panel.Children.Add(key); panel.Children.Add(Ui.Button("添加问答", () => { if (string.IsNullOrWhiteSpace(key.Text) || values.Count >= 30 || values.ContainsKey(key.Text)) return; values[key.Text] = ""; panel.Children.Insert(0, BindField(edit, values, key.Text, key.Text, true)); edit.Changed(); key.Text = ""; })); return panel; }));
    }
    private void RenderCareer(JsonObject card)
    {
        var gm = session.Current.User?.Role == "gm"; var panel = Ui.Stack(Ui.Text("可花幕间时间 " + card.Number("timeBudget") + " · 已用生涯时间 " + card.Number("timeSpent") + " / 30", "TaSubtitle"));
        foreach (var (key, label) in TrackNames)
        {
            var cells = card["workLife"]![key]!.AsArray(); var grid = new Grid { ColumnSpacing = 4, RowSpacing = 4 }; for (var i = 0; i < 15; i++) grid.ColumnDefinitions.Add(new()); for (var i = 0; i < 2; i++) grid.RowDefinitions.Add(new());
            for (var i = 0; i < cells.Count; i++) { var cell = Ui.Text((i + 1) + "\n" + (cells[i]?.ToString() switch { "marked" => "▲", "struck" => "╳", _ => "□" }), "TaCaption"); Grid.SetColumn(cell, i % 15); Grid.SetRow(cell, i / 15); grid.Children.Add(cell); }
            panel.Children.Add(Ui.Text(label, "TaSubtitle")); panel.Children.Add(grid);
            var next = cells.Select((v, i) => (State: v?.ToString(), Index: i)).FirstOrDefault(c => c.State == "empty", (null, -1)).Index;
            if (!gm && next >= 0) { var mark = Ui.WriteButton("花费 1 时间 · 标记" + label + "第 " + (next + 1) + " 格", () => Guard(async () => { if (!await Confirm("确认使用幕间时间？", "将顺序标记这一格，另外两条轨道末尾各划去一格。奖励成长不走此操作。")) return; await store.WriteAsync(HttpMethod.Post, "/characters/me/work-life/mark", Json.Object(new { version = card.Number("version"), track = key, position = next + 1, operationId = Guid.NewGuid().ToString() }), "/characters/me"); RenderCachedPage(); }), () => card.Number("timeBudget") > 0); panel.Children.Add(mark); }
        }
        if (gm)
        {
            var budget = Ui.Field("核定可花时间（设置为此数值）", card.Number("timeBudget").ToString());
            panel.Children.Add(Ui.Stack(budget, Ui.WriteButton("分配幕间时间", () => Guard(async () => { await store.WriteAsync(HttpMethod.Post, "/gm/characters/" + card.Text("id") + "/work-life/time", Json.Object(new { version = card.Number("version"), availableTime = int.Parse(budget.Text), operationId = Guid.NewGuid().ToString() }), "/gm/characters"); RenderCachedPage(); }))));
            var codes = Ui.Field("特许文档代码（逗号分隔；轨道授权始终保留）", string.Join(", ", card["unlockedCodes"]!.AsArray().Select(n => n!.ToString())));
            panel.Children.Add(Ui.Stack(codes, Ui.WriteButton("核定特许", () => Guard(async () => { var values = codes.Text.Split([',', '，', ' ', '\n'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Distinct().ToArray(); await store.WriteAsync(HttpMethod.Patch, "/gm/characters/" + card.Text("id"), Json.Object(new { version = card.Number("version"), unlockedCodes = values }), "/gm/characters"); RenderCachedPage(); }))));
        }
        else panel.Children.Add(Ui.Text("已授权文档：" + string.Join("、", card["unlockedCodes"]!.AsArray().Select(n => n!.ToString())) + "。正文阅读器属于后续 P1。", "TaCaption"));
        page.Children.Add(Section("工作／生活平衡", panel));
    }
}
