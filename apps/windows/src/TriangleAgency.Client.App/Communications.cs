using Microsoft.UI.Xaml.Controls;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;

namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private string mailBox = "inbox"; private int communicationOffset;
    private void RenderMail()
    {
        var path = "/mail?box=" + mailBox + "&offset=" + communicationOffset; var response = Data(path);
        page.Children.Add(Ui.Row(Ui.Button("收件箱", () => { mailBox = "inbox"; communicationOffset = 0; _ = LoadAsync(); }), Ui.Button("已发送", () => { mailBox = "sent"; communicationOffset = 0; _ = LoadAsync(); }), Ui.Button("撰写邮件", ComposeMail)));
        foreach (var mail in Items(path)) page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text((mail["isRead"]?.GetValue<bool>() == true ? "" : "● ") + mail.Text("subject"), "TaSubtitle"), Ui.Text(mail["sender"].Text("displayName") + " · " + mail.Text("createdAt"), "TaCaption"), Ui.Button("阅读邮件", () => Guard(async () => { var detail = await store.ReadAsync("/mail/" + mail.Text("id"), true); page.Children.Clear(); page.Children.Add(Ui.Text(detail.Value.Text("subject"), "TaTitle")); page.Children.Add(Ui.Text(detail.Value.Text("body"))); if (mailBox == "inbox") await store.WriteAsync(HttpMethod.Patch, "/mail/" + mail.Text("id") + "/read", new()); page.Children.Add(Ui.Button("返回邮箱", () => LoadAsync())); })))));
        if (!Items(path).Any()) page.Children.Add(Ui.Text("邮箱暂无记录。")); AddCommunicationPager(response?.Number("total") ?? 0);
    }
    private void ComposeMail()
    {
        page.Children.Clear(); var key = session.Current.Module + ".mail";
        var subject = FormField(key, "subject", "主题"); var body = FormField(key, "body", "正文", multiline: true);
        var audience = FormChoice(key, "audience", "收件范围", session.Current.User?.Role == "gm" ? [("selected", "指定收件人"), ("all", "全体员工")] : [("selected", "指定收件人")], "selected");
        var recipient = FormChoice(key, "recipient", "收件人", Items("/mail/contacts").Where(c => c.Text("id") != session.Current.User?.Id).Select(c => (c.Text("id"), c.Text("displayName"))), "");
        page.Children.Add(Ui.Panel(Ui.Stack(subject, audience, recipient, body, Ui.WriteButton("发送内部邮件", () => Guard(async () => { await store.WriteAsync(HttpMethod.Post, "/mail", Json.Object(new { operationId = Guid.NewGuid().ToString(), audience = audience.Selected(), recipientIds = audience.Selected() == "all" ? Array.Empty<string>() : new[] { recipient.Selected() }, subject = subject.Text, body = body.Text })); await CompleteFormAsync(key); await LoadAsync(); })))));
    }
    private void RenderAnnouncements()
    {
        if (session.Current.User?.Role == "gm") page.Children.Add(Ui.Button("发布公告", () => { page.Children.Clear(); var key = session.Current.Module + ".announcement"; var title = FormField(key, "title", "公告标题"); var content = FormField(key, "content", "正文", multiline: true); var level = FormChoice(key, "level", "公告级别", [("normal", "一般公告"), ("important", "重要公告（员工需确认）")], "normal"); page.Children.Add(Ui.Panel(Ui.Stack(title, level, content, Ui.WriteButton("发布", () => Guard(async () => { await store.WriteAsync(HttpMethod.Post, "/announcements", Json.Object(new { operationId = Guid.NewGuid().ToString(), title = title.Text, content = content.Text, level = level.Selected() })); await CompleteFormAsync(key); await LoadAsync(); }))))); }));
        var path = "/announcements?offset=" + communicationOffset;
        foreach (var item in Items(path)) page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text((item.Text("level") == "important" ? "▲ 重要 · " : "一般 · ") + item.Text("title"), "TaSubtitle"), Ui.Text(item.Text("content")), Ui.Text(item["author"].Text("displayName") + " · " + item.Text("createdAt"), "TaCaption"))));
        if (!Items(path).Any()) page.Children.Add(Ui.Text("公告栏暂无记录。")); AddCommunicationPager(Data(path)?.Number("total") ?? 0);
    }
    private void AddCommunicationPager(int total)
    {
        var tools = Ui.Row(Ui.Button("上一页", () => { communicationOffset = Math.Max(0, communicationOffset - 20); _ = LoadAsync(); }), Ui.Text($"{(total == 0 ? 0 : communicationOffset + 1)}–{Math.Min(communicationOffset + 20, total)} / {total}", "TaCaption"));
        if (communicationOffset + 20 < total) tools.Children.Add(Ui.Button("下一页", () => { communicationOffset += 20; _ = LoadAsync(); })); page.Children.Add(tools);
    }
}
