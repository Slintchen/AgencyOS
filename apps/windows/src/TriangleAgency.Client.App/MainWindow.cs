using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Windowing;
using Microsoft.Extensions.DependencyInjection;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;
using Windows.System;
namespace TriangleAgency.Client.App;

public sealed partial class MainWindow : Window
{
    private readonly ISessionStore session; private readonly IAuthService auth; private readonly ISettingsStore settings; private readonly WorkspaceStore store; private readonly IStateHub hub; private readonly WindowManager windows; private readonly ICatalogCache catalogs; private readonly IPollingScheduler polling; private readonly IRealtimeClient realtime; private readonly AnnouncementWatcher announcements;
    private readonly Grid root = new(); private readonly StackPanel navigation = new() { Spacing = 8, Margin = new Thickness(16) }; private readonly StackPanel page = new() { Spacing = 24, Margin = new Thickness(32), MaxWidth = 1440, HorizontalAlignment = HorizontalAlignment.Stretch };
    private readonly TextBlock heading = Ui.Text("连接分部终端", "TaTitle"); private readonly TextBlock status = Ui.Text("原生 Windows 终端 · v0.3.0", "TaCaption");
    private readonly IDisposable hubSubscription; private readonly DisplayAreaWatcher displayWatcher;
    private readonly OfflineSnapshotService snapshots;
    private CancellationTokenSource pageCancel = new(); private string route = "ta.dashboard";
    private string? selectedCard, selectedScenario, selectedMission, roomId, whisperPeer;
    private bool loading, dialogOpen, closing, collapsed;
    private Microsoft.UI.Dispatching.DispatcherQueueTimer? expiryTimer;
    public MainWindow(IServiceProvider services)
    {
        rooms = services.GetRequiredService<RoomSession>();
        recovery = services.GetRequiredService<RecoveryVault>();
        snapshots = services.GetRequiredService<OfflineSnapshotService>();
        session = services.GetRequiredService<ISessionStore>(); auth = services.GetRequiredService<IAuthService>(); settings = services.GetRequiredService<ISettingsStore>(); store = services.GetRequiredService<WorkspaceStore>(); hub = services.GetRequiredService<IStateHub>(); windows = (WindowManager)services.GetRequiredService<IWindowManager>(); catalogs = services.GetRequiredService<ICatalogCache>(); polling = services.GetRequiredService<IPollingScheduler>(); realtime = services.GetRequiredService<IRealtimeClient>(); announcements = services.GetRequiredService<AnnouncementWatcher>(); windows.Main = this;
        services.GetRequiredService<IToastBus>().Message += text => DispatcherQueue.TryEnqueue(() => status.Text = text);
        Ui.ActionFailed = PresentFailure;
        Ui.CanEdit = () => !store.IsReadOnly;
        Ui.CanWrite = () => !store.IsReadOnly && DateTimeOffset.UtcNow >= writeResume;
        Title = "AgencyOS · 三角机构";
        root.ColumnDefinitions.Add(new() { Width = new GridLength(224) }); root.ColumnDefinitions.Add(new()); root.RowDefinitions.Add(new() { Height = GridLength.Auto }); root.RowDefinitions.Add(new()); root.RowDefinitions.Add(new() { Height = GridLength.Auto });
        var navBorder = new Border { Background = Ui.Brush("TaChrome"), Child = new ScrollViewer { Content = navigation, HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled } }; Grid.SetRowSpan(navBorder, 3); root.Children.Add(navBorder);
        heading.Margin = new Thickness(32, 24, 32, 0); Grid.SetColumn(heading, 1); root.Children.Add(heading);
        var scroll = new ScrollViewer { Content = page }; Grid.SetColumn(scroll, 1); Grid.SetRow(scroll, 1); root.Children.Add(scroll);
        status.Margin = new Thickness(32, 8, 32, 16); Grid.SetColumn(status, 1); Grid.SetRow(status, 2); root.Children.Add(status); Content = root; ApplyAppearance();
        WindowPosition.Restore(this, settings.Current.Layouts?.FirstOrDefault(p => p.SurfaceId == "main"), (1280, 800));
        AppWindow.Changed += (_, _) => windows.ScheduleLayout();
        EventHandler<object>? firstFrame = null; firstFrame = (_, _) => { CompositionTarget.Rendering -= firstFrame; Diagnostics.Ready("shell-first-frame-ms"); }; CompositionTarget.Rendering += firstFrame;
        hubSubscription = hub.Subscribe<HubEvent>(DispatcherQueue, OnEvent);
        expiryTimer = DispatcherQueue.CreateTimer(); expiryTimer.Interval = TimeSpan.FromSeconds(1); expiryTimer.Tick += (_, _) => { store.ExpireOffline(); if (session.Current.IsAuthenticated && session.Current.ExpiresAt <= DateTimeOffset.UtcNow) _ = Guard(() => auth.LogoutAsync(true)); }; expiryTimer.Start();
        displayWatcher = DisplayArea.CreateWatcher(); displayWatcher.Removed += (_, _) => DispatcherQueue.TryEnqueue(windows.RehomeAll); displayWatcher.Updated += (_, _) => DispatcherQueue.TryEnqueue(windows.RehomeAll); displayWatcher.Start(); AppWindow.Closing += OnClosing;
        Activated += (_, args) => polling.SetAppVisibility(args.WindowActivationState != WindowActivationState.Deactivated);
        Closed += (_, _) => { pageCancel.Cancel(); expiryTimer?.Stop(); rateTimer?.Stop(); hubSubscription.Dispose(); displayWatcher.Stop(); announcements.Stop(); polling.StopPolling(); windows.CloseAll(); Application.Current.Exit(); };
        AddKey(VirtualKey.B, VirtualKeyModifiers.Control, () => { collapsed = !collapsed; root.ColumnDefinitions[0].Width = new GridLength(collapsed ? 56 : 224); BuildNav(); }); AddKey((VirtualKey)0xBC, VirtualKeyModifiers.Control, () => Navigate("settings")); AddKey(VirtualKey.F5, VirtualKeyModifiers.None, () => _ = Guard(RefreshAsync));
        AddKey(VirtualKey.D, VirtualKeyModifiers.Control | VirtualKeyModifiers.Shift, () => _ = Guard(async () => await windows.DetachAsync(DefaultSurface(), selectedCard)));
        for (var n = 0; n < 5; n++) { var index = n; AddKey((VirtualKey)((int)VirtualKey.Number1 + index), VirtualKeyModifiers.Control, () => { var keys = NavigationKeys().ToArray(); if (index < keys.Length) Navigate(keys[index]); }); }
        BuildNav(); _ = StartupAsync();
    }
    private void AddKey(VirtualKey key, VirtualKeyModifiers modifiers, Action action) { var a = new KeyboardAccelerator { Key = key, Modifiers = modifiers }; a.Invoked += (_, e) => { action(); e.Handled = true; }; root.KeyboardAcceleratorPlacementMode = KeyboardAcceleratorPlacementMode.Hidden; root.KeyboardAccelerators.Add(a); }
    private void ApplyAppearance() { Ui.CurrentTheme = settings.Current.Theme; root.RequestedTheme = Ui.Theme(settings.Current.Theme); if (settings.Current.Transparency && !new Windows.UI.ViewManagement.AccessibilitySettings().HighContrast && Microsoft.UI.Composition.SystemBackdrops.MicaController.IsSupported()) SystemBackdrop = new MicaBackdrop(); else SystemBackdrop = null; ApplyWindowBackground(); windows.ApplyTheme(); BuildNav(); }
    private IEnumerable<string> NavigationKeys() => session.Current.Module == "ta" ? ["ta.dashboard", "ta.character", "ta.missions", "ta.room"] : session.Current.User?.Role == "gm" ? ["coc7.scenarios", "coc7.characters", "coc7.room", "coc7.npcs"] : ["coc7.scenarios", "coc7.characters", "coc7.room"];
    private void BuildNav()
    {
        navigation.Children.Clear(); var brand = Ui.Text(collapsed ? "▲" : "▲ AGENCY OS\n\nFIELD TERMINAL", "TaSubtitle"); brand.Foreground = Ui.Brush("TaChromeText"); navigation.Children.Add(brand);
        foreach (var key in NavigationKeys().Concat(["mail", "announcements", "recovery", "settings"])) { var label = Ui.Text(collapsed ? "·" : Routes.Titles[key]); label.Foreground = Ui.Brush("TaChromeText"); var b = Ui.Button(Routes.Titles[key], () => Navigate(key)); b.Content = label; b.HorizontalAlignment = HorizontalAlignment.Stretch; b.HorizontalContentAlignment = HorizontalAlignment.Left; b.Foreground = Ui.Brush("TaChromeText"); b.Background = new SolidColorBrush(Microsoft.UI.Colors.Transparent); b.BorderThickness = new Thickness(key == route ? 2 : 0, 0, 0, 0); b.BorderBrush = Ui.Brush("TaRed"); ToolTipService.SetToolTip(b, Routes.Titles[key]); navigation.Children.Add(b); }
        navigation.Children.Add(Ui.Button(collapsed ? "⇄" : "切换规则模式", () => Guard(async () => { await FlushRecoveryAsync(); await windows.SaveLayoutAsync(); windows.CloseAll(); await rooms.ResetAsync(); session.SwitchModule(session.Current.Module == "ta" ? "coc7" : "ta"); await RestoreRecoveryAsync(); await settings.SaveAsync(s => s with { DefaultModule = session.Current.Module }); Navigate(session.Current.Module == "ta" ? "ta.dashboard" : "coc7.scenarios"); })));
        if (session.Current.IsAuthenticated) navigation.Children.Add(Ui.Button(collapsed ? "退出" : session.Current.User!.DisplayName + " · 注销", () => Guard(async () => await auth.LogoutAsync())));
    }
    private async Task StartupAsync() { page.Children.Add(Ui.Text("正在恢复终端会话…", "TaCaption")); await Guard(async () => { await auth.TryRestoreSessionAsync(); if (session.Current.IsAuthenticated) { await RestoreRecoveryAsync(); Navigate(session.Current.Offline ? session.Current.Module == "ta" ? "ta.character" : "coc7.characters" : session.Current.Module == "ta" ? "ta.dashboard" : "coc7.scenarios"); announcements.Start(); await windows.RestoreLayoutAsync(); } }); if (!session.Current.IsAuthenticated) RenderLogin(); }
    public void Navigate(string view, string? entity = null) { if (!Routes.IsAllowed(view)) return; if (view == "coc7.characters" && entity is not null) selectedCard = entity; if (view.EndsWith(".room") && rooms.Current is { } activeRoom && activeRoom.Module == session.Current.Module) { if (activeRoom.Module == "coc7") selectedScenario = activeRoom.Id; else { roomId = activeRoom.Id; selectedMission = activeRoom.MissionId; } } if (!view.EndsWith(".room")) _ = Guard(() => rooms.ReleaseAsync("main")); pageCancel.Cancel(); pageCancel.Dispose(); pageCancel = new(); route = view; heading.Text = Routes.Titles[view]; BuildNav(); _ = LoadAsync(); }
    private async Task Guard(Func<Task> action)
    {
        try { await action(); }
        catch (OperationCanceledException) { }
        catch (Exception e) when (e is not OutOfMemoryException) { PresentFailure(e); }
    }
    private void OnEvent(HubEvent evt)
    {
        if (evt is SessionChanged) { BuildNav(); if (!session.Current.IsAuthenticated) { recoveryTimer?.Stop(); characterDrafts.Clear(); agentDrafts.Clear(); pendingRoomOperations.Clear(); drafts.Clear(); formDrafts.Clear(); store.Clear(); announcements.Stop(); _ = rooms.ResetAsync(); windows.CloseAll(clear: true); selectedAgent = selectedCard = selectedScenario = selectedMission = roomId = whisperPeer = null; RenderLogin(); } }
        else if (evt is PendingAnnouncementsChangedEvent pending) _ = Guard(() => ShowAnnouncementAsync(pending.Announcements));
        else if (evt is ConnectivityChanged link) { status.Text = link.State == "Online" ? "实时同步已连接" : "离线或档案不可用 · 请勿重复提交尚未确认的操作。"; SetWriteAvailability(page); }
        else if (evt is EntityChanged change && !loading && route.EndsWith(".room")) UpdateRoom(change.Resource);
        else if (evt is SurfaceStateChanged or CacheExpired) RenderCachedPage();
    }
    private async void OnClosing(AppWindow sender, AppWindowClosingEventArgs args) { if (closing) return; args.Cancel = true; await Guard(async () => { await FlushRecoveryAsync(); if ((drafts.Values.Any(v => !string.IsNullOrWhiteSpace(v)) || characterDrafts.Values.Any(d => d.Dirty) || agentDrafts.Values.Any(d => d.Dirty) || formDrafts.Values.Any(f => f.Count > 0)) && !await Confirm("关闭终端？", "未发送消息与未保存资料已加密保留，下次登录可在恢复中心继续。关闭不会替你提交。")) return; closing = true; await windows.SaveLayoutAsync(); windows.CloseAll(); Close(); }); }
    private async Task<bool> Confirm(string title, string text) { if (dialogOpen) return false; dialogOpen = true; try { return await new ContentDialog { XamlRoot = root.XamlRoot, Title = title, Content = text, PrimaryButtonText = "确认", CloseButtonText = "取消", DefaultButton = ContentDialogButton.Close }.ShowAsync() == ContentDialogResult.Primary; } finally { dialogOpen = false; } }
    private async Task ShowAnnouncementAsync(JsonObject[] values)
    {
        if (dialogOpen || !session.Current.IsAuthenticated) return;
        foreach (var n in values) { dialogOpen = true; try { var result = await new ContentDialog { XamlRoot = root.XamlRoot, Title = "重要公告 · " + n.Text("title"), Content = new ScrollViewer { Content = Ui.Text(n.Text("content")), MaxHeight = 480 }, PrimaryButtonText = "我已了解", DefaultButton = ContentDialogButton.Primary }.ShowAsync(); if (result != ContentDialogResult.Primary) break; await store.WriteAsync(HttpMethod.Post, "/announcements/" + n.Text("id") + "/acknowledge", new()); } finally { dialogOpen = false; } }
    }
    private string DefaultSurface() => route switch { "coc7.characters" => "coc7.character.sheet", "coc7.room" => "coc7.room.stream", "coc7.scenarios" => "coc7.scenario.brief", "ta.character" => "ta.character.sheet", "ta.room" => "ta.room.stream", _ => "ta.missions.board" };
}
