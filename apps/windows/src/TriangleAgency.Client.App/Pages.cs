using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;
namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private void RenderLogin()
    {
        page.Children.Clear(); heading.Text = "连接分部终端"; status.Text = "原生 Windows 终端 · v0.4.1";
        var module = Ui.Choice("规则模式", [("ta", "三角机构"), ("coc7", "直面深渊 · CoC7")], session.Current.Module);
        var server = Ui.Field("服务器", settings.Current.BaseUrl); var email = Ui.Field("员工邮箱");
        var password = new PasswordBox { Header = "密码" }; var remember = new CheckBox { Content = "记住登录（由 Windows 为当前用户加密）" }; var onboarding = new CheckBox { Content = "新员工入职" }; var displayName = Ui.Field("员工称呼"); displayName.Visibility = Visibility.Collapsed; onboarding.Click += (_, _) => displayName.Visibility = onboarding.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
        var box = Ui.Stack(Ui.Text("▲ AGENCY OS", "TaTitle"), Ui.Text("身份由机构服务器核验。总经理账号请直接登录；新员工入职只创建玩家账号。", "TaCaption"), module, onboarding, displayName, email, password, remember);
        box.Children.Add(Ui.Button("登录终端", () => Guard(async () =>
        {
            var address = ServerAddress.Normalize(server.Text); await settings.SaveAsync(s => s with { BaseUrl = address, DefaultModule = module.Selected() });
            session.Set(new(address, module.Selected()), null); if (onboarding.IsChecked == true) await auth.RegisterAsync(email.Text, displayName.Text, password.Password, remember.IsChecked == true); else await auth.LoginAsync(email.Text, password.Password, remember.IsChecked == true); password.Password = "";
            await RestoreRecoveryAsync(); announcements.Start(); Navigate(session.Current.Module == "ta" ? "ta.dashboard" : "coc7.scenarios"); await windows.RestoreLayoutAsync();
        })));
        box.Children.Add(new Expander { Header = "连接设置", Content = Ui.Stack(server, Ui.Button("保存连接地址", () => Guard(async () => { var address = ServerAddress.Normalize(server.Text); await settings.SaveAsync(s => s with { BaseUrl = address }); session.Set(new(address, module.Selected()), null); status.Text = "连接地址已保存。"; }))), HorizontalAlignment = HorizontalAlignment.Stretch });
        box.MaxWidth = 480; box.HorizontalAlignment = HorizontalAlignment.Center; page.Children.Add(Ui.Panel(box));
    }
    private void RenderSettings()
    {
        page.Children.Clear(); var theme = Ui.Choice("外观", [("Light", "浅色档案纸"), ("Dark", "夜间外勤"), ("Default", "跟随系统")], settings.Current.Theme);
        var transparency = new CheckBox { Content = "启用系统材质（系统支持时使用，正文保持实色）", IsChecked = settings.Current.Transparency };
        var layout = new CheckBox { Content = "记住下次窗口布局", IsChecked = settings.Current.RememberLayout };
        var reduce = new CheckBox { Content = "减少动效", IsChecked = settings.Current.ReduceMotion };
        var opacity = new Slider { Header = "背景可见度（正文面板保持实色）", Minimum = 0, Maximum = 0.5, Value = Math.Clamp(settings.Current.BackgroundOpacity, 0, 0.5), StepFrequency = 0.01 };
        page.Children.Add(Ui.Button("查看界面样式与状态预览", RenderGallery));
        page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text("终端偏好", "TaSubtitle"), theme, transparency, layout, reduce, Ui.Button("选择本机背景图片", () => Guard(ChooseBackgroundAsync)), Ui.Button("恢复默认背景", () => Guard(async () => { await settings.SaveAsync(s => s with { BackgroundFile = null }); ApplyAppearance(); })), opacity, Ui.Button("保存设置", () => Guard(async () => { await settings.SaveAsync(s => s with { Theme = theme.Selected(), Transparency = transparency.IsChecked == true, RememberLayout = layout.IsChecked == true, ReduceMotion = reduce.IsChecked == true, BackgroundOpacity = opacity.Value }); ApplyAppearance(); status.Text = "设置已保存。"; })), Ui.Button("重置所有窗口位置", () => Guard(async () => { await settings.SaveAsync(s => s with { Layouts = [] }); windows.RehomeAll(); WindowPosition.Restore(this, null, (1000, 720)); })), Ui.Text("Ctrl+1…5 切换页面 · Ctrl+B 折叠侧栏 · Ctrl+, 设置\nCtrl+Shift+D 分离当前面板 · F5 刷新 · Ctrl+W 关闭分离窗\n背景保存在本机，不会上传。页面布局固定。", "TaCaption"))));
    }
    private async Task LoadAsync()
    {
        if (!session.Current.IsAuthenticated && route != "settings") { RenderLogin(); return; }
        if (route == "settings") { RenderSettings(); return; }
        if (route == "recovery") { await Guard(RenderRecoveryAsync); return; }
        var ct = pageCancel.Token; loading = true; page.Children.Clear(); page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text("正在读取分部档案…", "TaCaption"), new ProgressBar { IsIndeterminate = !settings.Current.ReduceMotion, Value = 0 })));
        try
        {
            if (route == "ta.dashboard") await store.ReadAsync("/dashboard", ct: ct);
            if (route == "mail") { await store.ReadAsync("/mail/contacts", ct: ct); await store.ReadAsync("/mail?box=" + mailBox + "&offset=" + communicationOffset, true, ct); }
            if (route == "announcements") await store.ReadAsync("/announcements?offset=" + communicationOffset, true, ct);
            if (route == "ta.character") { taCatalog = await catalogs.GetTaCatalogAsync(ct: ct); await store.ReadAsync(session.Current.User?.Role == "gm" ? "/gm/characters" : "/characters/me", ct: ct); }
            if (route == "ta.missions" || route == "ta.room") await store.ReadAsync("/missions", ct: ct);
            if (route == "ta.room" && session.Current.User?.Role == "player") await store.ReadAsync("/characters/me", ct: ct);
            if (route.StartsWith("coc7.")) { cocCatalog = await catalogs.GetCoc7CatalogAsync(ct: ct); await store.ReadAsync("/coc7/characters", ct: ct); await store.ReadAsync("/coc7/scenarios", ct: ct); }
            if (route == "coc7.npcs") { var owned = Items("/coc7/scenarios").Where(s => s.Text("keeperId") == session.Current.User?.Id).ToArray(); if (!owned.Any(s => s.Text("id") == selectedScenario)) selectedScenario = owned.FirstOrDefault()?.Text("id"); if (selectedScenario is not null) await store.ReadAsync("/coc7/scenarios/" + selectedScenario + "/npcs", ct: ct); }
            if (route == "ta.room" && roomId is not null) { await rooms.AcquireAsync("main", new("ta", roomId, selectedMission)); await store.ReadAsync("/rooms/" + roomId, ct: ct); await store.ReadAsync("/rooms/" + roomId + "/messages", ct: ct); }
            if (route == "coc7.room" && selectedScenario is not null) { await rooms.AcquireAsync("main", new("coc7", selectedScenario)); await store.ReadAsync("/coc7/scenarios/" + selectedScenario + "/room", ct: ct); await store.ReadAsync("/coc7/scenarios/" + selectedScenario + "/messages", ct: ct); await store.ReadAsync("/coc7/scenarios/" + selectedScenario + "/whispers/peers", ct: ct); await store.LoadCocPlayAsync("/coc7/scenarios/" + selectedScenario, CocKeeper("/coc7/scenarios/" + selectedScenario), ct); }
            ct.ThrowIfCancellationRequested(); RenderCachedPage(); RecordDataReady(); status.Text = store.IsReadOnly ? "离线 · 只读快照。恢复连接后刷新即可继续。" : "档案已同步 · " + DateTime.Now.ToString("HH:mm:ss") + (auth.LegacyProtocol ? " · 旧版服务器，部分新功能可能不可用" : "");
            await snapshots.TrySyncAsync(ct);
        }
        catch (OperationCanceledException) { }
        catch (Exception e) when (e is not OutOfMemoryException) { if (!ct.IsCancellationRequested) { page.Children.Clear(); page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text("档案暂时无法读取", "TaSubtitle"), Ui.Text(e is AgencyApiException api ? api.Message : "请检查服务器地址和网络连接。"), Ui.Button("重试", () => Guard(RefreshAsync))))); PresentFailure(e); } }
        finally { if (ct == pageCancel.Token) loading = false; }
    }
    private async Task RefreshAsync() { if (session.Current.Offline || store.IsReadOnly) { await auth.RevalidateAsync(); store.MarkOnline(); } await LoadAsync(); }
    private JsonNode? Data(string path) => store.Peek(path)?.Value;
    private IEnumerable<JsonObject> Items(string path) => Data(path) is JsonArray a ? a.OfType<JsonObject>() : Data(path)?["items"]?.AsArray().OfType<JsonObject>() ?? [];
    private void RenderCachedPage()
    {
        if (!session.Current.IsAuthenticated) return;
        page.Children.Clear();
        switch (route)
        {
            case "ta.dashboard": RenderDashboard(); break;
            case "ta.character": RenderTaCharacter(); break;
            case "ta.missions": RenderMissions(); break;
            case "ta.room": case "coc7.room": RenderRoom(); break;
            case "coc7.scenarios": RenderScenarios(); break;
            case "coc7.characters": RenderCharacters(); break;
            case "coc7.npcs": RenderNpcs(); break;
            case "settings": RenderSettings(); break;
            case "recovery": _ = Guard(RenderRecoveryAsync); break;
            case "mail": RenderMail(); break;
            case "announcements": RenderAnnouncements(); break;
            default: page.Children.Add(Ui.Text("此档案服务安排在后续版本。")); break;
        }
        SetWriteAvailability(page);
        if (store.IsReadOnly) page.Children.Insert(0, new InfoBar { IsOpen = true, IsClosable = false, Severity = InfoBarSeverity.Warning, Title = "离线 · 只读快照", Message = "不能发送、掷骰或保存修改。恢复连接后请刷新；快照过期后不再显示。" });
    }
    public void SetWriteAvailability(UIElement element)
    {
        if (element is Button b && b.Tag as string == "requires-network") Ui.UpdateAvailability(b);
        if (element is Panel panel) foreach (var child in panel.Children) SetWriteAvailability(child);
        else if (element is Border { Child: { } child }) SetWriteAvailability(child);
        else if (element is ContentControl { Content: UIElement content }) SetWriteAvailability(content);
    }
    private void RenderDashboard()
    {
        var data = Data("/dashboard"); var stats = data?["stats"];
        var grid = new Grid { ColumnSpacing = 24 }; for (var n = 0; n < 4; n++) grid.ColumnDefinitions.Add(new());
        var keys = new[] { ("activeMissions", "进行中任务"), ("availableMissions", "招募任务"), ("pendingReports", "待交报告"), ("pendingAnnouncements", "待阅公告") };
        for (var n = 0; n < keys.Length; n++) { var tile = Ui.Panel(Ui.Stack(Ui.Text(keys[n].Item2, "TaCaption"), Ui.Text(stats.Number(keys[n].Item1).ToString(), "TaTitle"))); Grid.SetColumn(tile, n); grid.Children.Add(tile); }
        page.Children.Add(grid);
        page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text("分部摘要", "TaSubtitle"), Ui.Text("欢迎回来，" + session.Current.User?.DisplayName + "。"), Ui.Text("未读内部邮件：" + stats.Number("unreadMail")), Ui.Button("前往任务栏", () => Navigate("ta.missions")))));
        foreach (var n in data?["announcements"]?["items"]?.AsArray().OfType<JsonObject>() ?? []) page.Children.Add(Ui.Panel(Ui.Text((n.Text("level") == "important" ? "重要 · " : "公告 · ") + n.Text("title"))));
    }
    private void AddSurfaceButton(string surface, string? key = null) => page.Children.Add(Ui.Button("⧉ 在独立窗口中打开", () => Guard(async () => await windows.DetachAsync(surface, key))));
    public void RenderSurface(SurfaceHandle handle, StackPanel target, bool detached)
    {
        if (handle.SurfaceId == "coc7.character.sheet") { var c = Items("/coc7/characters").FirstOrDefault(c => c.Text("id") == handle.InstanceKey); if (c is not null) CardSummary(c, target); else target.Children.Add(Ui.Text("该档案暂无已授权快照，请在主窗打开。")); }
        else if (handle.SurfaceId == "ta.character.sheet") { var c = session.Current.User?.Role == "gm" ? Items("/gm/characters").FirstOrDefault(c => c.Text("id") == selectedAgent) : Data("/characters/me") as JsonObject; if (c is not null) TaSummary(c, target); }
        else if (handle.SurfaceId.EndsWith("stream")) { target.Children.Add(Ui.WriteButton("读取更早记录", () => Guard(() => store.LoadOlderAsync(RoomPrefix() + "/messages")))); var list = new ListView { Height = 420, SelectionMode = ListViewSelectionMode.None }; RefreshStream(list); target.Children.Add(list); }
        else if (handle.SurfaceId == "coc7.room.whispers") RenderWhisper(target, detached);
        else if (handle.SurfaceId == "coc7.scenario.brief") { var s = Items("/coc7/scenarios").FirstOrDefault(x => x.Text("id") == selectedScenario); target.Children.Add(Ui.Text(s?.Text("title") ?? "请在主窗选择剧本", "TaSubtitle")); target.Children.Add(Ui.Text(s?.Text("summary") ?? "")); }
        else if (handle.SurfaceId == "ta.missions.board") foreach (var m in Items("/missions")) target.Children.Add(Ui.Text(m.Text("name") + " · " + Status(m.Text("status"))));
        if (target.Children.Count == 0) target.Children.Add(Ui.Text("该档案柜暂无可读取的记录。"));
        SetWriteAvailability(target);
    }
    public bool SurfaceDependsOn(SurfaceHandle handle, string resource) => handle.SurfaceId switch
    {
        "coc7.character.sheet" => resource == "/coc7/characters",
        "ta.character.sheet" => resource is "/characters/me" or "/gm/characters",
        "coc7.scenario.brief" => resource == "/coc7/scenarios",
        "ta.missions.board" => resource == "/missions",
        "coc7.room.whispers" => resource.Contains("/whispers/", StringComparison.Ordinal) || resource == RoomPrefix() + "/combat",
        _ => resource == RoomPrefix() + "/messages"
    };
    public Task RefreshSurfaceAsync(SurfaceHandle handle) => store.ReadAsync(SurfaceResource(handle), true);
    public void RefreshStream(ListView list) => RenderMessages(list, RoomPrefix() + "/messages", session.Current.Module == "coc7");
    private string SurfaceResource(SurfaceHandle handle) => handle.SurfaceId switch
    {
        "coc7.character.sheet" => "/coc7/characters",
        "ta.character.sheet" => session.Current.User?.Role == "gm" ? "/gm/characters" : "/characters/me",
        "coc7.scenario.brief" => "/coc7/scenarios",
        "ta.missions.board" => "/missions",
        "coc7.room.whispers" => RoomPrefix() + "/whispers/" + whisperPeer + "/messages",
        _ => RoomPrefix() + "/messages"
    };
    public string SurfaceStatus(SurfaceHandle handle)
    {
        var cached = store.Peek(SurfaceResource(handle));
        var version = handle.SurfaceId == "coc7.character.sheet" ? Items("/coc7/characters").FirstOrDefault(c => c.Text("id") == handle.InstanceKey)?.Number("version") : null;
        return cached is null ? "尚无可读取的已授权记录" : (store.IsReadOnly ? "离线 · 只读快照 " : "已同步 ") + cached.SavedAt.ToLocalTime().ToString("HH:mm:ss") + (version is null ? "" : " · v" + version);
    }
    public string SurfaceTitle(SurfaceHandle handle, string fallback) => handle.SurfaceId == "coc7.character.sheet" ? Items("/coc7/characters").FirstOrDefault(c => c.Text("id") == handle.InstanceKey)?["profile"].Text("name", fallback) ?? fallback : handle.SurfaceId == "ta.character.sheet" ? (session.Current.User?.Role == "gm" ? Items("/gm/characters").FirstOrDefault(c => c.Text("id") == selectedAgent) : Data("/characters/me"))?.Text("name", fallback) ?? fallback : fallback;
    private static string Status(string status) => status switch { "active" => "进行中", "published" or "recruiting" => "招募中", "awaiting_reports" => "等待报告", "completed" => "已归档", _ => status };
}
