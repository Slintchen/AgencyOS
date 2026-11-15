using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;
namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private void RenderMissions()
    {
        AddSurfaceButton("ta.missions.board"); if (SurfaceSlot(page, "ta.missions.board")) return; if (session.Current.User?.Role == "gm") page.Children.Add(Ui.Button("发布任务", () => MissionForm(false)));
        foreach (var m in Items("/missions"))
        {
            var id = m.Text("id"); var panel = Ui.Stack(Ui.Text(m.Text("code") + " · " + m.Text("name"), "TaSubtitle"), Ui.Text(Status(m.Text("status")) + " · " + m.Text("scheduledAt"), "TaCaption"), Ui.Text(m.Text("summary")));
            if (m.Text("status") == "published") { var gm = session.Current.User?.Role == "gm"; var joined = m["joined"]?.GetValue<bool>() == true; panel.Children.Add(Ui.WriteButton(gm ? "开始任务" : joined ? "退出任务" : "领取任务", () => Guard(async () => { await store.WriteAsync(HttpMethod.Post, "/missions/" + id + (gm ? "/start" : joined ? "/leave" : "/join"), new(), "/missions"); RenderCachedPage(); }))); if (gm) panel.Children.Add(Ui.Button("编辑任务", () => MissionForm(false, m))); }
            if (m.Text("roomId").Length > 0) panel.Children.Add(Ui.Button("进入外勤", () => Guard(() => EnterRoomAsync(new("ta", m.Text("roomId"), id)))));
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
                    foreach (var p in s["participants"]?.AsArray().OfType<JsonObject>() ?? []) { var c = Items("/coc7/characters").FirstOrDefault(c => c.Text("id") == p.Text("characterId")); if (c is not null) panel.Children.Add(Ui.Button("审核 · " + p.Text("characterName") + " · " + p["review"].Text("status"), () => Guard(() => ReviewInvestigator(s, p, c)))); }
                    panel.Children.Add(Ui.Button("编辑剧本", () => MissionForm(true, s)));
                    panel.Children.Add(Ui.WriteButton("开始调查", () => Guard(async () => { await store.WriteAsync(HttpMethod.Post, "/coc7/scenarios/" + id + "/start", new(), "/coc7/scenarios"); await EnterRoomAsync(new("coc7", id)); }), () => s["canStart"]?.GetValue<bool>() == true));
                }
                else
                {
                    var joined = s["participants"]?.AsArray().OfType<JsonObject>().Any(p => p.Text("userId") == session.Current.User?.Id) == true;
                    var cards = Ui.Choice("参与调查的档案", Items("/coc7/characters").Where(c => c.Text("ownerId") == session.Current.User?.Id).Select(c => (c.Text("id"), c["profile"].Text("name"))), selectedCard); panel.Children.Add(cards); panel.Children.Add(Ui.WriteButton(joined ? "退出调查" : "报名调查", () => Guard(async () => { await store.WriteAsync(HttpMethod.Post, "/coc7/scenarios/" + id + (joined ? "/leave" : "/join"), joined ? new() : Json.Object(new { characterId = cards.Selected() }), "/coc7/scenarios"); await store.ReadAsync("/coc7/characters", true); selectedScenario = id; RenderCachedPage(); })));
                }
            }
            if (s.Text("status") != "recruiting") panel.Children.Add(Ui.Button("进入现场", () => Guard(() => EnterRoomAsync(new("coc7", id))))); page.Children.Add(Ui.Panel(panel));
        }
    }
    private void MissionForm(bool coc, JsonObject? current = null)
    {
        page.Children.Clear(); var key = (coc ? "coc7.scenario:" : "ta.mission:") + (current?.Text("id") ?? "new"); var values = Form(key); if (current is not null && coc) values["version"] ??= current.Number("version");
        var name = FormField(key, "name", "任务／剧本名称", current.Text(coc ? "title" : "name")); var code = FormField(key, "code", "任务代号", current.Text("code")); var summary = FormField(key, "summary", "简介", current.Text("summary"), true); var cap = FormField(key, "capacity", "人数上限", current?.Number("capacity", 4).ToString() ?? "4");
        var initialDate = DateTimeOffset.TryParse(values.Text("date", current.Text(coc ? "scheduledFor" : "scheduledAt")), out var parsedDate) ? parsedDate.ToLocalTime() : DateTimeOffset.Now;
        var date = new CalendarDatePicker { Header = "开团日期", Date = initialDate }; var time = new TimePicker { Header = "开团时间", ClockIdentifier = "24HourClock", Time = TimeSpan.TryParse(values.Text("time"), out var savedTime) ? savedTime : initialDate.TimeOfDay };
        date.DateChanged += (_, _) => { values["date"] = date.Date?.ToString("O"); ScheduleRecovery(); }; time.TimeChanged += (_, _) => { values["time"] = time.Time.ToString("c"); ScheduleRecovery(); };
        var mode = FormChoice(key, "startMode", "开场安排", [("scheduled", "按时间安排（手动开场）"), ("when_full", "人满就开（仍需手动开场）")], current.Text("startMode", "scheduled"));
        var buy = FormChoice(key, "pointBuy", "购点卡", [("false", "只接受随机属性卡"), ("true", "允许购点卡")], current?["pointBuy"]?.ToString().ToLowerInvariant() ?? "false");
        var points = FormField(key, "pointCap", "八项属性总点数上限", current?.Number("pointCap", 400).ToString() ?? "400"); var recommend = FormField(key, "recommendation", "加点建议", current.Text("recommendation"), true); var era = FormField(key, "era", "时代", current.Text("era", "1920年代")); var notes = FormField(key, "notes", "总经理／守密人私密备注", current.Text(coc ? "keeperNotes" : "gmNotes"), true);
        var type = FormChoice(key, "type", "任务类型", [("retrieval", "异常收容"), ("cleanup", "清理"), ("disruption", "市场扰动")], current.Text("type", "retrieval"));
        var form = Ui.Stack(name, summary, cap, date, time, notes); if (!coc) { form.Children.Insert(0, code); form.Children.Add(type); } else { form.Children.Add(mode); form.Children.Add(buy); form.Children.Add(points); form.Children.Add(recommend); form.Children.Add(era); }
        form.Children.Add(Ui.WriteButton(current is null ? "发布" : "保存修改", () => Guard(async () => { if (date.Date is null && (!coc || mode.Selected() == "scheduled")) throw new InvalidOperationException("请选择开团日期。"); var scheduled = (date.Date ?? DateTimeOffset.Now).Date + time.Time; var body = coc ? Json.Object(new { title = name.Text, summary = summary.Text, capacity = int.Parse(cap.Text), startMode = mode.Selected(), scheduledFor = mode.Selected() == "when_full" ? null : new DateTimeOffset(scheduled).ToString("O"), pointBuy = buy.Selected() == "true", pointCap = buy.Selected() == "true" ? (int?)int.Parse(points.Text) : null, recommendation = recommend.Text, era = era.Text, keeperNotes = notes.Text }) : Json.Object(new { code = code.Text, name = name.Text, summary = summary.Text, capacity = int.Parse(cap.Text), scheduledAt = new DateTimeOffset(scheduled).ToString("O"), type = type.Selected(), gmNotes = notes.Text }); var resource = coc ? "/coc7/scenarios" : "/missions"; if (current is not null && coc) body["version"] = values.Number("version", current.Number("version")); await store.WriteAsync(current is null ? HttpMethod.Post : HttpMethod.Patch, resource + (current is null ? "" : "/" + current.Text("id")), body, resource); await CompleteFormAsync(key); RenderCachedPage(); })));
        page.Children.Add(Ui.Panel(form));
    }
    private async Task ReportForm(JsonObject mission)
    {
        var prefix = "/missions/" + mission.Text("id"); var formKey = "ta.report:" + mission.Text("id"); page.Children.Clear();
        if (session.Current.User?.Role == "gm")
        {
            var reports = (await store.ReadAsync(prefix + "/reports", true)).Value.AsArray();
            var awardFields = new Dictionary<string, Dictionary<string, TextBox>>();
            foreach (var r in reports.OfType<JsonObject>())
            {
                var note = FormField(formKey, "review-" + r.Text("playerId"), "审核意见", r.Text("reviewNote"), true);
                var review = Ui.Stack(Ui.Text(r.Text("playerName") + " · " + r.Text("reviewStatus"), "TaSubtitle"), Ui.Text(r.Text("narrative")), Ui.Text("报告混沌 " + r.Number("reportedChaos") + " · 松散端 " + r.Number("looseEnds")));
                foreach (var (key, label) in new[] { ("alias", "异常代号"), ("behavior", "行为"), ("focus", "焦点"), ("domain", "域界"), ("outcome", "处置") }) review.Children.Add(Ui.Text(label + "：" + r.Text(key), "TaCaption"));
                review.Children.Add(note); foreach (var (decision, label) in new[] { ("approved", "批准报告"), ("changes_requested", "退回补充") }) review.Children.Add(Ui.WriteButton(label, () => Guard(async () => { await store.WriteAsync(HttpMethod.Patch, prefix + "/reports/" + r.Text("playerId") + "/review", Json.Object(new { status = decision, note = note.Text })); await ReportForm(mission); })));
                var fields = new Dictionary<string, TextBox>(); foreach (var (key, label) in TrackNames.Concat([("commendations", "额外嘉奖"), ("demerits", "额外处分")])) { var field = FormField(formKey, r.Text("playerId") + ":" + key, key is "commendations" or "demerits" ? label : label + "奖励成长", "0"); fields[key] = field; review.Children.Add(field); } awardFields[r.Text("playerId")] = fields;
                review.Children.Add(Ui.Text("结算奖励成长不会划去其他两条轨道的格子。", "TaCaption")); page.Children.Add(Ui.Panel(review));
            }
            var finalOutcome = FormChoice(formKey, "finalOutcome", "异常最终处置", [("captured", "已收容"), ("neutralized", "已消除"), ("escaped", "已逃逸"), ("other", "其他")], "captured");
            var quality = FormChoice(formKey, "quality", "报告质量", [("exemplary", "典范"), ("complete", "完整"), ("incomplete", "不完整")], "complete");
            var grade = FormField(formKey, "grade", "最终评级"); var looseEnds = FormField(formKey, "finalLooseEnds", "最终松散端", "0");
            page.Children.Add(Ui.Panel(Ui.Stack(finalOutcome, quality, grade, looseEnds, Ui.WriteButton("统一结算", () => Guard(async () => { if (!await Confirm("归档结算", "确认已审核全部报告，并按当前填写的结果统一结算？")) return; var awards = awardFields.Select(p => new { playerId = p.Key, commendations = int.Parse(p.Value["commendations"].Text), demerits = int.Parse(p.Value["demerits"].Text), growth = TrackNames.ToDictionary(t => t.Item1, t => int.Parse(p.Value[t.Item1].Text)) }).ToArray(); await store.WriteAsync(HttpMethod.Post, prefix + "/finalize", Json.Object(new { outcome = finalOutcome.Selected(), reportQuality = quality.Selected(), finalGrade = grade.Text, looseEnds = int.Parse(looseEnds.Text), additionalAwards = awards }), "/missions"); await CompleteFormAsync(formKey); RenderCachedPage(); }))))); return;
        }
        var previous = (await store.ReadAsync(prefix + "/reports", true)).Value.AsArray().OfType<JsonObject>().FirstOrDefault();
        var otherOutcome = FormField(formKey, "otherOutcome", "其他处置说明", previous.Text("otherOutcome"), true);
        var outcome = FormChoice(formKey, "outcome", "异常处置", [("captured", "已收容"), ("neutralized", "已消除"), ("escaped", "已逃逸"), ("other", "其他")], previous.Text("outcome", "captured")); var alias = FormField(formKey, "alias", "异常代号", previous.Text("alias")); var behavior = FormField(formKey, "behavior", "异常行为", previous.Text("behavior"), true); var focus = FormField(formKey, "focus", "焦点", previous.Text("focus")); var domain = FormField(formKey, "domain", "域界", previous.Text("domain")); var chaos = FormField(formKey, "chaos", "自行计算的混沌池", previous?.Number("reportedChaos").ToString() ?? "0"); var loose = FormField(formKey, "loose", "松散端", previous?.Number("looseEnds").ToString() ?? "0"); var narrative = FormField(formKey, "narrative", "任务报告", previous.Text("narrative"), true); var objectives = FormField(formKey, "objectives", "达成目标（每行一项）", string.Join("\n", previous?["objectives"]?.AsArray().Select(v => v!.ToString()) ?? []), true);
        page.Children.Add(Ui.Panel(Ui.Stack(outcome, otherOutcome, alias, behavior, focus, domain, chaos, loose, narrative, objectives, Ui.WriteButton("提交报告", () => Guard(async () => { var body = Json.Object(new { otherOutcome = otherOutcome.Text, outcome = outcome.Selected(), alias = alias.Text, behavior = behavior.Text, focus = focus.Text, domain = domain.Text, reportedChaos = int.Parse(chaos.Text), looseEnds = int.Parse(loose.Text), narrative = narrative.Text, objectives = objectives.Text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries) }); foreach (var extra in new[] { "looseEndEntries", "objectiveEntries" }) if (previous?[extra] is { } value) body[extra] = value.DeepClone(); await store.WriteAsync(HttpMethod.Put, prefix + "/reports/me", body, "/missions"); await CompleteFormAsync(formKey); RenderCachedPage(); })))));
    }
    private void RenderNpcs()
    {
        if (session.Current.User?.Role != "gm") { page.Children.Add(Ui.Text("NPC 档案仅限本剧本守密人。")); return; }
        var chooser = Ui.Choice("剧本", Items("/coc7/scenarios").Where(s => s.Text("keeperId") == session.Current.User.Id).Select(s => (s.Text("id"), s.Text("title"))), selectedScenario); chooser.SelectionChanged += (_, _) => { selectedScenario = chooser.Selected(); _ = LoadAsync(); }; page.Children.Add(chooser);
        if (selectedScenario is null) return;
        foreach (var n in Items("/coc7/scenarios/" + selectedScenario + "/npcs")) page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text(n.Text("name"), "TaSubtitle"), Ui.Text("HP " + n.Number("hp") + " · SAN " + n.Number("san")), Ui.Text(n.Text("notes")), Ui.Button("编辑 NPC", () => NpcEditor(n)), Section("NPC 行动", NpcRollControls(n)))));
        page.Children.Add(Ui.Button("新增 NPC", () => NpcEditor())); var imported = FormField("coc7.npc:" + selectedScenario + ":new", "importText", "粘贴剧本中的 NPC 资料", multiline: true);
        page.Children.Add(Section("从文本预览导入", Ui.Stack(imported, Ui.WriteButton("解析文本", () => Guard(async () => { var preview = await store.WriteAsync(HttpMethod.Post, "/coc7/scenarios/" + selectedScenario + "/npcs/import-text", Json.Object(new { text = imported.Text })); NpcEditor(imported: preview["draft"]!.AsObject()); page.Children.Insert(0, Ui.Text(string.Join("\n", preview["warnings"]?.AsArray().Select(w => w!.ToString()) ?? []), "TaCaption")); })))));
    }
}
