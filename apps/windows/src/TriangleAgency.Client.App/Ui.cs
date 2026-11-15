using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
namespace TriangleAgency.Client.App;

public static class Ui
{
    public static string CurrentTheme { get; set; } = "Light";
    public static Func<bool> CanWrite { get; set; } = () => true;
    public static Button WriteButton(string text, Func<Task> action) { var b = Button(text, action); b.Tag = "requires-network"; b.IsEnabled = CanWrite(); return b; }
    public static TextBlock Text(string text, string? style = null) => new() { Text = text, Style = style is null ? null : (Style)Application.Current.Resources[style], TextWrapping = TextWrapping.Wrap };
    public static Button Button(string text, Action action) { var b = new Button { Content = text }; AutomationProperties.SetName(b, text); b.Click += (_, _) => action(); return b; }
    public static Button Button(string text, Func<Task> action) { var b = new Button { Content = text }; AutomationProperties.SetName(b, text); b.Click += async (_, _) => { if (!b.IsEnabled) return; b.IsEnabled = false; try { await action(); } finally { b.IsEnabled = b.Tag as string != "requires-network" || CanWrite(); } }; return b; }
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
