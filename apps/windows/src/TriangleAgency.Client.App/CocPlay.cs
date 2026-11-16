using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;

namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private bool cocWriteBusy;
    private bool CocRoomActive(string prefix) => session.Current.Module == "coc7" && Data(prefix + "/room")?["scenario"].Text("status") == "active";
    private bool CocKeeper(string prefix) => Data(prefix + "/room")?["scenario"].Text("keeperId") == session.Current.User?.Id;
    private JsonObject[] CocCards(string prefix) => Data(prefix + "/room")?["characters"]?.AsArray().OfType<JsonObject>().ToArray() ?? [];
    private static NumberBox PlayNumber(string header, double value, double min, double max) => new() { Header = header, Value = value, Minimum = min, Maximum = max, SmallChange = 1, SpinButtonPlacementMode = NumberBoxSpinButtonPlacementMode.Compact };
    private static int PlayInt(NumberBox field)
    {
        if (!double.IsFinite(field.Value) || field.Value != Math.Truncate(field.Value) || field.Value < field.Minimum || field.Value > field.Maximum) throw new InvalidOperationException(field.Header + "须填写范围内的整数。");
        return (int)field.Value;
    }
    private async Task<JsonNode> WriteCocPlayAsync(string prefix, string path, JsonObject body, string? refresh)
    {
        if (cocWriteBusy) throw new InvalidOperationException("上一项操作正在提交，请稍候。");
        if (!CocRoomActive(prefix)) throw new InvalidOperationException("调查已封存或现场已切换，请刷新后核对。");
        cocWriteBusy = true;
        try { return await store.WriteAsync(HttpMethod.Post, path, body, refresh); }
        finally { cocWriteBusy = false; }
    }
    private async Task RefreshCocPlayAsync(string prefix, string? thread = null)
    {
        await store.ReadAsync(prefix + "/room", true);
        await store.ReadCombatAsync(prefix);
        var messages = (thread ?? prefix) + "/messages";
        await store.ReadAsync(messages, true); await store.RefreshKnownMessagesAsync(messages);
        if (messageList is not null && RoomPrefix() == prefix) RenderMessages(messageList, prefix + "/messages");
    }
    private async Task ShowCocOperationAsync(string title, string prefix, string path, StackPanel form, Func<JsonObject> body, string? thread = null)
    {
        if (dialogOpen) return;
        Activate();
        dialogOpen = true; var generation = session.Generation; var submitted = false; var busy = false; var conflict = false; var operation = new ConfirmedOperation();
        var error = new InfoBar { IsClosable = false, Severity = InfoBarSeverity.Error }; form.Children.Add(error);
        var dialog = new ContentDialog { XamlRoot = root.XamlRoot, Title = title, Content = new ScrollViewer { Content = form, MaxHeight = 560, VerticalScrollBarVisibility = ScrollBarVisibility.Auto }, PrimaryButtonText = "确认", CloseButtonText = "取消", DefaultButton = ContentDialogButton.Close };
        dialog.Closing += (_, args) => { if (busy) args.Cancel = true; };
        dialog.PrimaryButtonClick += async (_, args) =>
        {
            var deferral = args.GetDeferral(); args.Cancel = true; busy = true; dialog.IsPrimaryButtonEnabled = false; error.IsOpen = false;
            try
            {
                if (generation != session.Generation) throw new InvalidOperationException("登录身份已切换，请关闭此窗口。");
                await WriteCocPlayAsync(prefix, path, operation.Prepare(body()), path.Contains("/combat/", StringComparison.Ordinal) ? prefix + "/combat" : (thread ?? prefix) + "/messages");
                submitted = true; args.Cancel = false;
            }
            catch (Exception e) when (e is not OutOfMemoryException)
            {
                if (e is AgencyApiException api)
                {
                    if (api.Status is 400 or 401 or 403 or 404 or 413 or 422 or 429) operation.Acknowledge();
                    conflict = api.Status == 409;
                }
                error.Message = e.Message + (conflict ? " 请关闭窗口，刷新并在恢复中心核对原请求；不会自动更换操作编号或版本。" : e is HttpRequestException or OperationCanceledException ? " 结果尚未确认；再次确认会使用原请求，也可到恢复中心核对。" : e is AgencyApiException { Status: 429 } limited ? " 请等待 " + Math.Ceiling((limited.RetryAfter ?? TimeSpan.FromSeconds(60)).TotalSeconds) + " 秒后再确认。" : ""); error.IsOpen = true;
            }
            finally { busy = false; dialog.IsPrimaryButtonEnabled = !conflict; deferral.Complete(); }
        };
        try { await dialog.ShowAsync(); }
        finally { dialogOpen = false; }
        if (submitted && generation == session.Generation) await Guard(() => RefreshCocPlayAsync(prefix, thread));
    }
    private Task ShowCustomDiceAsync(string prefix, string? thread = null)
    {
        var count = PlayNumber("骰子数量（1–100）", 1, 1, 100); var sides = PlayNumber("面数（2–1000）", 6, 2, 1000); var purpose = Ui.Field("用途"); purpose.MaxLength = 500;
        var preset = Ui.Choice("常用骰", new[] { 3, 4, 6, 8, 10, 12, 20, 100 }.Select(n => (n.ToString(), "D" + n)), "6"); preset.SelectionChanged += (_, _) => sides.Value = int.Parse(preset.Selected());
        return ShowCocOperationAsync(thread is null ? "公共自定义骰" : "私聊自定义骰", prefix, (thread ?? prefix) + "/dice", Ui.Stack(Ui.Text(thread is null ? "每枚结果由服务器生成，所有调查成员可见。" : "结果只出现在这段私聊中。", "TaCaption"), count, preset, sides, purpose), () => Json.Object(new { count = PlayInt(count), sides = PlayInt(sides), purpose = string.IsNullOrWhiteSpace(purpose.Text) ? "自定义掷骰" : purpose.Text }), thread);
    }
    private Task ShowLuckAsync(string prefix, string thread, JsonObject message)
    {
        var max = CocPlayControls.LuckLimit(message, CocCards(prefix), session.Current.User!.Id, Data(prefix + "/combat")?["combat"]);
        if (max < 1) throw new InvalidOperationException("此检定当前不可燃运，请刷新结果。");
        var roll = message["roll"]!; var amount = PlayNumber("消耗幸运", Math.Clamp(roll.Number("value") - roll.Number("target"), 1, max), 1, max);
        var remaining = CocCards(prefix).First(c => c.Text("id") == roll.Text("characterId"))["resources"].Number("luck");
        var preview = Ui.Text(""); void Preview() => preview.Text = "调整后 " + (roll.Number("value") - amount.Value) + "/" + roll.Number("target") + " · 剩余幸运 " + (remaining - amount.Value); amount.ValueChanged += (_, _) => Preview(); Preview();
        return ShowCocOperationAsync("燃烧幸运", prefix, thread + "/rolls/" + message.Text("id") + "/luck", Ui.Stack(Ui.Text(roll.Text("characterName") + " · " + roll.Text("label") + " · 可用幸运 " + remaining), amount, preview, Ui.Text("一项检定仅能燃运一次。不能制造大成功或改变大失败、故障；燃运后不获技能成长标记。战斗骰须在确认结算前修改。", "TaCaption")), () => Json.Object(new { amount = PlayInt(amount) }), thread == prefix ? null : thread);
    }
    private void AddCocMessageActions(StackPanel panel, JsonObject message, string resource)
    {
        if (!resource.StartsWith("/coc7/scenarios/", StringComparison.Ordinal) || !resource.EndsWith("/messages", StringComparison.Ordinal)) return;
        var thread = resource[..^9]; var prefix = thread.Split("/whispers/", StringSplitOptions.None)[0];
        if (!CocRoomActive(prefix)) return;
        var privateThread = thread != prefix; var user = session.Current.User!.Id;
        if (store.SupportsCocPlay("coc7.retract") && CocPlayControls.CanRetract(message, user, CocKeeper(prefix), privateThread))
            panel.Children.Add(Ui.WriteButton("撤回消息", () => Guard(async () => { if (!await Confirm("撤回这条消息？", "撤回后保留占位，原文和图片将不再展示。")) return; await WriteCocPlayAsync(prefix, thread + "/messages/" + message.Text("id") + "/retract", Json.Object(new { operationId = Guid.NewGuid().ToString() }), resource); await store.RefreshKnownMessagesAsync(resource); })));
        if (store.SupportsCocPlay("coc7.luck") && CocPlayControls.LuckLimit(message, CocCards(prefix), user, Data(prefix + "/combat")?["combat"]) > 0)
            panel.Children.Add(Ui.WriteButton("燃烧幸运", () => Guard(() => ShowLuckAsync(prefix, thread, message))));
    }
}
