using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using System.Runtime.CompilerServices;
namespace TriangleAgency.Client.App;

public static class Ui
{
    public static Action<Exception>? ActionFailed { get; set; }
    public static string CurrentTheme { get; set; } = "Light";
    public static Func<bool> CanEdit { get; set; } = () => true;
    public static Func<bool> CanWrite { get; set; } = () => true;
    private sealed class Availability(Func<bool>? predicate) { public bool Busy; public Func<bool>? Predicate = predicate; }
    private static readonly ConditionalWeakTable<Button, Availability> availability = new();
    public static Button WriteButton(string text, Func<Task> action, Func<bool>? enabled = null) { var b = Button(text, action); b.Tag = "requires-network"; availability.Add(b, new(enabled)); UpdateAvailability(b); return b; }
    public static void UpdateAvailability(Button b) { if (availability.TryGetValue(b, out var condition)) { b.IsEnabled = !condition.Busy && CanWrite() && (condition.Predicate?.Invoke() ?? true); ToolTipService.SetToolTip(b, b.IsEnabled ? null : "请核对任务状态、权限与联网状态；若被限流，请等待倒计时结束。"); } }
    public static TextBlock Text(string text, string? style = null) => new() { Text = text, Style = style is null ? null : (Style)Application.Current.Resources[style], TextWrapping = TextWrapping.Wrap };
    public static Button Button(string text, Action action) { var b = new Button { Content = text }; AutomationProperties.SetName(b, text); b.Click += (_, _) => action(); return b; }
    public static Button Button(string text, Func<Task> action) { var b = new Button { Content = text }; AutomationProperties.SetName(b, text); b.Click += async (_, _) => { if (!b.IsEnabled) return; availability.TryGetValue(b, out var condition); if (condition is not null) condition.Busy = true; b.IsEnabled = false; try { await action(); } catch (Exception error) when (error is not OutOfMemoryException) { ActionFailed?.Invoke(error); } finally { if (condition is not null) { condition.Busy = false; UpdateAvailability(b); } else b.IsEnabled = true; } }; return b; }
    public static Border Panel(UIElement child) => new() { Child = child, Style = (Style)Application.Current.Resources["TaPanel"] };
    public static StackPanel Stack(params UIElement[] children) { var p = new StackPanel { Spacing = 12 }; foreach (var c in children) p.Children.Add(c); return p; }
    public static StackPanel Row(params UIElement[] children) { var p = Stack(children); p.Orientation = Orientation.Horizontal; return p; }
    public static TextBox Field(string header, string value = "", bool multiline = false) => new() { Header = header, Text = value, AcceptsReturn = multiline, TextWrapping = multiline ? TextWrapping.Wrap : TextWrapping.NoWrap, MinWidth = 120, HorizontalAlignment = HorizontalAlignment.Stretch };
    public static ComboBox Choice(string header, IEnumerable<(string Id, string Label)> values, string? selected = null) { var c = new ComboBox { Header = header, HorizontalAlignment = HorizontalAlignment.Stretch, DisplayMemberPath = "Content", MinWidth = 160 }; foreach (var v in values) c.Items.Add(new ComboBoxItem { Content = v.Label, Tag = v.Id }); c.SelectedItem = c.Items.OfType<ComboBoxItem>().FirstOrDefault(i => (string)i.Tag == selected) ?? c.Items.FirstOrDefault(); return c; }
    public static string Selected(this ComboBox combo) => (combo.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "";
    public static ElementTheme Theme(string theme) => Enum.TryParse<ElementTheme>(theme, out var value) ? value : ElementTheme.Default;
    public static Brush Brush(string name)
    {
        var mode = new Windows.UI.ViewManagement.AccessibilitySettings().HighContrast ? "HighContrast" : CurrentTheme;
        if (mode == "Default") { var background = new Windows.UI.ViewManagement.UISettings().GetColorValue(Windows.UI.ViewManagement.UIColorType.Background); mode = background.R + background.G + background.B < 384 ? "Dark" : "Light"; }
        foreach (var dictionary in Application.Current.Resources.MergedDictionaries) if (dictionary.ThemeDictionaries.TryGetValue(mode, out var theme) && theme is ResourceDictionary resources && resources.ContainsKey(name)) return (Brush)resources[name];
        return (Brush)Application.Current.Resources[name];
    }
}
