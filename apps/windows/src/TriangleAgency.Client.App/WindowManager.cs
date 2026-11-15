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

public sealed class WindowManager(ISurfaceRegistry registry, ISessionStore session, ISettingsStore settings, IStateHub hub, WorkspaceStore store, IToastBus toast) : IWindowManager
{
    private readonly Dictionary<SurfaceHandle, DetachedWindow> windows = new();
    private readonly Dictionary<SurfaceHandle, WindowPlacement> placements = new();
    public MainWindow? Main { get; set; }
    public IReadOnlyList<SurfaceHandle> Open => windows.Keys.ToArray();
    public Task<SurfaceHandle> DetachAsync(string surfaceId, string? instanceKey)
    {
        if (!session.Current.IsAuthenticated) throw new InvalidOperationException("请先登录");
        if (!surfaceId.StartsWith(session.Current.Module + ".", StringComparison.Ordinal)) throw new InvalidOperationException("请先切换至该面板所属的规则模式。");
        var (d, t) = registry.Resolve(surfaceId);
        if (!registry.CanDetach(surfaceId, session.Current.User!.Role)) throw new InvalidOperationException("无权查看此面板");
        var key = d.Policy == DetachPolicy.SingleInstance ? null : instanceKey;
        if (d.Policy == DetachPolicy.MultiInstance && string.IsNullOrEmpty(key)) throw new InvalidOperationException("请先选择一张角色卡");
        var handle = new SurfaceHandle(surfaceId, key);
        if (windows.TryGetValue(handle, out var opened)) { opened.Activate(); return Task.FromResult(handle); }
        if (windows.Keys.Count(h => h.SurfaceId == surfaceId) >= t.MaxInstances) throw new InvalidOperationException($"最多同时弹出 {t.MaxInstances} 张该类档案");
        var win = new DetachedWindow(handle, d, t, this, session, hub, store, settings, Main!);
        windows.Add(handle, win);
        win.Closed += (_, _) => { Capture(handle, win); windows.Remove(handle); hub.Publish(new SurfaceStateChanged(surfaceId, key, "Docked")); };
        var saved = settings.Current.RememberLayout ? settings.Current.Layouts?.FirstOrDefault(p => p.SurfaceId == surfaceId && p.Key == key) : null;
        WindowPosition.Restore(win, saved, d.MinSize, windows.Count - 1); win.SyncTopmost(); win.Activate();
        hub.Publish(new SurfaceStateChanged(surfaceId, key, "Detached")); return Task.FromResult(handle);
    }
    public async Task DockAsync(SurfaceHandle h)
    {
        if (windows.TryGetValue(h, out var w)) { Capture(h, w); w.Close(); }
        Main?.Navigate(registry.Resolve(h.SurfaceId).D.ViewKey, h.InstanceKey); Main?.Activate(); await SaveLayoutAsync();
    }
    public void SetTopmost(SurfaceHandle h, bool on) { if (windows.TryGetValue(h, out var w) && w.AppWindow.Presenter is OverlappedPresenter p) p.IsAlwaysOnTop = on; }
    public void Focus(SurfaceHandle h) { if (windows.TryGetValue(h, out var w)) w.Activate(); }
    private void Capture(SurfaceHandle h, Window w) => placements[h] = WindowPosition.Capture(w, h);
    public async Task SaveLayoutAsync()
    {
        foreach (var entry in windows) Capture(entry.Key, entry.Value);
        if (Main is not null) placements[new("main", null)] = WindowPosition.Capture(Main, new("main", null));
        await settings.SaveAsync(s => s with { Layouts = (s.Layouts ?? []).Where(old => !placements.ContainsKey(new(old.SurfaceId, old.Key))).Concat(placements.Values).ToArray(), OpenSurfaces = Open.ToArray() });
    }
    public async Task RestoreLayoutAsync()
    {
        if (!settings.Current.RememberLayout) return;
        foreach (var saved in settings.Current.Layouts ?? [])
        {
            if (!(settings.Current.OpenSurfaces ?? []).Contains(new SurfaceHandle(saved.SurfaceId, saved.Key))) continue;
            if (!saved.SurfaceId.StartsWith(session.Current.Module + ".")) continue;
            try { await DetachAsync(saved.SurfaceId, saved.Key); } catch (Exception e) when (e is not OutOfMemoryException) { toast.Show("部分分离窗口暂时无法恢复，请重新打开。"); }
        }
    }
    public void CloseAll(bool clear = false)
    {
        foreach (var w in windows.Values.ToArray()) w.Close();
        if (clear) placements.Clear();
    }
    public void RehomeAll() { foreach (var w in windows.Values) WindowPosition.Clamp(w); if (Main is not null) WindowPosition.Clamp(Main); }
    public void ApplyTheme() { foreach (var window in windows.Values) window.ApplyTheme(settings.Current.Theme); }
}

