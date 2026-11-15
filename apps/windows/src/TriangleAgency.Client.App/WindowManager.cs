using Microsoft.UI;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using TriangleAgency.Client.Core;
using Windows.Graphics;
namespace TriangleAgency.Client.App;

public interface IWindowManager
{
    Task<SurfaceHandle> DetachAsync(string surfaceId, string? instanceKey);
    Task DockAsync(SurfaceHandle h); void SetTopmost(SurfaceHandle h, bool on); void Focus(SurfaceHandle h);
    IReadOnlyList<SurfaceHandle> Open { get; }
    Task SaveLayoutAsync(); Task RestoreLayoutAsync();
}
public interface IToastBus { event Action<string>? Message; void Show(string text); }
public sealed class ToastBus : IToastBus { public event Action<string>? Message; public void Show(string text) => Message?.Invoke(text); }

public sealed class WindowManager(ISurfaceRegistry registry, ISessionStore session, ISettingsStore settings, IStateHub hub, WorkspaceStore store, IToastBus toast, RoomSession rooms) : IWindowManager
{
    private readonly Dictionary<SurfaceHandle, DetachedWindow> windows = new();
    private readonly Dictionary<SurfaceHandle, WindowPlacement> placements = new();
    private Microsoft.UI.Dispatching.DispatcherQueueTimer? layoutTimer;
    private Microsoft.UI.Dispatching.DispatcherQueueTimer? cardsTimer;
    private bool refreshingCards, suppressLayout;
    public MainWindow? Main { get; set; }
    public IReadOnlyList<SurfaceHandle> Open => windows.Keys.ToArray();
    public async Task<SurfaceHandle> DetachAsync(string surfaceId, string? instanceKey)
    {
        if (!session.Current.IsAuthenticated) throw new InvalidOperationException("请先登录");
        if (!surfaceId.StartsWith(session.Current.Module + ".", StringComparison.Ordinal)) throw new InvalidOperationException("请先切换至该面板所属的规则模式。");
        var (d, t) = registry.Resolve(surfaceId);
        if (!registry.CanDetach(surfaceId, session.Current.User!.Role)) throw new InvalidOperationException("无权查看此面板");
        var key = d.Policy == DetachPolicy.SingleInstance ? null : instanceKey;
        if (d.Policy == DetachPolicy.MultiInstance && string.IsNullOrEmpty(key)) throw new InvalidOperationException("请先选择一张角色卡");
        var handle = new SurfaceHandle(surfaceId, key);
        if (windows.TryGetValue(handle, out var opened)) { opened.Activate(); return handle; }
        if (windows.Keys.Count(h => h.SurfaceId == surfaceId) >= t.MaxInstances) throw new InvalidOperationException($"最多同时弹出 {t.MaxInstances} 张该类档案");
        await Main!.PrepareSurfaceAsync(handle);
        var win = new DetachedWindow(handle, d, t, this, session, hub, store, settings, Main!);
        windows.Add(handle, win);
        StartCardsTimer();
        win.AppWindow.Changed += (_, _) => ScheduleLayout();
        win.Closed += async (_, _) => { var persistLayout = !suppressLayout; Capture(handle, win); windows.Remove(handle); if (surfaceId.Contains(".room.", StringComparison.Ordinal)) try { await rooms.ReleaseAsync("surface:" + surfaceId); } catch (Exception e) when (e is HttpRequestException or OperationCanceledException) { toast.Show("通讯正在结束。" ); } hub.Publish(new SurfaceStateChanged(surfaceId, key, "Docked")); if (persistLayout) ScheduleLayout(); };
        var saved = settings.Current.RememberLayout ? settings.Current.Layouts?.FirstOrDefault(p => p.SurfaceId == surfaceId && p.Key == key) : null;
        WindowPosition.Restore(win, saved, d.MinSize, windows.Count - 1); win.SyncTopmost(); win.Activate();
        hub.Publish(new SurfaceStateChanged(surfaceId, key, "Detached")); return handle;
    }
    public async Task DockAsync(SurfaceHandle h)
    {
        if (windows.TryGetValue(h, out var w)) { Capture(h, w); w.Close(); }
        Main?.Navigate(registry.Resolve(h.SurfaceId).D.ViewKey, h.InstanceKey); Main?.Activate(); await SaveLayoutAsync();
    }
    public void SetTopmost(SurfaceHandle h, bool on) { if (windows.TryGetValue(h, out var w) && w.AppWindow.Presenter is OverlappedPresenter p) p.IsAlwaysOnTop = on; ScheduleLayout(); }
    public void Focus(SurfaceHandle h) { if (windows.TryGetValue(h, out var w)) w.Activate(); }
    private void Capture(SurfaceHandle h, Window w) => placements[h] = WindowPosition.Capture(w, h);
    public async Task SaveLayoutAsync()
    {
        layoutTimer?.Stop();
        foreach (var entry in windows) Capture(entry.Key, entry.Value);
        if (Main is not null) placements[new("main", null)] = WindowPosition.Capture(Main, new("main", null));
        await settings.SaveAsync(s => s with { Layouts = (s.Layouts ?? []).Where(old => !placements.ContainsKey(new(old.SurfaceId, old.Key))).Concat(placements.Values).ToArray(), OpenSurfaces = Open.ToArray(), LayoutAccount = session.Current.User?.Id, LayoutServer = session.Current.BaseUrl, LastRoom = rooms.Current });
    }
    public async Task RestoreLayoutAsync()
    {
        if (!settings.Current.RememberLayout || settings.Current.LayoutAccount != session.Current.User?.Id || settings.Current.LayoutServer != session.Current.BaseUrl) return;
        foreach (var saved in settings.Current.Layouts ?? [])
        {
            if (!(settings.Current.OpenSurfaces ?? []).Contains(new SurfaceHandle(saved.SurfaceId, saved.Key))) continue;
            if (!saved.SurfaceId.StartsWith(session.Current.Module + ".")) continue;
            try { await DetachAsync(saved.SurfaceId, saved.Key); } catch (Exception e) when (e is not OutOfMemoryException) { toast.Show("部分分离窗口暂时无法恢复，请重新打开。"); }
        }
    }
    public void CloseAll(bool clear = false)
    {
        layoutTimer?.Stop(); suppressLayout = true;
        try { foreach (var w in windows.Values.ToArray()) w.Close(); } finally { suppressLayout = false; }
        if (clear) { placements.Clear(); layoutTimer?.Stop(); }
    }
    public void RehomeAll() { foreach (var w in windows.Values) WindowPosition.Clamp(w); if (Main is not null) WindowPosition.Clamp(Main); }
    public SurfaceHandle? Find(string id, string? key) { var multi = registry.Resolve(id).D.Policy == DetachPolicy.MultiInstance; return windows.Keys.FirstOrDefault(h => h.SurfaceId == id && (!multi || h.InstanceKey == key)); }
    public void CloseRoomSurfaces() { foreach (var entry in windows.Where(w => w.Key.SurfaceId.Contains(".room.", StringComparison.Ordinal)).ToArray()) entry.Value.Close(); }
    public void ApplyTheme() { foreach (var window in windows.Values) window.ApplyTheme(settings.Current.Theme); }
    public void ScheduleLayout()
    {
        if (suppressLayout || Main is null || !session.Current.IsAuthenticated) return;
        if (layoutTimer is null) { layoutTimer = Main.DispatcherQueue.CreateTimer(); layoutTimer.IsRepeating = false; layoutTimer.Interval = TimeSpan.FromSeconds(1); layoutTimer.Tick += async (_, _) => { try { await SaveLayoutAsync(); } catch (IOException) { toast.Show("窗口位置暂未写入，请稍后重试。" ); } }; }
        layoutTimer.Stop(); layoutTimer.Start();
    }
    private void StartCardsTimer()
    {
        if (cardsTimer is not null || Main is null) return; cardsTimer = Main.DispatcherQueue.CreateTimer(); cardsTimer.Interval = TimeSpan.FromSeconds(15);
        cardsTimer.Tick += async (_, _) => { if (refreshingCards || !session.Current.IsAuthenticated || session.Current.Offline) return; refreshingCards = true; try { foreach (var surface in windows.Keys.Where(h => h.SurfaceId.EndsWith("character.sheet")).Select(h => h.SurfaceId).Distinct().ToArray()) await Main.RefreshSurfaceAsync(new(surface, null)); } catch (Exception e) when (e is AgencyApiException or HttpRequestException or OperationCanceledException) { toast.Show("部分档案暂未同步，保留最近记录。" ); } finally { refreshingCards = false; } }; cardsTimer.Start();
    }
}

