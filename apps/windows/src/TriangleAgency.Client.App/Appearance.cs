using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using Windows.Storage.Pickers;
using TriangleAgency.Client.Core;

namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private async Task ChooseBackgroundAsync()
    {
        var picker = new FileOpenPicker(); picker.FileTypeFilter.Add(".png"); picker.FileTypeFilter.Add(".jpg"); picker.FileTypeFilter.Add(".jpeg");
        WinRT.Interop.InitializeWithWindow.Initialize(picker, WinRT.Interop.WindowNative.GetWindowHandle(this));
        var file = await picker.PickSingleFileAsync(); if (file is null) return;
        var info = await file.GetBasicPropertiesAsync(); if (info.Size > 16 * 1024 * 1024) throw new InvalidOperationException("请选择小于 16 MB 的 PNG 或 JPEG 背景。");
        var directory = Path.Combine(Services.DataDirectory, "backgrounds"); Directory.CreateDirectory(directory);
        var name = Guid.NewGuid().ToString("N") + Path.GetExtension(file.Name).ToLowerInvariant();
        File.Copy(file.Path, Path.Combine(directory, name));
        await settings.SaveAsync(s => s with { BackgroundFile = name }); ApplyAppearance(); status.Text = "背景已保存在本机，不会上传服务器。";
    }
    private void ApplyWindowBackground()
    {
        var highContrast = new Windows.UI.ViewManagement.AccessibilitySettings().HighContrast;
        var image = settings.Current.BackgroundFile;
        if (!highContrast && image is not null && Path.GetFileName(image) == image)
        {
            var path = Path.Combine(Services.DataDirectory, "backgrounds", image);
            if (File.Exists(path)) { root.Background = new ImageBrush { ImageSource = new BitmapImage(new Uri(path)), Stretch = Stretch.UniformToFill, Opacity = Math.Clamp(settings.Current.BackgroundOpacity, 0, 0.5) }; return; }
        }
        root.Background = SystemBackdrop is null ? Ui.Brush("TaPaper") : null;
    }
}
