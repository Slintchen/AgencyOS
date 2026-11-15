using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;
namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private JsonObject? cocCatalog, taCatalog;
    private static readonly (string, string)[] StatNames = [("STR", "力量"), ("CON", "体质"), ("SIZ", "体型"), ("DEX", "敏捷"), ("APP", "外貌"), ("INT", "智力"), ("POW", "意志"), ("EDU", "教育")];
    private static readonly (string, string)[] QualityNames = [("attentiveness", "缜密"), ("duplicity", "欺瞒"), ("dynamism", "活力"), ("empathy", "共情"), ("initiative", "主动"), ("persistence", "坚持"), ("presence", "气质"), ("professionalism", "专业"), ("subtlety", "低调")];
    private void RenderTaCharacter()
    {
        JsonObject? c;
        if (session.Current.User?.Role == "gm")
        {
            var cards = Items("/gm/characters").ToArray();
            var chooser = Ui.Choice("员工档案", cards.Select(card => (card.Text("id"), card.Text("name") + " · " + card.Text("ownerName"))), selectedAgent);
            selectedAgent = chooser.Selected(); chooser.SelectionChanged += (_, _) => { selectedAgent = chooser.Selected(); hub.Publish(new EntityChanged("ta", "/gm/characters", store.Peek("/gm/characters")!)); RenderCachedPage(); }; page.Children.Add(chooser);
            c = cards.FirstOrDefault(card => card.Text("id") == selectedAgent);
        }
        else c = Data("/characters/me") as JsonObject;
        if (c is null) { page.Children.Add(Ui.Text("档案柜暂无员工档案。")); return; }
        AddSurfaceButton("ta.character.sheet"); var summary = Ui.Stack(); if (!SurfaceSlot(summary, "ta.character.sheet")) TaSummary(c, summary); page.Children.Add(Ui.Panel(summary));
        RenderCareer(c);
        RenderAgentEditor(c);
    }
    private void TaSummary(JsonObject c, StackPanel target)
    {
        target.Children.Add(Ui.Text(c.Text("name") + " · " + c.Text("codename"), "TaSubtitle")); target.Children.Add(Ui.Text("档案版本 " + c.Number("version") + " · 嘉奖 " + c.Number("commendations") + " · 处分 " + c.Number("demerits"), "TaCaption"));
        foreach (var (key, label) in QualityNames) { var q = c["qualities"]?[key]; target.Children.Add(Ui.Text(label + "  " + new string('●', Math.Clamp(q.Number("current"), 0, 9)) + new string('╱', Math.Clamp(q.Number("max") - q.Number("current"), 0, 9)))); }
        foreach (var a in c["abilities"]?.AsArray().OfType<JsonObject>() ?? []) target.Children.Add(Ui.Text(a.Text("name") + "\n" + a.Text("trigger") + "\n" + a.Text("onSuccess")));
    }
    private void RenderCharacters()
    {
        page.Children.Add(Ui.WriteButton("建立调查员档案", () => Guard(CreateCharacterForm)));
        var cards = Items("/coc7/characters").ToArray(); if (cards.Length == 0) { page.Children.Add(Ui.Text("档案室暂无调查员。可从服务器生成的五组属性中选择一组建卡。")); return; }
        var chooser = Ui.Choice("调查员", cards.Select(c => (c.Text("id"), c["profile"].Text("name") + " · " + c.Text("ownerName"))), selectedCard);
        selectedCard = chooser.Selected(); chooser.SelectionChanged += (_, _) => { selectedCard = chooser.Selected(); RenderCachedPage(); }; page.Children.Add(chooser);
        var card = cards.First(c => c.Text("id") == selectedCard); AddSurfaceButton("coc7.character.sheet", selectedCard);
        var summary = Ui.Stack(); if (!SurfaceSlot(summary, "coc7.character.sheet", selectedCard)) CardSummary(card, summary); page.Children.Add(Ui.Panel(summary));
        var locked = card["editAccess"]?["enrolled"]?.GetValue<bool>() == true && session.Current.User?.Role != "gm";
        RenderCharacterEditor(card, locked);
    }
    private void CardSummary(JsonObject card, StackPanel target)
    {
        target.Children.Add(Ui.Text(card["profile"].Text("name"), "TaSubtitle")); target.Children.Add(Ui.Text("档案版本 " + card.Number("version") + " · " + (card.Text("method") == "random" ? "随机属性卡" : "购点卡"), "TaCaption"));
        target.Children.Add(Ui.Text(string.Join("    ", StatNames.Select(s => s.Item2 + " " + card["stats"].Number(s.Item1)))));
        var r = card["resources"]; target.Children.Add(Ui.Text($"HP {r.Number("hp")}    MP {r.Number("mp")}    理智 {r.Number("san")}    幸运 {r.Number("luck")}"));
        var skills = new StackPanel { Spacing = 4 }; var search = Ui.Field("搜索技能或专长"); void Filter() { skills.Children.Clear(); foreach (var sk in card["skills"]?.AsArray().OfType<JsonObject>() ?? []) if ((sk.Text("name") + sk.Text("specialty")).Contains(search.Text.Trim(), StringComparison.OrdinalIgnoreCase)) skills.Children.Add(Ui.Text(sk.Text("name") + (sk.Text("specialty").Length > 0 ? "（" + sk.Text("specialty") + "）" : "") + "  " + sk.Number("value") + "%")); } search.TextChanged += (_, _) => Filter(); Filter(); target.Children.Add(new Expander { Header = "经验与专长", Content = Ui.Stack(search, skills), HorizontalAlignment = HorizontalAlignment.Stretch });
        var bag = Ui.Stack(); foreach (var item in card["profile"]?["backpack"]?["items"]?.AsArray().OfType<JsonObject>() ?? []) bag.Children.Add(Ui.Text(item.Text("icon") + " " + item.Text("name") + " × " + item.Number("quantity")));
        RenderAssetView(card, bag); target.Children.Add(new Expander { Header = "背包、武器与资产", Content = bag, HorizontalAlignment = HorizontalAlignment.Stretch });
    }
    private async Task CreateCharacterForm()
    {
        var batch = await store.WriteAsync(HttpMethod.Post, "/coc7/generation-batches", new());
        page.Children.Clear(); var name = Ui.Field("姓名"); var age = Ui.Field("年龄", "25"); var occupation = Ui.Choice("职业", cocCatalog?["occupations"]?.AsArray().OfType<JsonObject>().Select(o => (o.Text("id"), o.Text("name"))) ?? []);
        var sets = batch["sets"]!.AsArray(); var choice = Ui.Choice("属性方案（服务器生成）", sets.Select((s, i) => (i.ToString(), $"第 {i + 1} 组 · " + string.Join(" / ", StatNames.Select(n => s?["stats"].Number(n.Item1).ToString())))));
        var method = Ui.Choice("建卡方式", [("random", "随机五组选一"), ("point_buy", "购点（须剧本允许）")]); var manual = new Dictionary<string, TextBox>(); var statsPanel = Ui.Stack(); foreach (var (key, label) in StatNames) { var field = Ui.Field(label, "50"); manual[key] = field; statsPanel.Children.Add(field); }
        page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text("建立调查员档案", "TaSubtitle"), name, age, occupation, method, choice, new Expander { Header = "购点属性", Content = statsPanel }, Ui.WriteButton("建立档案", () => Guard(async () => { var body = Json.Object(new { batchId = batch.Text("id"), choice = int.Parse(choice.Selected()), method = method.Selected(), profile = new { name = name.Text, age = int.Parse(age.Text), occupationId = occupation.Selected() } }); if (method.Selected() == "point_buy") body["stats"] = Json.Object(manual.ToDictionary(x => x.Key, x => int.Parse(x.Value.Text))); var created = await store.WriteAsync(HttpMethod.Post, "/coc7/characters", body, "/coc7/characters"); selectedCard = created.Text("id"); RenderCachedPage(); })), Ui.Button("返回档案室", () => RenderCachedPage()))));
    }
}
