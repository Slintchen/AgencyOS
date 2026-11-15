using System.Runtime.InteropServices;
using System.Runtime.CompilerServices;
using Microsoft.UI;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using TriangleAgency.Client.Core;
using Windows.Graphics;
namespace TriangleAgency.Client.App;

public static class WindowPosition
{
    private sealed class Geometry { public PointInt32 Position; public SizeInt32 Size; public bool Known; public (int W, int H) Minimum; }
    private static readonly ConditionalWeakTable<Window, Geometry> geometry = new();
    private static double Scale(Window win) => Math.Max(1, GetDpiForWindow(WinRT.Interop.WindowNative.GetWindowHandle(win)) / 96d);
    [DllImport("user32.dll")] private static extern uint GetDpiForWindow(nint window);
    private static Geometry Track(Window win, (int W, int H) minimum)
    {
        if (geometry.TryGetValue(win, out var existing)) { existing.Minimum = minimum; return existing; }
        var state = new Geometry { Minimum = minimum }; geometry.Add(win, state);
        win.AppWindow.Changed += (_, _) =>
        {
            if (win.AppWindow.Presenter is not OverlappedPresenter { State: OverlappedPresenterState.Restored }) return;
            var scale = Scale(win); var size = win.AppWindow.Size;
            var work = DisplayArea.GetFromWindowId(win.AppWindow.Id, DisplayAreaFallback.Primary).WorkArea;
            var width = Math.Min(work.Width, Math.Max(size.Width, (int)(state.Minimum.W * scale))); var height = Math.Min(work.Height, Math.Max(size.Height, (int)(state.Minimum.H * scale)));
            if (width != size.Width || height != size.Height) { win.AppWindow.Resize(new(width, height)); return; }
            state.Position = win.AppWindow.Position; state.Size = size; state.Known = true;
        };
        return state;
    }
    private static DisplayArea[] Areas()
    {
        var source = DisplayArea.FindAll(); var areas = new DisplayArea[source.Count];
        for (var i = 0; i < source.Count; i++) areas[i] = source[i];
        return areas;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] private struct MonitorInfo { public int Size; public Rect Monitor; public Rect Work; public uint Flags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Device; }
    [StructLayout(LayoutKind.Sequential)] private struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] private struct DisplayDevice { public int Size; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Name; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Description; public uint StateFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Id; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Key; }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool GetMonitorInfo(nint monitor, ref MonitorInfo info);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern bool EnumDisplayDevices(string device, uint index, ref DisplayDevice display, uint flags);
    private static string Key(DisplayArea area)
    {
        var info = new MonitorInfo { Size = Marshal.SizeOf<MonitorInfo>() }; var h = Win32Interop.GetMonitorFromDisplayId(area.DisplayId);
        if (GetMonitorInfo(h, ref info)) { var display = new DisplayDevice { Size = Marshal.SizeOf<DisplayDevice>() }; if (EnumDisplayDevices(info.Device, 0, ref display, 1) && !string.IsNullOrEmpty(display.Id)) return display.Id; return info.Device; }
        return $"bounds:{area.OuterBounds.X}:{area.OuterBounds.Y}:{area.OuterBounds.Width}:{area.OuterBounds.Height}";
    }
    public static WindowPlacement Capture(Window win, SurfaceHandle handle)
    {
        var area = DisplayArea.GetFromWindowId(win.AppWindow.Id, DisplayAreaFallback.Primary); var scale = Scale(win);
        var p = win.AppWindow.Position; var size = win.AppWindow.Size;
        var overlapped = win.AppWindow.Presenter as OverlappedPresenter;
        if (overlapped?.State != OverlappedPresenterState.Restored && geometry.TryGetValue(win, out var normal) && normal.Known) { p = normal.Position; size = normal.Size; }
        return new(handle.SurfaceId, handle.InstanceKey, Key(area), (p.X - area.WorkArea.X) / scale, (p.Y - area.WorkArea.Y) / scale, size.Width / scale, size.Height / scale, overlapped?.State == OverlappedPresenterState.Maximized, overlapped?.IsAlwaysOnTop ?? false);
    }
    public static void Restore(Window win, WindowPlacement? saved, (int MinW, int MinH) minimum, int cascade = 0)
    {
        var area = Areas().FirstOrDefault(a => Key(a) == saved?.MonitorKey) ?? DisplayArea.Primary;
        var state = Track(win, minimum); var work = area.WorkArea; var scale = Scale(win);
        var w = Math.Min(work.Width, (int)(Math.Max(minimum.MinW, saved?.WidthDip ?? 560) * scale));
        var h = Math.Min(work.Height, (int)(Math.Max(minimum.MinH, saved?.HeightDip ?? 720) * scale));
        var x = work.X + (int)((saved?.OffsetXDip ?? 32 + cascade * 32) * scale); var y = work.Y + (int)((saved?.OffsetYDip ?? 32 + cascade * 32) * scale);
        win.AppWindow.MoveAndResize(new RectInt32(Math.Clamp(x, work.X, work.X + work.Width - w), Math.Clamp(y, work.Y, work.Y + work.Height - h), Math.Max(1, w), Math.Max(1, h)));
        state.Position = win.AppWindow.Position; state.Size = win.AppWindow.Size; state.Known = true;
        if (win.AppWindow.Presenter is OverlappedPresenter p) { p.IsAlwaysOnTop = saved?.Topmost ?? false; if (saved?.Maximized == true) p.Maximize(); }
    }
    public static void Clamp(Window win)
    {
        var p = win.AppWindow.Position; var size = win.AppWindow.Size;
        var visible = Areas().Any(a => p.X >= a.WorkArea.X && p.Y >= a.WorkArea.Y && p.X + Math.Min(size.Width, 200) <= a.WorkArea.X + a.WorkArea.Width && p.Y + 48 <= a.WorkArea.Y + a.WorkArea.Height);
        if (!visible) Restore(win, null, (380, 520));
    }
}
