using Microsoft.UI.Dispatching;
using Microsoft.UI.Xaml.Controls;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;

namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private RecoveryVault recovery = null!;
    private DispatcherQueueTimer? recoveryTimer;
    private bool restoringRecovery;
    private CharacterDraft ObserveDraft(CharacterDraft value) { value.Edited += ScheduleRecovery; return value; }
    private void RememberDraft(string key, string value) { drafts[key] = value; ScheduleRecovery(); }
    private void ScheduleRecovery()
    {
        if (restoringRecovery || !session.Current.IsAuthenticated) return;
        if (recoveryTimer is null) { recoveryTimer = DispatcherQueue.CreateTimer(); recoveryTimer.Interval = TimeSpan.FromMilliseconds(350); recoveryTimer.IsRepeating = false; recoveryTimer.Tick += (_, _) => _ = Guard(FlushRecoveryAsync); }
        recoveryTimer.Stop(); recoveryTimer.Start();
    }
    private async Task FlushRecoveryAsync()
    {
        recoveryTimer?.Stop(); var s = session.Current; if (!s.IsAuthenticated || restoringRecovery) return;
        var messages = new JsonObject(); foreach (var item in drafts.Where(d => s.Module == "coc7" ? d.Key.StartsWith("/coc7/") : d.Key.StartsWith("/rooms/"))) if (!string.IsNullOrWhiteSpace(item.Value)) messages[item.Key] = item.Value;
        var cards = new JsonArray(); foreach (var card in (s.Module == "coc7" ? characterDrafts : agentDrafts).Values.Where(d => d.Dirty)) cards.Add(card.Export());
        var forms = new JsonObject(); foreach (var pair in formDrafts.Where(f => f.Key.StartsWith(s.Module + ".", StringComparison.Ordinal))) if (pair.Value.Count > 0) forms[pair.Key] = pair.Value.DeepClone();
        await recovery.SaveDraftsAsync(s, new() { ["messages"] = messages, ["cards"] = cards, ["forms"] = forms });
    }
    private async Task RestoreRecoveryAsync()
    {
        restoringRecovery = true; recoveryTimer?.Stop(); characterDrafts.Clear(); agentDrafts.Clear(); drafts.Clear(); pendingRoomOperations.Clear(); formDrafts.Clear();
        try
        {
            var snapshot = session.Current; var generation = session.Generation; var saved = await recovery.ReadAsync(snapshot);
            if (generation != session.Generation) return;
            if (saved["drafts"] is not JsonObject values) return;
            foreach (var message in values["messages"]?.AsObject() ?? []) drafts[message.Key] = message.Value?.ToString() ?? "";
            foreach (var card in values["cards"]?.AsArray().OfType<JsonObject>() ?? []) { var draft = ObserveDraft(CharacterDraft.Restore(card)); (snapshot.Module == "coc7" ? characterDrafts : agentDrafts)[draft.Id] = draft; }
            foreach (var form in values["forms"]?.AsObject() ?? []) if (form.Value is JsonObject value) formDrafts[form.Key] = value.Copy();
            if (drafts.Count > 0 || characterDrafts.Count > 0 || agentDrafts.Count > 0 || formDrafts.Count > 0 || saved["pending"] is JsonArray { Count: > 0 }) status.Text = "已恢复本机输入。可在恢复中心核对未保存资料与待确认请求。";
        }
        catch (RecoveryException e) { status.Text = e.Message; }
        finally { restoringRecovery = false; }
    }
    private async Task RenderRecoveryAsync()
    {
        page.Children.Clear(); page.Children.Add(Ui.Text("这里仅保存你输入的草稿与请求，不保存聊天记录。退出账号会清除；关闭程序会保留。", "TaCaption"));
        JsonObject saved;
        try { saved = await recovery.ReadAsync(session.Current); }
        catch (RecoveryException e) { page.Children.Add(Ui.Text(e.Message)); page.Children.Add(Ui.Button("清除当前模式的恢复文件", () => Guard(async () => { if (!await Confirm("清除无法读取的恢复文件？", "此操作不会撤销已经送到服务器的请求。")) return; await recovery.ResetModuleAsync(session.Current); await RestoreRecoveryAsync(); await RenderRecoveryAsync(); }))); return; }
        foreach (var d in (session.Current.Module == "coc7" ? characterDrafts : agentDrafts).Values.Where(d => d.Dirty).ToArray())
        {
            var name = d.Profile.Text("name", "未命名档案");
            page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text(name + " · 未保存资料", "TaSubtitle"), Ui.Text("基于档案版本 " + d.Version + "；保存时仍须经过服务端权限与版本校验。", "TaCaption"), Ui.Button("继续编辑", () => { if (session.Current.Module == "ta") { selectedAgent = d.Id; Navigate("ta.character"); } else Navigate("coc7.characters", d.Id); }))));
        }
        foreach (var message in drafts.Where(d => !string.IsNullOrWhiteSpace(d.Value)).ToArray())
            page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text("未发送的通讯草稿", "TaSubtitle"), Ui.Text(message.Value), Ui.Button("复制草稿", () => { var data = new Windows.ApplicationModel.DataTransfer.DataPackage(); data.SetText(message.Value); Windows.ApplicationModel.DataTransfer.Clipboard.SetContent(data); status.Text = "已复制草稿。"; }), Ui.Button("删除这份草稿", () => Guard(async () => { if (!await Confirm("删除草稿？", "仅删除本机未发送输入。")) return; drafts.Remove(message.Key); await FlushRecoveryAsync(); await RenderRecoveryAsync(); })))));
        foreach (var form in formDrafts.Where(f => f.Value.Count > 0).ToArray()) page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text(form.Key.StartsWith("ta.report:") ? "任务报告草稿" : "表单草稿", "TaSubtitle"), Ui.Button("继续填写", () => Guard(() => ResumeFormAsync(form.Key))), Ui.Button("删除表单草稿", () => Guard(async () => { if (!await Confirm("删除表单草稿？", "仅清除本机未保存输入。")) return; await CompleteFormAsync(form.Key); await RenderRecoveryAsync(); })))));
        foreach (var operation in saved["pending"]?.AsArray().OfType<JsonObject>() ?? [])
        {
            var retryable = operation["retryable"]?.GetValue<bool>() == true && operation.Text("state") != "conflict";
            var panel = Ui.Stack(Ui.Text(OperationTitle(operation.Text("path")), "TaSubtitle"), Ui.Text(operation.Text("state") == "conflict" ? "存在版本或操作冲突：先刷新服务器资料并核对，再重新编辑。" : "结果尚未确认。请先查看服务器记录，避免重复操作。", "TaCaption"));
            var body = operation["body"]; var description = body.Text("content", body.Text("text", body.Text("reason", body.Text("label", body.Text("purpose"))))); if (description.Length > 0) panel.Children.Add(Ui.Text(description));
            if (retryable) panel.Children.Add(Ui.WriteButton("重试原请求", () => Guard(async () => { if (!await Confirm("重试原请求？", "使用已经保存的完整请求及其原有操作编号（若有），不会套用后来输入的新内容。")) return; await store.RetryAsync(operation); await RenderRecoveryAsync(); })));
            panel.Children.Add(Ui.Button("刷新并核对服务器记录", () => Guard(async () => { var path = operation.Text("refresh"); if (path.Length > 0) await store.ReadAsync(path, true); else if (session.Current.Module == "ta") await store.ReadAsync("/missions", true); else await store.ReadAsync("/coc7/characters", true); status.Text = "已读取服务器资料，请核对操作是否已经生效。"; })));
            panel.Children.Add(Ui.Button("已核对，移除本地待确认项", () => Guard(async () => { if (!await Confirm("已核对操作结果？", "移除本机记录不会撤销服务器上的操作。公共骰子与发言不能按此记录自动重发。")) return; await recovery.ResolveAsync(session.Current, operation.Text("id")); await RenderRecoveryAsync(); })));
            page.Children.Add(Ui.Panel(panel));
        }
        if (page.Children.Count == 1) page.Children.Add(Ui.Panel(Ui.Text("本机没有待恢复的输入或请求。")));
    }
    private static string OperationTitle(string path) => path.Contains("/combat/") ? "战斗操作" : path.EndsWith("/luck") ? "燃烧幸运" : path.EndsWith("/retract") ? "撤回消息" : path.Contains("backpack") ? "背包变更" : path.Contains("growth") || path.Contains("work-life") ? "成长操作" : path.EndsWith("dice") || path.EndsWith("rolls") || path.EndsWith("adjust") ? "掷骰或改骰" : path.Contains("messages") ? "通讯发送" : path.Contains("characters") ? "档案变更" : "任务或调查操作";
}
