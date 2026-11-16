using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using TriangleAgency.Client.Core;

namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private DateTimeOffset writeResume;
    private DispatcherQueueTimer? rateTimer;
    private void PresentFailure(Exception error)
    {
        var api = error as AgencyApiException;
        var message = api?.Status switch { 401 => "会话已过期，请重新登录。", 403 or 404 => "无权查看此档案，或档案已不存在。", 409 => api.Message + " 已保留输入，请刷新并核对结果，再从恢复中心处理待确认项。", 429 => "操作过于频繁，请等待倒计时结束。", _ => error is HttpRequestException ? "网络异常。写入结果可能尚未确认，请先查看记录与恢复中心，避免重复提交。" : error.Message };
        status.Text = message; AutomationProperties.SetLiveSetting(status, Microsoft.UI.Xaml.Automation.Peers.AutomationLiveSetting.Polite);
        foreach (var old in page.Children.OfType<InfoBar>().ToArray()) page.Children.Remove(old);
        var notice = new InfoBar { IsOpen = true, IsClosable = true, Severity = InfoBarSeverity.Error, Title = "操作尚未完成", Message = message };
        if (api?.Error.Details is { Length: > 0 } details) notice.Content = Section("详细说明", Ui.Stack(details.Select(d => (UIElement)Ui.Text(d.Message, "TaCaption")).ToArray()));
        page.Children.Insert(0, notice);
        if (api?.Status == 429)
        {
            writeResume = DateTimeOffset.UtcNow + (api.RetryAfter ?? TimeSpan.FromSeconds(60)); SetWriteAvailability(page);
            rateTimer?.Stop(); rateTimer = DispatcherQueue.CreateTimer(); rateTimer.Interval = TimeSpan.FromSeconds(1); rateTimer.Tick += (_, _) => { var remaining = Math.Max(0, Math.Ceiling((writeResume - DateTimeOffset.UtcNow).TotalSeconds)); status.Text = remaining > 0 ? $"请等待 {remaining} 秒后重试。" : "等待结束，可由你重新提交。"; SetWriteAvailability(page); if (remaining == 0) rateTimer.Stop(); }; rateTimer.Start();
        }
    }
}
