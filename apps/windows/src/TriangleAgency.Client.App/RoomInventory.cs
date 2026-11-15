using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;

namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private readonly Dictionary<string, ConfirmedOperation> pendingRoomOperations = new();
    private void RenderRoomInventory(JsonObject[] cards, bool keeper, StackPanel host)
    {
        var allowed = cards.Where(c => keeper || c.Text("ownerId") == session.Current.User?.Id).ToArray();
        var choose = Ui.Choice("调查员背包", allowed.Select(c => (c.Text("id"), c["profile"].Text("name"))), selectedCard);
        var content = Ui.Stack(); var panel = Ui.Stack(choose, content);
        void Fill()
        {
            content.Children.Clear(); var card = Items("/coc7/characters").FirstOrDefault(c => c.Text("id") == choose.Selected()) ?? allowed.FirstOrDefault(c => c.Text("id") == choose.Selected()); if (card is null) { content.Children.Add(Ui.Text("尚无可操作的调查员。")); return; }
            var items = card["profile"]!["backpack"]!["items"]!.AsArray();
            for (var i = 0; i < 10; i++)
            {
                var slot = i; var item = items[i]; var entry = Ui.Stack(Ui.Text($"{i + 1:00} · " + (item is null ? "空槽位" : item.Text("icon") + " " + item.Text("name") + " × " + item.Number("quantity")), "TaCaption"));
                if (item is not null)
                {
                    entry.Children.Add(Ui.WriteButton("展示", () => Guard(() => BackpackDialog(card, slot, "show"))));
                    entry.Children.Add(Ui.WriteButton("使用", () => Guard(() => BackpackDialog(card, slot, "use"))));
                    if (keeper) entry.Children.Add(Ui.WriteButton("遗失／损坏", () => Guard(() => BackpackDialog(card, slot, "remove"))));
                }
                if (keeper) entry.Children.Add(Ui.WriteButton("添加物品", () => Guard(() => BackpackDialog(card, slot, "add"))));
                content.Children.Add(Ui.Panel(entry));
            }
            var weapons = Ui.Stack(); RenderAssetView(card, weapons); content.Children.Add(Section("武器与资产", weapons));
        }
        choose.SelectionChanged += (_, _) => Fill(); refreshInventory = Fill; Fill(); host.Children.Add(Section("背包与装备", panel));
    }
    private async Task BackpackDialog(JsonObject card, int slot, string action)
    {
        if (dialogOpen || selectedScenario is null) return;
        var path = "/coc7/scenarios/" + selectedScenario + "/characters/" + card.Text("id") + "/backpack";
        var operationKey = path + "/" + slot + "/" + action;
        if (!pendingRoomOperations.TryGetValue(operationKey, out var operation)) pendingRoomOperations[operationKey] = operation = new();
        var item = card["profile"]!["backpack"]!["items"]![slot];
        var title = action switch { "show" => "展示物品", "use" => "使用物品", "add" => "添加物品", _ => "遗失／损坏物品" };
        var amount = new NumberBox { Header = "数量", Value = 1, Minimum = 1, Maximum = action == "add" ? 99999 : item?.Number("quantity") ?? 1, SpinButtonPlacementMode = NumberBoxSpinButtonPlacementMode.Compact };
        var reason = Ui.Field(action is "add" or "remove" ? "原因（必填）" : "说明");
        var consumable = new CheckBox { Content = "是消耗品：使用后扣减数量", IsThreeState = true, IsChecked = null };
        var loss = Ui.Choice("变更类型", [("lost", "遗失"), ("damaged", "损坏")]);
        var name = Ui.Field("物品名称", action == "add" ? item.Text("name") : ""); var icon = Ui.Field("物品外观 Emoji", item.Text("icon", "📦"));
        var inputs = Ui.Stack(Ui.Text(item is null ? "空槽位 " + (slot + 1) : item.Text("icon") + " " + item.Text("name")), amount, reason);
        if (action == "use") inputs.Children.Add(consumable); if (action == "remove") inputs.Children.Add(loss); if (action == "add") { inputs.Children.Add(name); inputs.Children.Add(icon); }
        if (operation.IsPending) { LockEditor(inputs); inputs.Children.Add(Ui.Text("上一笔请求尚未确认。本次只重试原请求及原操作编号；不会使用当前输入创建另一笔变更。", "TaCaption")); }
        var notice = Ui.Text("", "TaCaption"); var content = Ui.Stack(inputs, notice);
        var dialog = new ContentDialog { XamlRoot = root.XamlRoot, Title = title, Content = content, PrimaryButtonText = operation.IsPending ? "重试原操作" : "确认", CloseButtonText = "暂不操作", SecondaryButtonText = operation.IsPending ? "放弃待确认请求" : "", DefaultButton = ContentDialogButton.Close };
        dialog.SecondaryButtonClick += (_, _) => operation.Acknowledge();
        dialog.PrimaryButtonClick += async (_, e) =>
        {
            e.Cancel = true; var deferral = e.GetDeferral(); dialog.IsPrimaryButtonEnabled = false;
            try
            {
                if (!operation.IsPending && (!double.IsFinite(amount.Value) || amount.Value != Math.Truncate(amount.Value) || action == "use" && consumable.IsChecked is null || action is "add" or "remove" && string.IsNullOrWhiteSpace(reason.Text) || action == "add" && string.IsNullOrWhiteSpace(name.Text))) { notice.Text = "请填写整数数量、必要原因，并明确选择是否为消耗品。"; return; }
                var body = Json.Object(new { version = card.Number("version"), action, slot, quantity = (int)amount.Value, reason = reason.Text });
                if (action == "use") body["consumable"] = consumable.IsChecked == true;
                if (action == "remove") body["lossKind"] = loss.Selected();
                if (action == "add") body["item"] = Json.Object(new { name = name.Text, icon = icon.Text, quantity = (int)amount.Value });
                await store.WriteAsync(HttpMethod.Post, path, operation.Prepare(body)); operation.Acknowledge(); pendingRoomOperations.Remove(operationKey); dialog.Hide();
                await store.ReadAsync(RoomPrefix() + "/room", true); await store.ReadAsync(RoomPrefix() + "/messages", true); RenderCachedPage();
            }
            catch (Exception failure) when (failure is AgencyApiException or HttpRequestException or OperationCanceledException or InvalidOperationException)
            {
                notice.Text = failure is AgencyApiException api ? api.Message + " 请先核对记录。" : "请求尚未确认，请核对记录后重试原操作。";
                if (failure is AgencyApiException { Status: 400 or 403 or 404 or 422 or 429 }) { operation.Acknowledge(); UnlockInputs(inputs); dialog.PrimaryButtonText = "确认"; dialog.SecondaryButtonText = ""; }
                if (operation.IsPending) { LockEditor(inputs); dialog.PrimaryButtonText = "重试原操作"; dialog.SecondaryButtonText = "放弃待确认请求"; }
            }
            finally { dialog.IsPrimaryButtonEnabled = true; deferral.Complete(); }
        };
        dialogOpen = true; try { await dialog.ShowAsync(); } finally { dialogOpen = false; }
    }
    private void RenderGrowth(JsonObject[] cards)
    {
        var choose = Ui.Choice("成长调查员", cards.Select(c => (c.Text("id"), c["profile"].Text("name")))); var skills = Ui.Choice("成长技能", []);
        void Fill() { skills.Items.Clear(); foreach (var skill in cards.FirstOrDefault(c => c.Text("id") == choose.Selected())?["skills"]?.AsArray().OfType<JsonObject>() ?? []) skills.Items.Add(new ComboBoxItem { Content = skill.Text("name") + " " + skill.Text("specialty") + " · " + skill.Number("value") + "%", Tag = skill.Text("id") }); skills.SelectedIndex = 0; }
        choose.SelectionChanged += (_, _) => Fill(); Fill();
        var mode = Ui.Choice("成长方式", [("check", "成长检定（服务端掷 D100，成功后 D10）"), ("direct", "直接增加技能点")]); var amount = Ui.Field("直接增加点数", "1"); var reason = Ui.Field("成长原因"); var experience = new CheckBox { Content = "已确认使用该技能获得经验" }; var operation = new ConfirmedOperation();
        var form = Ui.Stack(choose, skills, mode, amount, reason, experience);
        (roomActions ?? page).Children.Add(Section("记录成长", Ui.Stack(form, Ui.WriteButton("提交成长／重试原操作", () => Guard(async () =>
        {
            var c = cards.First(c => c.Text("id") == choose.Selected());
            var body = Json.Object(new { version = c.Number("version"), scenarioId = selectedScenario, skillId = skills.Selected(), mode = mode.Selected(), reason = reason.Text, experienceConfirmed = experience.IsChecked == true });
            if (mode.Selected() == "direct") body["amount"] = int.Parse(amount.Text);
            var prepared = operation.Prepare(body); LockEditor(form);
            try { await store.WriteAsync(HttpMethod.Post, "/coc7/characters/" + c.Text("id") + "/growth", prepared); operation.Acknowledge(); await LoadAsync(); }
            catch (AgencyApiException e) when (e.Status is 400 or 403 or 404 or 422 or 429) { operation.Acknowledge(); UnlockInputs(form); throw; }
        })), Ui.Text("结果由服务器计算并公告。请求未确认时再次点击仅重试原操作，需更换输入时先刷新并核对记录。", "TaCaption"))));
    }
}
