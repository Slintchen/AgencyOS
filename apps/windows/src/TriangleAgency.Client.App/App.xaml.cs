using Microsoft.UI.Xaml;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Windows.AppLifecycle;
using TriangleAgency.Client.Core;
namespace TriangleAgency.Client.App;

public partial class App : Application
{
    private Window? main;
    private IHost? host;
    public App()
    {
        Diagnostics.Record("process-start");
        UnhandledException += (_, e) => RecordFailure(e.Exception);
        AppDomain.CurrentDomain.UnhandledException += (_, e) => RecordFailure(e.ExceptionObject as Exception);
        InitializeComponent();
    }
    private static void RecordFailure(Exception? error)
    {
        Directory.CreateDirectory(Services.DataDirectory);
        File.WriteAllText(Path.Combine(Services.DataDirectory, "startup-error.txt"), $"{error?.GetType().Name} · {error?.HResult:X8}\n{error?.StackTrace}");
    }
    protected override async void OnLaunched(LaunchActivatedEventArgs args)
    {
        try
        {
            var instance = AppInstance.FindOrRegisterForKey(
#if DEBUG
                "TriangleAgency.Client.Debug"
#else
                "TriangleAgency.Client"
#endif
            );
            if (!instance.IsCurrent) { await instance.RedirectActivationToAsync(AppInstance.GetCurrent().GetActivatedEventArgs()); Exit(); return; }
            instance.Activated += (_, _) => main?.DispatcherQueue.TryEnqueue(() => main.Activate());
            host = Services.Create();
            var transport = host.Services.GetRequiredService<HttpTransport>();
            transport.Unauthorized = () => host.Services.GetRequiredService<IAuthService>().LogoutAsync(true);
            main = new MainWindow(host.Services); main.Activate();
        }
        catch (Exception e)
        {
            RecordFailure(e);
            main = new Window { Title = "AgencyOS · 启动诊断", Content = new Microsoft.UI.Xaml.Controls.TextBlock { Text = "终端暂时无法启动，请查看本机启动诊断记录。", TextWrapping = TextWrapping.Wrap, Margin = new Thickness(32) } }; main.Closed += (_, _) => Exit(); main.Activate();
        }
    }
}
