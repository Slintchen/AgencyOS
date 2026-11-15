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
        if (session.Current.User?.Role == "gm")
        {
            foreach (var card in Items("/gm/characters")) { var panel = Ui.Stack(); TaSummary(card, panel); page.Children.Add(Ui.Panel(panel)); }
            return;
        }
        var c = Data("/characters/me") as JsonObject; if (c is null) return;
        AddSurfaceButton("ta.character.sheet"); var summary = Ui.Stack(); TaSummary(c, summary); page.Children.Add(Ui.Panel(summary));
        var name = Ui.Field("姓名", c.Text("name")); var codename = Ui.Field("代号", c.Text("codename")); var notes = Ui.Field("个人备注", c.Text("notes"), true);
        ComboBox Arc(string header, string key, string group) => Ui.Choice(header, taCatalog?[group]?.AsArray().OfType<JsonObject>().Select(a => (a.Text("id"), a.Text("zh", a.Text("name")))) ?? [], c.Text(key));
        var anomaly = Arc("异常共鸣", "anomaly", "anomalies"); var reality = Arc("现实", "reality", "realities"); var competency = Arc("职能", "competency", "competencies");
        page.Children.Add(Ui.Panel(Ui.Stack(Ui.Text("档案编辑", "TaSubtitle"), name, codename, anomaly, reality, competency, notes, Ui.WriteButton("保存档案", () => Guard(async () => { await store.WriteAsync(HttpMethod.Patch, "/characters/me", Json.Object(new { version = c.Number("version"), name = name.Text, codename = codename.Text, anomaly = anomaly.Selected(), reality = reality.Selected(), competency = competency.Selected(), notes = notes.Text }), "/characters/me"); RenderCachedPage(); })))));
    }
    private void TaSummary(JsonObject c, StackPanel target)
    {
        target.Children.Add(Ui.Text(c.Text("name") + " · " + c.Text("codename"), "TaSubtitle")); target.Children.Add(Ui.Text("档案版本 " + c.Number("version") + " · 嘉奖 " + c.Number("commendations") + " · 处分 " + c.Number("demerits"), "TaCaption"));
        foreach (var (key, label) in QualityNames) { var q = c["qualities"]?[key]; target.Children.Add(Ui.Text(label + "  " + new string('●', Math.Clamp(q.Number("current"), 0, 9)) + new string('╱', Math.Clamp(q.Number("max") - q.Number("current"), 0, 9)))); }
        foreach (var a in c["abilities"]?.AsArray().OfType<JsonObject>() ?? []) target.Children.Add(Ui.Text(a.Text("name") + "\n" + a.Text("trigger") + "\n" + a.Text("onSuccess")));
    }
    private void RenderCharacters()
    {
        page.Children.Add(Ui.Button("建立调查员档案", () => Guard(CreateCharacterForm)));
        var cards = Items("/coc7/characters").ToArray(); if (cards.Length == 0) { page.Children.Add(Ui.Text("档案室暂无调查员。可从服务器生成的五组属性中选择一组建卡。")); return; }
        var chooser = Ui.Choice("调查员", cards.Select(c => (c.Text("id"), c["profile"].Text("name") + " · " + c.Text("ownerName"))), selectedCard);
        selectedCard = chooser.Selected(); chooser.SelectionChanged += (_, _) => { selectedCard = chooser.Selected(); RenderCachedPage(); }; page.Children.Add(chooser);
        var card = cards.First(c => c.Text("id") == selectedCard); AddSurfaceButton("coc7.character.sheet", selectedCard);
        var summary = Ui.Stack(); CardSummary(card, summary); page.Children.Add(Ui.Panel(summary));
        var profile = card["profile"]!.AsObject().Copy(); var name = Ui.Field("姓名", profile.Text("name")); var age = Ui.Field("年龄", profile.Number("age").ToString());
        var occupation = Ui.Choice("职业", cocCatalog?["occupations"]?.AsArray().OfType<JsonObject>().Select(o => (o.Text("id"), o.Text("name"))) ?? [], profile.Text("occupationId"));
        var backstory = Ui.Field("背景故事", profile.Text("backstory"), true);
        var locked = card["editAccess"]?["enrolled"]?.GetValue<bool>() == true && session.Current.User?.Role != "gm";
        var form = Ui.Stack(Ui.Text(locked ? "报名期间已锁定局外编辑" : "基础档案", "TaSubtitle"), name, age, occupation, backstory);
        if (!locked) form.Children.Add(Ui.WriteButton("保存调查员", () => Guard(async () => { profile["name"] = name.Text; profile["age"] = int.Parse(age.Text); profile["occupationId"] = occupation.Selected(); profile["backstory"] = backstory.Text; await store.WriteAsync(HttpMethod.Patch, "/coc7/characters/" + card.Text("id"), Json.Object(new { version = card.Number("version"), profile }), "/coc7/characters"); RenderCachedPage(); })));
        else { name.IsReadOnly = age.IsReadOnly = backstory.IsReadOnly = true; occupation.IsEnabled = false; }
        page.Children.Add(Ui.Panel(form));
    }
    private void CardSummary(JsonObject card, StackPanel target)
    {
        target.Children.Add(Ui.Text(card["profile"].Text("name"), "TaSubtitle")); target.Children.Add(Ui.Text("档案版本 " + card.Number("version") + " · " + (card.Text("method") == "random" ? "随机属性卡" : "购点卡"), "TaCaption"));
        target.Children.Add(Ui.Text(string.Join("    ", StatNames.Select(s => s.Item2 + " " + card["stats"].Number(s.Item1)))));
        var r = card["resources"]; target.Children.Add(Ui.Text($"HP {r.Number("hp")}    MP {r.Number("mp")}    理智 {r.Number("san")}    幸运 {r.Number("luck")}"));
        var skills = new StackPanel { Spacing = 4 }; foreach (var sk in card["skills"]?.AsArray().OfType<JsonObject>() ?? []) skills.Children.Add(Ui.Text(sk.Text("name") + (sk.Text("specialty").Length > 0 ? "（" + sk.Text("specialty") + "）" : "") + "  " + sk.Number("value") + "%")); target.Children.Add(new Expander { Header = "经验与专长", Content = skills, HorizontalAlignment = HorizontalAlignment.Stretch });
        var bag = Ui.Stack(); foreach (var item in card["profile"]?["backpack"]?["items"]?.AsArray().OfType<JsonObject>() ?? []) bag.Children.Add(Ui.Text(item.Text("icon") + " " + item.Text("name") + " × " + item.Number("quantity")));
        foreach (var weapon in card["weapons"]?.AsArray().OfType<JsonObject>() ?? []) bag.Children.Add(Ui.Text(weapon.Text("name") + " · " + weapon.Text("damage") + " · " + weapon.Number("success") + "%")); target.Children.Add(new Expander { Header = "背包与武器", Content = bag, HorizontalAlignment = HorizontalAlignment.Stretch });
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
