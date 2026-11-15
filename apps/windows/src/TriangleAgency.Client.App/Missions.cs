using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;
namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private void RenderMissions()
    {
        AddSurfaceButton("ta.missions.board"); if (session.Current.User?.Role == "gm") page.Children.Add(Ui.Button("发布任务", () => MissionForm(false)));
        foreach (var m in Items("/missions"))
        {
            var id = m.Text("id"); var panel = Ui.Stack(Ui.Text(m.Text("code") + " · " + m.Text("name"), "TaSubtitle"), Ui.Text(Status(m.Text("status")) + " · " + m.Text("scheduledAt"), "TaCaption"), Ui.Text(m.Text("summary")));
            if (m.Text("status") == "published") panel.Children.Add(Ui.Button(session.Current.User?.Role == "gm" ? "开始任务" : "领取任务", () => Guard(async () => { await store.WriteAsync(HttpMethod.Post, "/missions/" + id + (session.Current.User?.Role == "gm" ? "/start" : "/join"), new(), "/missions"); RenderCachedPage(); })));
            if (m.Text("roomId").Length > 0) panel.Children.Add(Ui.Button("进入外勤", () => { selectedMission = id; roomId = m.Text("roomId"); Navigate("ta.room"); }));
            if (m.Text("status") == "awaiting_reports") panel.Children.Add(Ui.Button(session.Current.User?.Role == "gm" ? "审核报告与结算" : "填写任务报告", () => Guard(() => ReportForm(m))));
            page.Children.Add(Ui.Panel(panel));
        }
    }
    private void RenderScenarios()
    {
        if (session.Current.User?.Role == "gm") page.Children.Add(Ui.Button("发布调查剧本", () => MissionForm(true)));
        AddSurfaceButton("coc7.scenario.brief");
        foreach (var s in Items("/coc7/scenarios"))
        {
            var id = s.Text("id"); var panel = Ui.Stack(Ui.Text(s.Text("title"), "TaSubtitle"), Ui.Text(Status(s.Text("status")) + " · " + s.Text("era"), "TaCaption"), Ui.Text(s.Text("summary")), Ui.Text("加点建议：" + s.Text("recommendation")), Ui.Button("选中简报", () => { selectedScenario = id; hub.Publish(new EntityChanged("coc7", "/coc7/scenarios", store.Peek("/coc7/scenarios")!)); status.Text = "已选择：" + s.Text("title"); }));
            if (s.Text("status") == "recruiting")
            {
                if (session.Current.User?.Id == s.Text("keeperId"))
                {
                    foreach (var p in s["participants"]?.AsArray().OfType<JsonObject>() ?? []) { var c = Items("/coc7/characters").FirstOrDefault(c => c.Text("id") == p.Text("characterId")); if (c is not null) panel.Children.Add(Ui.Button("审核 · " + p.Text("characterName"), () => Guard(async () => { var content = Ui.Stack(); CardSummary(c, content); var confirm = await new ContentDialog { XamlRoot = root.XamlRoot, Title = "审核角色卡", Content = new ScrollViewer { Content = content, MaxHeight = 480 }, PrimaryButtonText = "通过审核", CloseButtonText = "返回", DefaultButton = ContentDialogButton.Close }.ShowAsync(); if (confirm == ContentDialogResult.Primary) { await store.WriteAsync(HttpMethod.Post, "/coc7/scenarios/" + id + "/reviews/" + p.Text("userId"), Json.Object(new { characterId = c.Text("id"), cardVersion = c.Number("version"), decision = "approved" }), "/coc7/scenarios"); RenderCachedPage(); } }))); }
                    panel.Children.Add(Ui.WriteButton("开始调查", () => Guard(async () => { await store.WriteAsync(HttpMethod.Post, "/coc7/scenarios/" + id + "/start", new(), "/coc7/scenarios"); selectedScenario = id; Navigate("coc7.room"); })));
                }
                else
                {
                    var cards = Ui.Choice("参与调查的档案", Items("/coc7/characters").Where(c => c.Text("ownerId") == session.Current.User?.Id).Select(c => (c.Text("id"), c["profile"].Text("name"))), selectedCard); panel.Children.Add(cards); panel.Children.Add(Ui.WriteButton("报名调查", () => Guard(async () => { await store.WriteAsync(HttpMethod.Post, "/coc7/scenarios/" + id + "/join", Json.Object(new { characterId = cards.Selected() }), "/coc7/scenarios"); selectedScenario = id; RenderCachedPage(); })));
                }
            }
            if (s.Text("status") != "recruiting") panel.Children.Add(Ui.Button("进入现场", () => { selectedScenario = id; Navigate("coc7.room"); })); page.Children.Add(Ui.Panel(panel));
        }
    }
    private void MissionForm(bool coc)
    {
        page.Children.Clear(); var name = Ui.Field("任务／剧本名称"); var code = Ui.Field("任务代号"); var summary = Ui.Field("简介", multiline: true); var cap = Ui.Field("人数上限", "4"); var date = new CalendarDatePicker { Header = "开团日期", Date = DateTimeOffset.Now }; var time = new TimePicker { Header = "开团时间", ClockIdentifier = "24HourClock" }; var full = new CheckBox { Content = "人满就开（仍由守密人手动开始）" }; var buy = new CheckBox { Content = "允许购点卡" }; var points = Ui.Field("八项属性总点数上限", "400"); var recommend = Ui.Field("加点建议", multiline: true);
        var form = Ui.Stack(name, summary, cap, date, time); if (!coc) form.Children.Insert(0, code); if (coc) { form.Children.Add(full); form.Children.Add(buy); form.Children.Add(points); form.Children.Add(recommend); }
        form.Children.Add(Ui.WriteButton("发布", () => Guard(async () => { var scheduled = (date.Date ?? DateTimeOffset.Now).Date + time.Time; var body = coc ? Json.Object(new { title = name.Text, summary = summary.Text, capacity = int.Parse(cap.Text), startMode = full.IsChecked == true ? "when_full" : "scheduled", scheduledFor = new DateTimeOffset(scheduled).ToString("O"), pointBuy = buy.IsChecked == true, pointCap = buy.IsChecked == true ? (int?)int.Parse(points.Text) : null, recommendation = recommend.Text }) : Json.Object(new { code = code.Text, name = name.Text, summary = summary.Text, capacity = int.Parse(cap.Text), scheduledAt = new DateTimeOffset(scheduled).ToString("O"), type = "retrieval" }); var resource = coc ? "/coc7/scenarios" : "/missions"; await store.WriteAsync(HttpMethod.Post, resource, body, resource); RenderCachedPage(); })));
        page.Children.Add(Ui.Panel(form));
    }
    private async Task ReportForm(JsonObject mission)
    {
        var prefix = "/missions/" + mission.Text("id"); page.Children.Clear();
        if (session.Current.User?.Role == "gm")
        {
            var reports = (await store.ReadAsync(prefix + "/reports", true)).Value.AsArray();
            foreach (var r in reports.OfType<JsonObject>()) page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text(r.Text("playerName"), "TaSubtitle"), Ui.Text(r.Text("narrative")), Ui.Text("报告混沌 " + r.Number("reportedChaos")), Ui.WriteButton("批准报告", () => Guard(async () => { await store.WriteAsync(HttpMethod.Patch, prefix + "/reports/" + r.Text("playerId") + "/review", Json.Object(new { status = "approved", note = "已核对" })); await ReportForm(mission); })))));
            var finalOutcome = Ui.Choice("异常最终处置", [("captured", "已收容"), ("neutralized", "已消除"), ("escaped", "已逃逸"), ("other", "其他")]);
            var quality = Ui.Choice("报告质量", [("exemplary", "典范"), ("complete", "完整"), ("incomplete", "不完整")], "complete");
            var grade = Ui.Field("最终评级"); var looseEnds = Ui.Field("最终松散端", "0");
            page.Children.Add(Ui.Panel(Ui.Stack(finalOutcome, quality, grade, looseEnds, Ui.WriteButton("统一结算", () => Guard(async () => { if (!await Confirm("归档结算", "确认已审核全部报告，并按当前填写的结果统一结算？")) return; await store.WriteAsync(HttpMethod.Post, prefix + "/finalize", Json.Object(new { outcome = finalOutcome.Selected(), reportQuality = quality.Selected(), finalGrade = grade.Text, looseEnds = int.Parse(looseEnds.Text) }), "/missions"); RenderCachedPage(); }))))); return;
        }
        var outcome = Ui.Choice("异常处置", [("captured", "已收容"), ("neutralized", "已消除"), ("escaped", "已逃逸"), ("other", "其他")]); var alias = Ui.Field("异常代号"); var behavior = Ui.Field("异常行为", multiline: true); var focus = Ui.Field("焦点"); var domain = Ui.Field("域界"); var chaos = Ui.Field("自行计算的混沌池", "0"); var loose = Ui.Field("松散端", "0"); var narrative = Ui.Field("任务报告", multiline: true);
        page.Children.Add(Ui.Panel(Ui.Stack(outcome, alias, behavior, focus, domain, chaos, loose, narrative, Ui.WriteButton("提交报告", () => Guard(async () => { await store.WriteAsync(HttpMethod.Put, prefix + "/reports/me", Json.Object(new { outcome = outcome.Selected(), alias = alias.Text, behavior = behavior.Text, focus = focus.Text, domain = domain.Text, reportedChaos = int.Parse(chaos.Text), looseEnds = int.Parse(loose.Text), narrative = narrative.Text }), "/missions"); RenderCachedPage(); })))));
    }
    private void RenderNpcs()
    {
        if (session.Current.User?.Role != "gm") { page.Children.Add(Ui.Text("NPC 档案仅限本剧本守密人。")); return; }
        var chooser = Ui.Choice("剧本", Items("/coc7/scenarios").Where(s => s.Text("keeperId") == session.Current.User.Id).Select(s => (s.Text("id"), s.Text("title"))), selectedScenario); chooser.SelectionChanged += (_, _) => { selectedScenario = chooser.Selected(); _ = LoadAsync(); }; page.Children.Add(chooser);
        if (selectedScenario is null) return;
        foreach (var n in Items("/coc7/scenarios/" + selectedScenario + "/npcs")) page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text(n.Text("name"), "TaSubtitle"), Ui.Text("HP " + n.Number("hp") + " · SAN " + n.Number("san")), Ui.Text(n.Text("notes")))));
        var name = Ui.Field("NPC 姓名"); var hp = Ui.Field("生命", "10"); page.Children.Add(Ui.Panel(Ui.Stack(name, hp, Ui.WriteButton("加入 NPC", () => Guard(async () => { var prefix = "/coc7/scenarios/" + selectedScenario + "/npcs"; await store.WriteAsync(HttpMethod.Post, prefix, Json.Object(new { name = name.Text, hp = int.Parse(hp.Text) }), prefix); RenderCachedPage(); })))));
    }
}