public sealed class DetachedWindow : Window
{
    private readonly IDisposable subscription;
    private ToggleSwitch? pinToggle;
    private readonly StackPanel panel = new() { Spacing = 16, Margin = new Thickness(24) };
    private readonly TextBlock status = Ui.Text("同步中", "TaCaption");
    public DetachedWindow(SurfaceHandle handle, SurfaceDescriptor descriptor, SurfaceUiTraits traits, WindowManager manager, ISessionStore sessions, IStateHub hub, WorkspaceStore store, ISettingsStore settings, MainWindow main)
    {
        Title = main.SurfaceTitle(handle, descriptor.Title) + " — 三角机构";
        var root = new Grid { Background = Ui.Brush("TaPaper") }; root.RowDefinitions.Add(new() { Height = GridLength.Auto }); root.RowDefinitions.Add(new()); root.RowDefinitions.Add(new() { Height = GridLength.Auto });
        root.RequestedTheme = Ui.Theme(settings.Current.Theme);
        var tools = new Grid { ColumnSpacing = 8, RowSpacing = 8, Margin = new Thickness(12) }; tools.ColumnDefinitions.Add(new()); tools.ColumnDefinitions.Add(new()); for (var i = 0; i < 3; i++) tools.RowDefinitions.Add(new() { Height = GridLength.Auto });
        var caption = Ui.Text("▲ " + descriptor.Title, "TaSubtitle"); Grid.SetColumnSpan(caption, 2); tools.Children.Add(caption);
        if (descriptor.AllowAlwaysOnTop) { pinToggle = new ToggleSwitch { Header = "置顶", OffContent = "关", OnContent = "开" }; Microsoft.UI.Xaml.Automation.AutomationProperties.SetName(pinToggle, "窗口置顶"); pinToggle.Toggled += (_, _) => manager.SetTopmost(handle, pinToggle.IsOn); Grid.SetRow(pinToggle, 1); tools.Children.Add(pinToggle); }
        var dock = Ui.Button("重新停靠", async () => await manager.DockAsync(handle)); Grid.SetRow(dock, 2); tools.Children.Add(dock);
        var operate = Ui.Button("在主窗操作", () => { main.Navigate(descriptor.ViewKey, handle.InstanceKey); main.Activate(); }); Grid.SetRow(operate, 2); Grid.SetColumn(operate, 1); tools.Children.Add(operate);
        var refresh = Ui.Button("刷新", async () => { try { await main.RefreshSurfaceAsync(handle); status.Text = main.SurfaceStatus(handle); } catch (Exception failure) when (failure is AgencyApiException or HttpRequestException or OperationCanceledException) { if (failure is AgencyApiException { Status: 403 or 404 }) { panel.Children.Clear(); panel.Children.Add(Ui.Text("无权查看此档案，或档案已不存在。")); } status.Text = failure is AgencyApiException api ? api.Message : "同步失败，保留最近记录。"; } }); Grid.SetColumn(refresh, 1); Grid.SetRow(refresh, 1); tools.Children.Add(refresh);
        var scroll = new ScrollViewer { Content = panel }; Grid.SetRow(scroll, 1); Grid.SetRow(status, 2); status.Margin = new Thickness(12);
        root.Children.Add(tools); root.Children.Add(scroll); root.Children.Add(status); Content = root;
        void Render()
        {
            Title = main.SurfaceTitle(handle, descriptor.Title) + " — 三角机构"; caption.Text = "▲ " + main.SurfaceTitle(handle, descriptor.Title);
            if (handle.SurfaceId.EndsWith(".stream", StringComparison.Ordinal) && panel.Children.OfType<ListView>().FirstOrDefault() is { } existing) { main.RefreshStream(existing); status.Text = main.SurfaceStatus(handle); return; }
            panel.Children.Clear();
            if (!sessions.Current.IsAuthenticated) { panel.Children.Add(Ui.Text("会话已结束，请在主窗重新登录。")); return; }
            main.RenderSurface(handle, panel, true);
            status.Text = main.SurfaceStatus(handle);
        }
        subscription = hub.Subscribe<HubEvent>(DispatcherQueue, evt => { if (evt is SessionChanged or CacheExpired || evt is EntityChanged changed && handle.SurfaceId != "coc7.room.whispers" && main.SurfaceDependsOn(handle, changed.Resource)) Render(); else if (evt is EntityChanged whisper && handle.SurfaceId == "coc7.room.whispers" && main.SurfaceDependsOn(handle, whisper.Resource) || evt is ConnectivityChanged) { status.Text = main.SurfaceStatus(handle); main.SetWriteAvailability(panel); } });
        var closeKey = new Microsoft.UI.Xaml.Input.KeyboardAccelerator { Key = Windows.System.VirtualKey.W, Modifiers = Windows.System.VirtualKeyModifiers.Control }; closeKey.Invoked += (_, e) => { Close(); e.Handled = true; }; root.KeyboardAccelerators.Add(closeKey);
        Closed += (_, _) => subscription.Dispose(); Render();
        root.SizeChanged += (_, _) => { foreach (var list in panel.Children.OfType<ListView>()) list.Height = Math.Max(160, root.ActualHeight - tools.ActualHeight - status.ActualHeight - 100); };
    }
    public void SyncTopmost() { if (pinToggle is not null && AppWindow.Presenter is OverlappedPresenter presenter) pinToggle.IsOn = presenter.IsAlwaysOnTop; }
    public void ApplyTheme(string theme) { if (Content is Grid root) { root.RequestedTheme = Ui.Theme(theme); root.Background = Ui.Brush("TaPaper"); } }
}
