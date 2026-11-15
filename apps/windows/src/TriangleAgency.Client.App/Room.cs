using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;
namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private TextBox? draft;
    private ListView? messageList;
    private StackPanel? roomActions;
    private Action? refreshInventory;
    private readonly Dictionary<string, string> drafts = new();
    private string RoomPrefix() => session.Current.Module == "ta" ? "/rooms/" + roomId : "/coc7/scenarios/" + selectedScenario;
    private void RenderRoom()
    {
        refreshInventory = null;
        var ta = session.Current.Module == "ta";
        if (ta && roomId is null || !ta && selectedScenario is null) { page.Children.Add(Ui.Text("请先从任务栏或调查剧本中选择一个已开始的任务。")); return; }
        var prefix = RoomPrefix(); var room = Data(prefix + (ta ? "" : "/room")); var mission = room?[ta ? "mission" : "scenario"]; var active = mission.Text("status") == "active";
        var tools = Ui.Row(Ui.Button("⧉ 分离消息流", () => Guard(async () => await windows.DetachAsync(ta ? "ta.room.stream" : "coc7.room.stream", null))), Ui.Button("刷新现场", () => LoadAsync()));
        if (!ta) tools.Children.Add(Ui.Button("⧉ 分离密语", () => Guard(async () => await windows.DetachAsync("coc7.room.whispers", null))));
        if (session.Current.User?.Role == "gm" && active) tools.Children.Add(Ui.Button("结束任务", () => Guard(async () => { if (!await Confirm("结束本次任务？", "确认后聊天与骰子将封存。")) return; var end = ta ? "/missions/" + selectedMission + "/complete" : prefix + "/end"; await store.WriteAsync(HttpMethod.Post, end, new()); await LoadAsync(); })));
        page.Children.Add(tools);
        page.Children.Add(Ui.Text(mission.Text(ta ? "name" : "title") + " · " + Status(mission.Text("status")), "TaSubtitle"));
        var roomGrid = new Grid { ColumnSpacing = 24, Height = Math.Max(480, root.ActualHeight - 250) }; roomGrid.ColumnDefinitions.Add(new() { Width = new GridLength(2, GridUnitType.Star) }); roomGrid.ColumnDefinitions.Add(new());
        var conversation = new Grid { RowSpacing = 12 }; conversation.RowDefinitions.Add(new()); conversation.RowDefinitions.Add(new() { Height = GridLength.Auto }); conversation.RowDefinitions.Add(new() { Height = GridLength.Auto });
        roomActions = Ui.Stack(); var actionsScroll = new ScrollViewer { Content = roomActions }; Grid.SetColumn(actionsScroll, 1); roomGrid.Children.Add(actionsScroll); roomGrid.Children.Add(conversation); page.Children.Add(roomGrid);
        messageList = new ListView { SelectionMode = ListViewSelectionMode.None }; RenderMessages(messageList, prefix + "/messages"); conversation.Children.Add(Ui.Panel(messageList));
        draft = Ui.Field("现场通讯", drafts.GetValueOrDefault(prefix, ""), true); draft.IsEnabled = active; draft.TextChanged += (_, _) => drafts[prefix] = draft.Text; Grid.SetRow(draft, 1); conversation.Children.Add(draft);
        var send = Ui.WriteButton("发送", () => Guard(async () => { if (!active) return; var value = draft.Text; if (string.IsNullOrWhiteSpace(value)) return; await store.WriteAsync(HttpMethod.Post, prefix + "/messages", ta ? Json.Object(new { kind = "text", text = value }) : Json.Object(new { content = value }), prefix + "/messages"); draft.Text = ""; UpdateRoom(prefix + "/messages"); })); Grid.SetRow(send, 2); conversation.Children.Add(send);
        if (active)
        {
            var purpose = Ui.Field("行动目的");
            if (ta)
            {
                var c = Data("/characters/me"); if (c is null && session.Current.User?.Role == "player") _ = Guard(async () => { await store.ReadAsync("/characters/me"); RenderCachedPage(); });
                var rollKind = Ui.Choice("用途", [("ability", "异常能力"), ("ask_the_agency", "请求现实改写"), ("direct_conflict", "直接冲突")]); var abilities = Ui.Choice("异常能力", c?["abilities"]?.AsArray().OfType<JsonObject>().Select(a => (a.Text("id"), a.Text("name"))) ?? []); var quality = Ui.Choice("素质（现实改写）", QualityNames);
                var controls = Ui.Stack(rollKind, abilities, quality, purpose, Ui.WriteButton("发起掷骰", () => Guard(async () => { var body = Json.Object(new { purpose = rollKind.Selected(), label = purpose.Text }); if (rollKind.Selected() == "ability") body["abilityId"] = abilities.Selected(); else if (rollKind.Selected() == "ask_the_agency") body["quality"] = quality.Selected(); await store.WriteAsync(HttpMethod.Post, prefix + "/rolls", body, prefix + "/messages"); UpdateRoom(prefix + "/messages"); }))); roomActions.Children.Add(Ui.Panel(controls));
            }
            else
            {
                var cards = room?["characters"]?.AsArray().OfType<JsonObject>().ToArray() ?? []; var choose = Ui.Choice("调查员", cards.Select(c => (c.Text("id"), c["profile"].Text("name"))), selectedCard); var kind = Ui.Choice("检定", [("attribute", "属性"), ("skill", "技能"), ("sanity", "理智"), ("luck", "幸运")]); var key = Ui.Choice("项目", StatNames);
                void FillKeys() { var card = cards.FirstOrDefault(c => c.Text("id") == choose.Selected()); var options = kind.Selected() == "skill" ? card?["skills"]?.AsArray().OfType<JsonObject>().Select(s => (s.Text("id"), s.Text("name") + " " + s.Number("value"))) ?? [] : StatNames; key.Items.Clear(); foreach (var (id, label) in options) key.Items.Add(new ComboBoxItem { Tag = id, Content = label }); key.SelectedIndex = 0; }
                choose.SelectionChanged += (_, _) => FillKeys(); kind.SelectionChanged += (_, _) => FillKeys();
                var difficulty = Ui.Choice("难度", [("regular", "普通"), ("hard", "困难"), ("extreme", "极难")]); var bonus = Ui.Choice("奖励／惩罚骰", [("-2", "2 惩罚骰"), ("-1", "1 惩罚骰"), ("0", "无"), ("1", "1 奖励骰"), ("2", "2 奖励骰")], "0");
                roomActions.Children.Add(Ui.Panel(Ui.Stack(choose, kind, key, difficulty, bonus, purpose, Ui.WriteButton("发起检定", () => Guard(async () => { await store.WriteAsync(HttpMethod.Post, prefix + "/rolls", Json.Object(new { characterId = choose.Selected(), kind = kind.Selected(), key = key.Selected(), difficulty = difficulty.Selected(), bonus = int.Parse(bonus.Selected()), purpose = purpose.Text }), prefix + "/messages"); UpdateRoom(prefix + "/messages"); })))));
                var privatePanel = Ui.Stack(); RenderWhisper(privatePanel, false); roomActions.Children.Add(Ui.Panel(privatePanel));
                var keeper = session.Current.User?.Id == mission.Text("keeperId");
                RenderRoomInventory(cards, keeper, roomActions);
                if (keeper) { RenderResources(cards); RenderGrowth(cards); }
            }
        }
    }
    private UIElement MessageView(JsonObject message, bool allowActions = true)
    {
        var panel = Ui.Stack(Ui.Text(message.Text("author", message.Text("senderName", "机构系统")) + " · " + message.Text("createdAt"), "TaCaption"));
        panel.Children.Add(Ui.Text(message.Text("content", message.Text("text"))));
        if (message["roll"] is JsonObject roll)
        {
            if (roll["dice"] is JsonArray dice)
            {
                var row = Ui.Row(); foreach (var d in dice) row.Children.Add(Ui.Text("△ " + d, "TaSubtitle")); panel.Children.Add(row); panel.Children.Add(Ui.Text("有效 3：" + roll.Number("effectiveThrees") + " · " + roll.Text("outcome")));
                if (allowActions && message.Text("senderId") == session.Current.User?.Id) for (var i = 0; i < dice.Count; i++) { var index = i; if (dice[index]?.ToString() != "3") panel.Children.Add(Ui.WriteButton("消耗 QA · 修改第 " + (index + 1) + " 枚骰", () => Guard(async () => { await store.WriteAsync(HttpMethod.Post, RoomPrefix() + "/rolls/" + message.Text("id") + "/adjust", Json.Object(new { dieIndex = index }), RoomPrefix() + "/messages"); UpdateRoom(RoomPrefix() + "/messages"); }))); }
            }
            else panel.Children.Add(Ui.Text(roll.Text("label") + " · D100 " + roll.Number("value") + " · " + RollLevel(roll.Text("level", roll.Text("result"))), "TaSubtitle"));
        }
        return Ui.Panel(panel);
    }
    private static string RollLevel(string value) => value switch { "failure" => "失败", "fumble" => "大失败", "regular" => "成功", "hard" => "困难成功", "extreme" => "极难成功", "critical" => "大成功", _ => value };
    private void RenderMessages(ListView list, string resource)
    {
        var messages = Items(resource).OrderBy(m => m.Text("createdAt")).ThenBy(m => m.Text("id")).ToArray();
        var signature = string.Join('|', messages.Select(m => m.Text("id") + ":" + m.ToJsonString().GetHashCode()));
        if (list.Tag as string == signature) return; list.Tag = signature;
        list.Items.Clear(); foreach (var m in messages) list.Items.Add(MessageView(m));
        if (list.Items.Count > 0) list.ScrollIntoView(list.Items[^1]);
    }
    private void UpdateRoom(string resource)
    {
        if (resource == "/coc7/characters") refreshInventory?.Invoke();
        if (messageList is not null && resource == RoomPrefix() + "/messages") RenderMessages(messageList, resource);
    }
    private void RenderWhisper(StackPanel target, bool detached)
    {
        if (selectedScenario is null) { target.Children.Add(Ui.Text("请先进入调查现场。")); return; }
        var prefix = "/coc7/scenarios/" + selectedScenario; var peers = Ui.Choice("密语对象", Items(prefix + "/whispers/peers").Select(p => (p.Text("userId", p.Text("id")), p.Text("displayName", p.Text("name")))), whisperPeer);
        var peer = peers.Selected(); if (peer.Length > 0) { whisperPeer = peer; polling.SetWhisperPeer(peer); }
        string Thread() => prefix + "/whispers/" + peer;
        var list = new ListView { Height = 200, SelectionMode = ListViewSelectionMode.None }; RenderMessages(list, Thread() + "/messages");
        var field = Ui.Field("密语内容", drafts.GetValueOrDefault(Thread(), ""), true); field.TextChanged += (_, _) => drafts[Thread()] = field.Text;
        peers.SelectionChanged += (_, _) => { peer = peers.Selected(); whisperPeer = peer; field.Text = drafts.GetValueOrDefault(Thread(), ""); polling.SetWhisperPeer(peer); RenderMessages(list, Thread() + "/messages"); };
        IDisposable? binding = null;
        target.Loaded += (_, _) => binding ??= hub.Subscribe<EntityChanged>(DispatcherQueue, evt => { if (evt.Resource == Thread() + "/messages") RenderMessages(list, evt.Resource); });
        target.Unloaded += (_, _) => { binding?.Dispose(); binding = null; };
        target.Children.Add(peers); target.Children.Add(list); target.Children.Add(field); target.Children.Add(Ui.WriteButton("发送密语／重试原操作", () => Guard(async () =>
        {
            var path = Thread() + "/messages"; if (peer.Length == 0 || string.IsNullOrWhiteSpace(field.Text)) return;
            if (!pendingRoomOperations.TryGetValue(path, out var operation)) pendingRoomOperations[path] = operation = new();
            var submitted = operation.Prepare(Json.Object(new { content = field.Text }));
            try { await store.WriteAsync(HttpMethod.Post, path, submitted, path); operation.Acknowledge(); pendingRoomOperations.Remove(path); }
            catch (AgencyApiException e) when (e.Status is 400 or 403 or 404 or 422 or 429) { operation.Acknowledge(); throw; }
            if (path == Thread() + "/messages" && field.Text == submitted.Text("content")) field.Text = "";
            RenderMessages(list, Thread() + "/messages");
        })));
        var cards = (Data(prefix + "/room")?["characters"]?.AsArray().OfType<JsonObject>() ?? []).Where(c => c.Text("ownerId") == session.Current.User?.Id || session.Current.User?.Role == "gm").ToArray();
        var investigator = Ui.Choice("密语检定调查员", cards.Select(c => (c.Text("id"), c["profile"].Text("name"))));
        var kind = Ui.Choice("密语检定", [("attribute", "属性"), ("skill", "技能"), ("sanity", "理智"), ("luck", "幸运")]); var key = Ui.Choice("密语检定项目", StatNames);
        void Fill() { key.Items.Clear(); var values = kind.Selected() == "skill" ? cards.FirstOrDefault(c => c.Text("id") == investigator.Selected())?["skills"]?.AsArray().OfType<JsonObject>().Select(s => (s.Text("id"), s.Text("name") + " " + s.Text("specialty"))) ?? [] : StatNames; foreach (var (id, label) in values) key.Items.Add(new ComboBoxItem { Content = label, Tag = id }); key.SelectedIndex = 0; }
        kind.SelectionChanged += (_, _) => Fill(); investigator.SelectionChanged += (_, _) => Fill();
        var purpose = Ui.Field("密语行动目的"); var difficulty = Ui.Choice("密语检定难度", [("regular", "普通"), ("hard", "困难"), ("extreme", "极难")]); var bonus = Ui.Choice("密语奖励／惩罚骰", [("-2", "2 惩罚"), ("-1", "1 惩罚"), ("0", "无"), ("1", "1 奖励"), ("2", "2 奖励")], "0");
        target.Children.Add(Section("密语掷骰", Ui.Stack(investigator, kind, key, difficulty, bonus, purpose, Ui.WriteButton("密语检定／重试原操作", () => Guard(async () =>
        {
            if (peer.Length == 0) return; var path = Thread() + "/rolls"; if (!pendingRoomOperations.TryGetValue(path, out var operation)) pendingRoomOperations[path] = operation = new();
            var body = operation.Prepare(Json.Object(new { characterId = investigator.Selected(), kind = kind.Selected(), key = key.Selected(), difficulty = difficulty.Selected(), bonus = int.Parse(bonus.Selected()), purpose = purpose.Text }));
            try { await store.WriteAsync(HttpMethod.Post, path, body, Thread() + "/messages"); operation.Acknowledge(); pendingRoomOperations.Remove(path); }
            catch (AgencyApiException e) when (e.Status is 400 or 403 or 404 or 422 or 429) { operation.Acknowledge(); throw; }
        })))));
    }
    private void RenderResources(JsonObject[] cards)
    {
        var choose = Ui.Choice("调查员状态调整", cards.Select(c => (c.Text("id"), c["profile"].Text("name")))); var hp = Ui.Field("HP", "0"); var mp = Ui.Field("MP", "0"); var san = Ui.Field("理智", "0"); var luck = Ui.Field("幸运", "0"); var reason = Ui.Field("变更原因"); var op = Guid.NewGuid().ToString();
        void Fill() { var c = cards.FirstOrDefault(c => c.Text("id") == choose.Selected()); hp.Text = c?["resources"].Number("hp").ToString() ?? "0"; mp.Text = c?["resources"].Number("mp").ToString() ?? "0"; san.Text = c?["resources"].Number("san").ToString() ?? "0"; luck.Text = c?["resources"].Number("luck").ToString() ?? "0"; }
        choose.SelectionChanged += (_, _) => Fill(); Fill();
        (roomActions ?? page).Children.Add(Ui.Panel(Ui.Stack(choose, hp, mp, san, luck, reason, Ui.WriteButton("记录状态变化", () => Guard(async () => { var c = cards.First(c => c.Text("id") == choose.Selected()); await store.WriteAsync(HttpMethod.Patch, "/coc7/characters/" + c.Text("id") + "/resources", Json.Object(new { version = c.Number("version"), operationId = op, scenarioId = selectedScenario, reason = reason.Text, hp = int.Parse(hp.Text), mp = int.Parse(mp.Text), san = int.Parse(san.Text), luck = int.Parse(luck.Text) })); await LoadAsync(); })))));
    }
}