public sealed class DetachedWindow : Window
{
    private readonly IDisposable subscription;
    private ToggleSwitch? pinToggle;
    private readonly StackPanel panel = new() { Spacing = 16, Margin = new Thickness(24) };
    private readonly TextBlock status = Ui.Text("同步中", "TaCaption");
    public DetachedWindow(SurfaceHandle handle, SurfaceDescriptor descriptor, SurfaceUiTraits traits, WindowManager manager, ISessionStore sessions, IStateHub hub, WorkspaceStore store, ISettingsStore settings, MainWindow main)
    {
        Title = descriptor.Title + " — 三角机构";
        var root = new Grid { Background = Ui.Brush("TaPaper") }; root.RowDefinitions.Add(new() { Height = GridLength.Auto }); root.RowDefinitions.Add(new()); root.RowDefinitions.Add(new() { Height = GridLength.Auto });
        root.RequestedTheme = Ui.Theme(settings.Current.Theme);
        var tools = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8, Margin = new Thickness(12) };
        tools.Children.Add(Ui.Text("▲ " + descriptor.Title, "TaSubtitle"));
        if (descriptor.AllowAlwaysOnTop) { pinToggle = new ToggleSwitch { Header = "置顶", OffContent = "关", OnContent = "开" }; pinToggle.Toggled += (_, _) => manager.SetTopmost(handle, pinToggle.IsOn); tools.Children.Add(pinToggle); }
        tools.Children.Add(Ui.Button("重新停靠", async () => await manager.DockAsync(handle)));
        tools.Children.Add(Ui.Button("在主窗操作", () => { main.Navigate(descriptor.ViewKey, handle.InstanceKey); main.Activate(); }));
        tools.Children.Add(Ui.Button("刷新", async () => { try { await main.RefreshSurfaceAsync(handle); status.Text = main.SurfaceStatus(handle); } catch (Exception failure) when (failure is AgencyApiException or HttpRequestException or OperationCanceledException) { status.Text = failure is AgencyApiException api ? api.Message : "同步失败，保留最近记录。"; } }));
        var scroll = new ScrollViewer { Content = panel }; Grid.SetRow(scroll, 1); Grid.SetRow(status, 2); status.Margin = new Thickness(12);
        root.Children.Add(tools); root.Children.Add(scroll); root.Children.Add(status); Content = root;
        void Render()
        {
            panel.Children.Clear();
            if (!sessions.Current.IsAuthenticated) { panel.Children.Add(Ui.Text("会话已结束，请在主窗重新登录。")); return; }
            main.RenderSurface(handle, panel, true);
            status.Text = main.SurfaceStatus(handle);
        }
        subscription = hub.Subscribe<HubEvent>(DispatcherQueue, evt => { if (evt is SessionChanged || evt is EntityChanged changed && handle.SurfaceId != "coc7.room.whispers" && main.SurfaceDependsOn(handle, changed.Resource)) Render(); else if (evt is EntityChanged whisper && handle.SurfaceId == "coc7.room.whispers" && main.SurfaceDependsOn(handle, whisper.Resource) || evt is ConnectivityChanged) { status.Text = main.SurfaceStatus(handle); main.SetWriteAvailability(panel); } });
        var closeKey = new Microsoft.UI.Xaml.Input.KeyboardAccelerator { Key = Windows.System.VirtualKey.W, Modifiers = Windows.System.VirtualKeyModifiers.Control }; closeKey.Invoked += (_, e) => { Close(); e.Handled = true; }; root.KeyboardAccelerators.Add(closeKey);
        Closed += (_, _) => subscription.Dispose(); Render();
    }
    public void SyncTopmost() { if (pinToggle is not null && AppWindow.Presenter is OverlappedPresenter presenter) pinToggle.IsOn = presenter.IsAlwaysOnTop; }
    public void ApplyTheme(string theme) { if (Content is Grid root) { root.RequestedTheme = Ui.Theme(theme); root.Background = Ui.Brush("TaPaper"); } }
}
