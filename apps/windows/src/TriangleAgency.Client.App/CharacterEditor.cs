using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using System.Text.Json.Nodes;
using TriangleAgency.Client.Core;

namespace TriangleAgency.Client.App;

public sealed partial class MainWindow
{
    private readonly Dictionary<string, CharacterDraft> characterDrafts = new();
    private static readonly (string, string)[] BackgroundNames = [("description", "个人描述"), ("belief", "思想／信念"), ("person", "重要之人"), ("place", "意义非凡之地"), ("treasure", "宝贵之物"), ("traits", "特点"), ("scars", "伤口／疤痕"), ("phobias", "恐惧症／狂躁症")];
    private static Expander Section(string title, UIElement content) => new() { Header = title, Content = content, HorizontalAlignment = HorizontalAlignment.Stretch, HorizontalContentAlignment = HorizontalAlignment.Stretch };
    private static Expander LazySection(string title, Func<UIElement> build, bool locked = false)
    {
        var section = new Expander { Header = title, HorizontalAlignment = HorizontalAlignment.Stretch, HorizontalContentAlignment = HorizontalAlignment.Stretch };
        section.Expanding += (_, _) => { if (section.Content is not null) return; var content = build(); if (locked || !Ui.CanEdit()) LockEditor(content); section.Content = content; }; return section;
    }
    private static TextBox BindField(CharacterDraft draft, JsonObject node, string key, string label, bool multiline = false)
    {
        var field = Ui.Field(label, node.Text(key), multiline);
        field.TextChanged += (_, _) => { node[key] = field.Text; draft.Changed(); }; return field;
    }
    private static NumberBox BindNumber(CharacterDraft draft, JsonObject node, string key, string label, int min, int max)
    {
        var field = new NumberBox { Header = label, Value = node.Number(key), Minimum = min, Maximum = max, SmallChange = 1, SpinButtonPlacementMode = NumberBoxSpinButtonPlacementMode.Compact, MinWidth = 110 };
        field.ValueChanged += (_, e) => { if (double.IsFinite(e.NewValue) && e.NewValue == Math.Truncate(e.NewValue)) { node[key] = (int)e.NewValue; draft.Changed(); } }; return field;
    }
    private void RenderCharacterEditor(JsonObject card, bool locked)
    {
        locked |= store.IsReadOnly;
        var id = card.Text("id");
        if (!characterDrafts.TryGetValue(id, out var edit) || !edit.Dirty && edit.Version != card.Number("version")) characterDrafts[id] = edit = ObserveDraft(new(card));
        var profile = edit.Profile;
        var form = Ui.Stack();
        var notice = Ui.Text(locked ? "报名至剧本结束期间，员工不能在局外改卡。可在调查现场操作背包，其他调整交由守密人处理。" : "保存后，参与中的剧本将按服务端规则重新审核。修改职业会清空职业点并重新勾选固定技能，兴趣点保留。", "TaCaption");
        page.Children.Add(notice);
        if (edit.Version != card.Number("version")) page.Children.Add(Ui.Text("服务器档案已更新。当前保留你的未保存输入，请先核对，再放弃草稿重新加载；不会自动覆盖。", "TaCaption"));
        var identity = Ui.Stack();
        foreach (var (key, label) in new[] { ("name", "姓名"), ("gender", "性别／代词"), ("era", "时代"), ("residence", "住所"), ("birthplace", "出生地") }) identity.Children.Add(BindField(edit, profile, key, label));
        identity.Children.Add(BindNumber(edit, profile, "age", "年龄", 15, 89));
        var occupations = cocCatalog?["occupations"]?.AsArray().OfType<JsonObject>().ToArray() ?? [];
        var occupation = Ui.Choice("职业", occupations.Select(o => (o.Text("id"), o.Text("name"))), profile.Text("occupationId"));
        occupation.SelectionChanged += (_, _) => _ = Guard(async () =>
        {
            if (occupation.Selected() == profile.Text("occupationId")) return;
            var next = occupations.First(o => o.Text("id") == occupation.Selected());
            if (await Confirm("更换职业？", "固定本职技能会随职业调整，已分配职业点归零。兴趣点与其他资料保留。")) { edit.ApplyOccupation(next); RenderCachedPage(); }
            else occupation.SelectedItem = occupation.Items.OfType<ComboBoxItem>().FirstOrDefault(i => i.Tag?.ToString() == profile.Text("occupationId"));
        });
        identity.Children.Add(occupation); form.Children.Add(Section("个人档案", identity));
        form.Children.Add(LazySection("经验与专长 · 技能点", () => SkillEditor(card, edit, occupations.FirstOrDefault(o => o.Text("id") == profile.Text("occupationId"))), locked));
        var background = profile["background"]!.AsObject(); var story = Ui.Stack();
        foreach (var (key, label) in BackgroundNames)
        {
            var row = background["rows"]!.AsArray().OfType<JsonObject>().First(r => r.Text("key") == key);
            var marked = new CheckBox { Content = "标记", IsChecked = row["marked"]?.GetValue<bool>() == true };
            marked.Checked += (_, _) => { row["marked"] = true; edit.Changed(); }; marked.Unchecked += (_, _) => { row["marked"] = false; edit.Changed(); };
            story.Children.Add(Ui.Stack(BindField(edit, row, "value", label, true), marked));
        }
        var storyText = BindField(edit, background, "story", "故事详述", true); storyText.TextChanged += (_, _) => profile["backstory"] = storyText.Text;
        story.Children.Add(storyText); form.Children.Add(Section("你所珍视的一切 · 背景故事", story));
        form.Children.Add(LazySection("背包 · 十个物品槽", () => ItemEditor(edit), locked));
        form.Children.Add(LazySection("装备与武器 · 六个槽位", () => WeaponEditor(edit, card), locked));
        form.Children.Add(LazySection("资产与生活水平", () => WealthEditor(card, edit), locked));
        if (locked) LockEditor(form); page.Children.Add(Ui.Panel(form));
        var tools = Ui.Row();
        if (!locked) tools.Children.Add(Ui.WriteButton("保存完整档案", () => Guard(async () =>
        {
            ValidateNumbers(form); await store.WriteAsync(HttpMethod.Patch, "/coc7/characters/" + id, edit.Patch(), "/coc7/characters");
            characterDrafts.Remove(id); await FlushRecoveryAsync(); RenderCachedPage(); status.Text = "完整档案已保存。";
        })));
        tools.Children.Add(Ui.Button("放弃未保存输入并加载最新档案", () => Guard(async () => { if (edit.Dirty && !await Confirm("放弃本地草稿？", "将重新读取服务器版本，未保存输入会丢弃。")) return; characterDrafts.Remove(id); await FlushRecoveryAsync(); await store.ReadAsync("/coc7/characters", true); RenderCachedPage(); })));
        page.Children.Add(tools);
    }
    private static void LockEditor(UIElement node)
    {
        if (node is TextBox field) field.IsReadOnly = true;
        else if (node is NumberBox or ComboBox or CheckBox or Button) ((Control)node).IsEnabled = false;
        if (node is Panel panel) foreach (var child in panel.Children) LockEditor(child);
        else if (node is Border { Child: { } child }) LockEditor(child);
        else if (node is ContentControl { Content: UIElement content }) LockEditor(content);
    }
    private static void UnlockInputs(UIElement node)
    {
        if (node is TextBox field) field.IsReadOnly = false;
        else if (node is NumberBox or ComboBox or CheckBox or Button) ((Control)node).IsEnabled = true;
        if (node is Panel panel) foreach (var child in panel.Children) UnlockInputs(child);
        else if (node is Border { Child: { } child }) UnlockInputs(child);
        else if (node is ContentControl { Content: UIElement content }) UnlockInputs(content);
    }
    private static void ValidateNumbers(UIElement node)
    {
        if (node is NumberBox number && (!double.IsFinite(number.Value) || number.Value != Math.Truncate(number.Value) || number.Value < number.Minimum || number.Value > number.Maximum)) throw new InvalidOperationException("请填写范围内的整数：" + number.Header);
        if (node is Panel panel) foreach (var child in panel.Children) ValidateNumbers(child);
        else if (node is Border { Child: { } child }) ValidateNumbers(child);
        else if (node is ContentControl { Content: UIElement content }) ValidateNumbers(content);
    }
    private UIElement SkillEditor(JsonObject card, CharacterDraft edit, JsonObject? occupation)
    {
        var template = occupation?["template"]; var fixedSkills = template?["fixed"]?.AsArray().OfType<JsonObject>().ToArray() ?? [];
        var panel = Ui.Stack(Ui.Text(occupation?.Text("skills") ?? "", "TaCaption"));
        if (template is not null)
        {
            panel.Children.Add(Ui.Text("固定本职：" + string.Join("、", fixedSkills.Select(r => r.Text("label"))) + "。额外任选 " + template.Number("free") + " 项。", "TaCaption"));
            foreach (var group in template["choices"]?.AsArray().OfType<JsonObject>() ?? []) panel.Children.Add(Ui.Text(group.Text("label") + " · 选 " + group.Number("count") + " 项：" + string.Join("、", group["options"]!.AsArray().OfType<JsonObject>().Select(r => r.Text("label"))), "TaCaption"));
        }
        var budget = Ui.Text("", "TaCaption"); panel.Children.Add(budget);
        void UpdateBudget()
        {
            var skills = edit.Profile["skills"]!.AsArray().OfType<JsonObject>(); var occupationUsed = skills.Sum(s => s.Number("occupation")); var interestUsed = skills.Sum(s => s.Number("personal"));
            var second = occupation?["secondary"]?.AsArray().Select(n => edit.Stats.Number(n!.ToString())).DefaultIfEmpty(0).Max() ?? 0;
            budget.Text = $"职业点：{occupationUsed} / {edit.Stats.Number("EDU") * (occupation?.Number("factor") ?? 0) + second * 2}    兴趣点：{interestUsed} / {edit.Stats.Number("INT") * 2}    本职：{edit.Profile["occupationSkills"]!.AsArray().Count} / 8（最终由服务器核验）";
        }
        var filter = Ui.Field("筛选技能"); var rows = Ui.Stack(); panel.Children.Add(filter); panel.Children.Add(rows);
        var definitions = card["skills"]!.AsArray().OfType<JsonObject>().ToArray();
        foreach (var def in definitions)
        {
            var id = def.Text("id"); var skill = edit.Skill(id); var requirement = fixedSkills.FirstOrDefault(r => r.Text("id") == id);
            var selected = new CheckBox { Content = def.Text("name") + " · 基础 " + def.Number("base") + "%", IsChecked = edit.IsOccupation(id), IsEnabled = requirement is null && id is not "left-25" and not "left-26" };
            var points = BindNumber(edit, skill, "occupation", "职业点", 0, 99); var interest = BindNumber(edit, skill, "personal", "兴趣点", 0, 99);
            points.IsEnabled = edit.IsOccupation(id) || id == "left-25"; interest.IsEnabled = id is not "left-25" and not "left-26";
            points.ValueChanged += (_, _) => UpdateBudget(); interest.ValueChanged += (_, _) => UpdateBudget();
            selected.Click += (_, _) => { edit.SelectOccupationSkill(id, selected.IsChecked == true); if (selected.IsChecked != true) points.Value = 0; points.IsEnabled = selected.IsChecked == true || id == "left-25"; UpdateBudget(); };
            var line = Ui.Stack(selected, Ui.Row(points, interest), Ui.Text("当前服务端技能值 " + def.Number("value") + "% · 成长 " + def.Number("growth"), "TaCaption"));
            if (def["options"] is JsonArray options && options.Count > 0)
            {
                var specialty = Ui.Choice("专长", options.OfType<JsonObject>().Select(o => (o.Text("name"), o.Text("name"))), skill.Text("specialty", def.Text("specialty")));
                specialty.IsEnabled = requirement?["specialty"] is null;
                specialty.SelectionChanged += (_, _) => { skill["specialty"] = specialty.Selected(); edit.Changed(); }; line.Children.Add(specialty);
                if (string.IsNullOrEmpty(skill.Text("specialty"))) skill["specialty"] = specialty.Selected();
            }
            else if (def.Text("name").Contains("语") || def["specialty"] is not null) line.Children.Add(BindField(edit, skill, "specialty", "专长（如有）"));
            var container = Ui.Panel(line); container.Tag = def.Text("name") + " " + skill.Text("specialty"); rows.Children.Add(container);
        }
        filter.TextChanged += (_, _) => { foreach (var row in rows.Children.OfType<FrameworkElement>()) row.Visibility = string.IsNullOrWhiteSpace(filter.Text) || row.Tag?.ToString()?.Contains(filter.Text, StringComparison.OrdinalIgnoreCase) == true ? Visibility.Visible : Visibility.Collapsed; };
        UpdateBudget(); return panel;
    }
    private UIElement ItemEditor(CharacterDraft edit)
    {
        var items = edit.Profile["backpack"]!["items"]!.AsArray(); var grid = new Grid { ColumnSpacing = 12, RowSpacing = 12 };
        grid.ColumnDefinitions.Add(new()); grid.ColumnDefinitions.Add(new());
        for (var i = 0; i < 5; i++) grid.RowDefinitions.Add(new() { Height = GridLength.Auto });
        for (var i = 0; i < 10; i++)
        {
            var slot = i; var name = Ui.Field("物品 " + (i + 1), items[i].Text("name")); var icon = Ui.Field("外观 Emoji", items[i].Text("icon", "📦")); var quantity = new NumberBox { Header = "数量", Value = items[i]?.Number("quantity", 1) ?? 1, Minimum = 1, Maximum = 99999, SpinButtonPlacementMode = NumberBoxSpinButtonPlacementMode.Compact };
            void Set() { if (!double.IsFinite(quantity.Value)) return; items[slot] = string.IsNullOrWhiteSpace(name.Text) ? null : Json.Object(new { name = name.Text, icon = icon.Text, quantity = (int)quantity.Value }); edit.Changed(); }
            name.TextChanged += (_, _) => Set(); icon.TextChanged += (_, _) => Set(); quantity.ValueChanged += (_, _) => Set();
            var tile = Ui.Panel(Ui.Stack(name, icon, quantity)); Grid.SetColumn(tile, i % 2); Grid.SetRow(tile, i / 2); grid.Children.Add(tile);
        }
        return grid;
    }
    private UIElement WeaponEditor(CharacterDraft edit, JsonObject card)
    {
        var slots = edit.Profile["backpack"]!["weapons"]!.AsArray(); var panel = Ui.Stack(); var types = cocCatalog?["weaponTypes"]?.AsArray().OfType<JsonObject>().ToArray() ?? [];
        for (var i = 0; i < 6; i++)
        {
            var index = i; var current = slots[i]; var typesForSlot = i == 0 ? types.Where(t => t.Text("id") == "unarmed") : types.Where(t => t.Text("id") != "unarmed");
            var values = i == 0 ? typesForSlot.Select(t => (t.Text("id"), t.Text("type"))) : new[] { ("", "空槽位"), ("custom", "自定义武器") }.Concat(typesForSlot.Select(t => (t.Text("id"), t.Text("type"))));
            var type = Ui.Choice("槽位 " + (i + 1) + " · 武器类型", values, current.Text("typeId")); type.IsEnabled = i != 0;
            var name = Ui.Field("武器名称", current.Text("name")); var custom = new CheckBox { Content = "自定义属性（按团本调整）", IsChecked = current?["custom"] is not null || current.Text("typeId") == "custom" };
            var skill = Ui.Choice("对应人物技能（留空由服务器匹配）", new[] { ("", "自动匹配") }.Concat(card["skills"]!.AsArray().OfType<JsonObject>().Select(s => (s.Text("id"), s.Text("name") + " " + s.Text("specialty")))), current.Text("skillId"));
            var fields = new Dictionary<string, TextBox>(); var customPanel = Ui.Stack();
            foreach (var (key, label) in new[] { ("skill", "对应技能／专长"), ("damage", "伤害公式（如 2D3+DB）"), ("range", "射程"), ("attacks", "每轮攻击次数"), ("ammo", "装弹量"), ("malfunction", "故障值") }) { var field = Ui.Field(label); fields[key] = field; customPanel.Children.Add(field); }
            var impale = new CheckBox { Content = "可穿刺" }; customPanel.Children.Add(impale);
            void Write()
            {
                if (type.Selected().Length == 0) slots[index] = null;
                else
                {
                    var next = Json.Object(new { typeId = type.Selected(), name = name.Text });
                    if (skill.Selected().Length > 0) next["skillId"] = skill.Selected();
                    if (custom.IsChecked == true || type.Selected() == "custom") { var attrs = new JsonObject(); foreach (var entry in fields) attrs[entry.Key] = entry.Value.Text; attrs["impale"] = impale.IsChecked == true; next["custom"] = attrs; }
                    // An explicit compatible skill selection is optional; the server resolves current success/hard/extreme values.
                    slots[index] = next;
                }
                edit.Changed();
            }
            void Fill(JsonNode? attrs)
            {
                foreach (var entry in fields) entry.Value.Text = attrs.Text(entry.Key, "—");
                impale.IsChecked = attrs?["impale"]?.GetValue<bool>() == true;
                customPanel.Visibility = custom.IsChecked == true || type.Selected() == "custom" ? Visibility.Visible : Visibility.Collapsed;
            }
            Fill(current?["custom"] ?? types.FirstOrDefault(t => t.Text("id") == type.Selected()));
            foreach (var field in fields.Values) field.TextChanged += (_, _) => Write(); impale.Click += (_, _) => Write(); name.TextChanged += (_, _) => Write(); skill.SelectionChanged += (_, _) => Write();
            custom.Click += (_, _) => { customPanel.Visibility = custom.IsChecked == true || type.Selected() == "custom" ? Visibility.Visible : Visibility.Collapsed; Write(); };
            type.SelectionChanged += (_, _) => { skill.SelectedIndex = 0; custom.IsChecked = type.Selected() == "custom"; Fill(types.FirstOrDefault(t => t.Text("id") == type.Selected())); Write(); };
            panel.Children.Add(Ui.Panel(Ui.Stack(type, name, skill, custom, customPanel)));
        }
        return panel;
    }
    private UIElement WealthEditor(JsonObject card, CharacterDraft edit)
    {
        var wealth = edit.Profile["wealth"]!.AsObject(); var era = Ui.Choice("资产计算时代", [("auto", "根据角色时代"), ("1920s", "1920 年代"), ("modern", "现代"), ("custom", "自定义时代")], wealth.Text("era"));
        era.SelectionChanged += (_, _) => { wealth["era"] = era.Selected(); edit.Changed(); };
        var details = Ui.Stack(); RenderAssetView(card, details);
        var customTiers = Ui.Stack();
        for (var i = 0; i < 6; i++) { var tier = wealth["customTiers"]![i]!.AsObject(); customTiers.Children.Add(Ui.Stack(Ui.Text("自定义生活等级 " + (i + 1), "TaCaption"), BindField(edit, tier, "cash", "现金"), BindField(edit, tier, "assets", "资产"), BindField(edit, tier, "spending", "消费水平"))); }
        return Ui.Stack(era, BindField(edit, wealth, "currency", "自定义货币"), BindField(edit, wealth, "description", "资产描述", true), Section("自定义时代的六档金额", customTiers), Ui.WriteButton("预览资产与装备数值", () => Guard(async () => { var preview = await store.WriteAsync(HttpMethod.Post, "/coc7/sheet-preview", edit.Preview()); details.Children.Clear(); RenderAssetView(preview, details); })), details);
    }
    private static void RenderAssetView(JsonNode card, StackPanel target)
    {
        var assets = card["assets"]; target.Children.Add(Ui.Text("信用评级 " + assets.Number("credit") + " · " + assets.Text("name", assets.Text("label")), "TaSubtitle"));
        foreach (var (key, label) in new[] { ("food", "生活描述"), ("residence", "住所"), ("travel", "出行"), ("cash", "现金"), ("assets", "资产"), ("spending", "消费水平"), ("assetDescription", "资产描述") }) if (assets?[key] is not null) target.Children.Add(Ui.Text(label + "：" + assets.Text(key)));
        foreach (var weapon in card["weapons"]?.AsArray().OfType<JsonObject>() ?? []) target.Children.Add(Ui.Text(weapon.Text("name") + " · " + weapon.Number("success") + "% / " + weapon.Number("hard") + "% / " + weapon.Number("extreme") + "%\n伤害 " + weapon.Text("damageFormula") + " · 射程 " + weapon.Text("range") + " · 每轮 " + weapon.Text("attacks") + " · 弹量 " + weapon.Text("ammo") + " · 故障 " + weapon.Text("malfunction"), "TaCaption"));
    }
}
